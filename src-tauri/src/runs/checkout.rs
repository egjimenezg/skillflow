//! Checks a pull request out into a git worktree that its skills run in.
//!
//! Each repository is fetched once into a bare repository under the app's data
//! directory, and each pull request gets its own worktree there. Steps of a run
//! share that worktree, so a review step sees the edits of the transform step
//! before it. Starting a new run for the same pull request replaces it.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex, OnceLock};

use tokio::process::Command;
use tokio::sync::OwnedMutexGuard;

use crate::environment::Tools;
use crate::github::with_detail;

const MAX_DIFF_BYTES: usize = 400_000;

/// The git configuration a fetch runs with, as `GIT_CONFIG_*` pairs.
///
/// Code is always fetched with the GitHub CLI's login (`credential_helper` is
/// `gh auth git-credential`), whichever way the account was connected: a
/// pasted token only lists repositories and pull requests. An empty
/// `credential.helper` first clears any configured helper, so git never falls
/// back to the macOS keychain or to a different stored login.
pub fn fetch_config(credential_helper: &str) -> Vec<(&'static str, String)> {
    vec![
        ("credential.helper", String::new()),
        ("credential.https://github.com.helper", credential_helper.to_string()),
    ]
}

pub struct Checkout {
    pub path: PathBuf,
    pub head_sha: String,
}

/// Where a pull request's repository and worktree live under the data directory.
pub struct CheckoutLayout {
    pub repository: PathBuf,
    pub worktree: PathBuf,
}

pub fn layout(data_dir: &Path, repository: &str, pull_number: u64) -> CheckoutLayout {
    // `repository` is validated as `owner/name`, so both parts are plain names.
    let (owner, name) = repository.split_once('/').unwrap_or((repository, repository));
    CheckoutLayout {
        repository: data_dir.join("repositories").join(owner).join(format!("{name}.git")),
        worktree: data_dir
            .join("worktrees")
            .join(owner)
            .join(name)
            .join(pull_number.to_string()),
    }
}

/// The refspecs that fetch a pull request's head (forks included) and its base.
pub fn fetch_refspecs(pull_number: u64, base_ref: &str) -> [String; 2] {
    [
        format!("+refs/pull/{pull_number}/head:{}", pull_ref(pull_number)),
        format!("+refs/heads/{base_ref}:refs/remotes/origin/{base_ref}"),
    ]
}

fn pull_ref(pull_number: u64) -> String {
    format!("refs/skillflow/pull/{pull_number}")
}

/// Held while a pull request's checkout is set up. Checkouts of one repository
/// share its bare repository, so fetching into it and adding or removing its
/// worktrees take turns; once a checkout is ready, the lock is released and
/// runs in the same repository go on side by side.
pub async fn lock_repository(repository: &str) -> OwnedMutexGuard<()> {
    static LOCKS: OnceLock<Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>> = OnceLock::new();
    let lock = {
        let mut locks = LOCKS.get_or_init(Default::default).lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        locks.entry(repository.to_string()).or_default().clone()
    };
    lock.lock_owned().await
}

/// Fetches the pull request and checks it out into its own worktree, replacing
/// the previous one. Callers hold `lock_repository` around it.
pub async fn prepare(
    tools: &Tools,
    data_dir: &Path,
    credential_helper: &str,
    repository: &str,
    pull_number: u64,
    base_ref: &str,
) -> Result<Checkout, String> {
    let paths = layout(data_dir, repository, pull_number);
    let git = Git { tools };

    if !paths.repository.join("HEAD").exists() {
        create_parent(&paths.repository)?;
        git.run(None, &["init", "--quiet", "--bare", &display(&paths.repository)])
            .await?;
        git.run(
            Some(&paths.repository),
            &["remote", "add", "origin", &format!("https://github.com/{repository}.git")],
        )
        .await?;
    }

    let [head_refspec, base_refspec] = fetch_refspecs(pull_number, base_ref);
    git.fetch(&paths.repository, credential_helper, repository, &[&head_refspec, &base_refspec])
        .await?;

    // Many review skills diff against the remote's default branch.
    git.run(
        Some(&paths.repository),
        &["symbolic-ref", "refs/remotes/origin/HEAD", &format!("refs/remotes/origin/{base_ref}")],
    )
    .await?;

    remove_worktree(&git, &paths).await?;
    create_parent(&paths.worktree)?;
    git.run(
        Some(&paths.repository),
        &["worktree", "add", "--quiet", "--detach", &display(&paths.worktree), &pull_ref(pull_number)],
    )
    .await?;

    let head_sha = git.run(Some(&paths.worktree), &["rev-parse", "HEAD"]).await?;
    Ok(Checkout { path: paths.worktree, head_sha })
}

/// Fetches the pull request's head as it is on GitHub now into the bare
/// repository, under a ref of its own so a run's checkout isn't touched, and
/// returns its commit. Callers hold `lock_repository` around it.
pub async fn fetch_latest_head(
    tools: &Tools,
    data_dir: &Path,
    credential_helper: &str,
    repository: &str,
    pull_number: u64,
) -> Result<String, String> {
    let bare = layout(data_dir, repository, pull_number).repository;
    if !bare.join("HEAD").exists() {
        return Err("This pull request hasn't been checked out yet. Run the workflow first.".into());
    }
    let latest = format!("refs/skillflow/latest/{pull_number}");
    let git = Git { tools };
    git.fetch(&bare, credential_helper, repository, &[&format!("+refs/pull/{pull_number}/head:{latest}")]).await?;
    git.run(Some(&bare), &["rev-parse", &latest]).await
}

/// Checks `commit` out from the bare repository into a worktree of its own at
/// `path`, apart from the pull request's checkout and any edits in it.
/// Callers hold `lock_repository` around it, and remove it afterwards with
/// `remove_detached_worktree`.
pub async fn add_detached_worktree(tools: &Tools, repository: &Path, path: &Path, commit: &str) -> Result<(), String> {
    create_parent(path)?;
    Git { tools }
        .run(Some(repository), &["worktree", "add", "--quiet", "--detach", &display(path), commit])
        .await
        .map(|_| ())
}

/// Removes a worktree made by `add_detached_worktree`, from git and from disk.
/// Callers hold `lock_repository` around it.
pub async fn remove_detached_worktree(tools: &Tools, repository: &Path, path: &Path) -> Result<(), String> {
    let git = Git { tools };
    let _ = git.run(Some(repository), &["worktree", "remove", "--force", &display(path)]).await;
    if path.exists() {
        std::fs::remove_dir_all(path)
            .map_err(|error| format!("Could not remove the double-check's checkout at {}: {error}", path.display()))?;
    }
    git.run(Some(repository), &["worktree", "prune"]).await.map(|_| ())
}

/// Runs git in `directory` and returns what it printed, trimmed.
pub(super) async fn git_output(tools: &Tools, directory: &Path, args: &[&str]) -> Result<String, String> {
    Git { tools }.run(Some(directory), args).await
}

/// Whether `directory`'s repository has `sha` as a commit.
pub(super) async fn has_commit_in(tools: &Tools, directory: &Path, sha: &str) -> bool {
    git_output(tools, directory, &["cat-file", "-e", &format!("{sha}^{{commit}}")]).await.is_ok()
}

/// The commit a pull request's worktree has checked out.
pub async fn head_sha(tools: &Tools, worktree: &Path) -> Result<String, String> {
    Git { tools }.run(Some(worktree), &["rev-parse", "HEAD"]).await
}

/// Whether the worktree's repository has `sha` as a commit, such as the one a
/// previous review ran at, which a force-push may have dropped.
pub async fn has_commit(tools: &Tools, worktree: &Path, sha: &str) -> bool {
    Git { tools }.run(Some(worktree), &["cat-file", "-e", &format!("{sha}^{{commit}}")]).await.is_ok()
}

/// Everything changed in the worktree since the pull request's head commit,
/// as a unified diff: transform steps' edits and applied findings alike.
/// New files are marked intent-to-add first, so they appear in the diff too.
pub async fn local_changes(tools: &Tools, worktree: &Path) -> Result<String, String> {
    let git = Git { tools };
    git.run(Some(worktree), &["add", "--all", "--intent-to-add"]).await?;
    let diff = git
        .run(Some(worktree), &["diff", "--no-color", "--no-ext-diff", "HEAD"])
        .await?;
    Ok(truncate_diff(diff))
}

/// Keeps a huge diff from flooding the webview; the worktree still has it all.
pub(super) fn truncate_diff(diff: String) -> String {
    if diff.len() <= MAX_DIFF_BYTES {
        return diff;
    }
    let end = (0..=MAX_DIFF_BYTES).rev().find(|index| diff.is_char_boundary(*index)).unwrap_or(0);
    let cut = diff[..end].rfind('\n').unwrap_or(end);
    format!("{}\n… The diff is longer than this; open the checkout to see the rest.", &diff[..cut])
}

/// The pull request's diff as GitHub shows it: from where the head branched
/// off the base to `head_sha`. Read from the bare repository, so it doesn't
/// depend on the worktree or its local edits.
pub async fn pull_request_diff(
    tools: &Tools,
    data_dir: &Path,
    repository: &str,
    base_ref: &str,
    head_sha: &str,
) -> Result<String, String> {
    let bare = layout(data_dir, repository, 0).repository;
    if !bare.join("HEAD").exists() {
        return Err("This pull request hasn't been checked out yet. Run the workflow first.".into());
    }
    Git { tools }
        .run(
            Some(&bare),
            &["diff", "--no-color", "--no-ext-diff", "--unified=3", &format!("refs/remotes/origin/{base_ref}...{head_sha}")],
        )
        .await
}

/// Where a push goes: the pull request's branch, in the repository it lives in.
pub struct PushTarget<'a> {
    /// `https://github.com/{repository}.git`; a local path in tests.
    pub url: String,
    pub repository: &'a str,
    pub branch: &'a str,
}

/// A file as it is in `commit`, read from the bare repository. `None` when the
/// commit has no such file. Git resolves `path` inside the commit, so it can't
/// reach anything else on disk.
///
/// Any other failure, such as the commit missing from the bare repository,
/// is an error with git's own words, so it isn't mistaken for a missing file.
pub async fn file_at_commit(
    tools: &Tools,
    data_dir: &Path,
    repository: &str,
    commit: &str,
    path: &str,
) -> Result<Option<Vec<u8>>, String> {
    let bare = layout(data_dir, repository, 0).repository;
    if !bare.join("HEAD").exists() {
        return Err("This pull request hasn't been checked out yet. Run the workflow first.".into());
    }
    let git = Git { tools };
    let unreadable = |stderr: &[u8]| {
        let summary = format!("Could not read {path} from the reviewed commit {commit}.");
        with_detail(summary, "git", Some(&reported_lines(&String::from_utf8_lossy(stderr))))
    };

    // ls-tree lists nothing for a path the commit doesn't have, and fails only
    // when the commit itself can't be read. Literal pathspecs keep `*` or `:`
    // in a path from matching other files.
    let listing = git
        .command(Some(&bare))
        .env("GIT_LITERAL_PATHSPECS", "1")
        .args(["ls-tree", "-z", commit, "--", path])
        .output()
        .await
        .map_err(|error| format!("Could not run git: {error}"))?;
    if !listing.status.success() {
        return Err(unreadable(&listing.stderr));
    }
    let Some(blob) = blob_named(&listing.stdout, path) else {
        return Ok(None);
    };

    let contents = git
        .command(Some(&bare))
        .args(["cat-file", "blob", &blob])
        .output()
        .await
        .map_err(|error| format!("Could not run git: {error}"))?;
    if !contents.status.success() {
        return Err(unreadable(&contents.stderr));
    }
    Ok(Some(contents.stdout))
}

/// The object id of the file `path` in `git ls-tree -z` output, whose
/// entries read `<mode> <type> <object>\t<path>`. Directories and
/// submodules aren't files, so they give `None`.
fn blob_named(listing: &[u8], path: &str) -> Option<String> {
    String::from_utf8_lossy(listing).split('\0').find_map(|entry| {
        let (header, name) = entry.split_once('\t')?;
        let mut fields = header.split(' ');
        let (_mode, kind, object) = (fields.next()?, fields.next()?, fields.next()?);
        (name == path && kind == "blob").then(|| object.to_string())
    })
}

/// Commits everything in the worktree and pushes it to the pull request's
/// branch, without forcing. Returns the new commit.
///
/// If the push fails, the commit is undone so the edits are uncommitted
/// again, just as before, and git's own explanation is returned.
pub async fn commit_and_push(
    tools: &Tools,
    worktree: &Path,
    credential_helper: &str,
    target: &PushTarget<'_>,
    message: &str,
) -> Result<String, String> {
    let git = Git { tools };
    git.run(Some(worktree), &["add", "--all"]).await?;
    let staged = git.run(Some(worktree), &["diff", "--cached", "--name-only"]).await?;
    if staged.is_empty() {
        return Err("The checkout has no changes to push.".into());
    }
    git.run(Some(worktree), &["commit", "--quiet", "--no-verify", "--message", message]).await?;
    let commit = git.run(Some(worktree), &["rev-parse", "HEAD"]).await?;

    let refspec = format!("HEAD:refs/heads/{}", target.branch);
    if let Err(stderr) = git.push(worktree, credential_helper, &target.url, &refspec).await {
        let undone = git.run(Some(worktree), &["reset", "--quiet", "--soft", "HEAD~1"]).await;
        let state = match undone {
            Ok(_) => "Nothing was pushed, and the changes are uncommitted again.",
            Err(_) => "Nothing was pushed, but the local commit couldn't be undone.",
        };
        return Err(push_error(target.repository, target.branch, state, &stderr));
    }
    Ok(commit)
}

/// Names the usual cause of a refused push, followed by git's own words.
pub fn push_error(head_repository: &str, head_ref: &str, state: &str, stderr: &str) -> String {
    let summary = if stderr.contains("non-fast-forward") || stderr.contains("fetch first") || stderr.contains("[rejected]") {
        format!("{head_ref} has new commits on GitHub, so the push was refused. {state} Run the workflow again to start from the latest commit.")
    } else if ["403", "Permission", "denied", "Repository not found", "Authentication failed", "could not read Username"]
        .iter()
        .any(|signal| stderr.contains(signal))
    {
        format!(
            "GitHub refused to let the GitHub CLI's login push to {head_repository}. {state} It needs the repo scope and \
             write access to that repository (for a fork, the author must allow edits from maintainers)."
        )
    } else {
        format!("The push to {head_ref} failed. {state}")
    };
    with_detail(summary, "git", Some(&reported_lines(stderr)))
}

/// Drops the previous run's worktree, including any edits its skills made.
async fn remove_worktree(git: &Git<'_>, paths: &CheckoutLayout) -> Result<(), String> {
    if paths.worktree.exists() {
        let worktree = display(&paths.worktree);
        // A worktree git no longer tracks is removed from disk below instead.
        let _ = git
            .run(Some(&paths.repository), &["worktree", "remove", "--force", &worktree])
            .await;
        if paths.worktree.exists() {
            std::fs::remove_dir_all(&paths.worktree)
                .map_err(|error| format!("Could not clear the previous checkout of this pull request: {error}"))?;
        }
    }
    git.run(Some(&paths.repository), &["worktree", "prune"]).await?;
    Ok(())
}

fn create_parent(path: &Path) -> Result<(), String> {
    match path.parent() {
        Some(parent) => std::fs::create_dir_all(parent)
            .map_err(|error| format!("Could not create Skillflow's checkout folder {}: {error}", parent.display())),
        None => Ok(()),
    }
}

fn display(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

struct Git<'a> {
    tools: &'a Tools,
}

impl Git<'_> {
    fn command(&self, directory: Option<&Path>) -> Command {
        let mut command = Command::new(&self.tools.git);
        if let Some(directory) = directory {
            command.arg("-C").arg(directory);
        }
        command
            .env("PATH", &self.tools.path)
            .env("GIT_TERMINAL_PROMPT", "0")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        command
    }

    async fn run(&self, directory: Option<&Path>, args: &[&str]) -> Result<String, String> {
        let output = self
            .command(directory)
            .args(args)
            .output()
            .await
            .map_err(|error| format!("Could not run git: {error}"))?;
        if output.status.success() {
            Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
        } else {
            Err(format!("git {} failed: {}", args[0], reported_lines(&String::from_utf8_lossy(&output.stderr))))
        }
    }

    /// Fetches with the GitHub CLI's login. The helper is set through
    /// environment variables, never the command line or a config file on
    /// disk, and only for requests to github.com.
    async fn fetch(
        &self,
        directory: &Path,
        credential_helper: &str,
        repository: &str,
        refspecs: &[&str],
    ) -> Result<(), String> {
        let mut command = self.command(Some(directory));
        let config = fetch_config(credential_helper);
        command.env("GIT_CONFIG_COUNT", config.len().to_string());
        for (index, (key, value)) in config.into_iter().enumerate() {
            command.env(format!("GIT_CONFIG_KEY_{index}"), key).env(format!("GIT_CONFIG_VALUE_{index}"), value);
        }
        let output = command
            .args(["fetch", "--quiet", "--no-tags", "origin"])
            .args(refspecs)
            .output()
            .await
            .map_err(|error| format!("Could not run git: {error}"))?;
        if output.status.success() {
            Ok(())
        } else {
            Err(fetch_error(repository, &String::from_utf8_lossy(&output.stderr)))
        }
    }
}

impl Git<'_> {
    /// Pushes with the GitHub CLI's login, set up as for `fetch`. Returns
    /// git's stderr when the push fails.
    async fn push(&self, worktree: &Path, credential_helper: &str, destination: &str, refspec: &str) -> Result<(), String> {
        let mut command = self.command(Some(worktree));
        let config = fetch_config(credential_helper);
        command.env("GIT_CONFIG_COUNT", config.len().to_string());
        for (index, (key, value)) in config.into_iter().enumerate() {
            command.env(format!("GIT_CONFIG_KEY_{index}"), key).env(format!("GIT_CONFIG_VALUE_{index}"), value);
        }
        let output = command
            .args(["push", "--quiet", "--no-verify", destination, refspec])
            .output()
            .await
            .map_err(|error| format!("Could not run git: {error}"))?;
        if output.status.success() {
            Ok(())
        } else {
            Err(String::from_utf8_lossy(&output.stderr).into_owned())
        }
    }
}

/// Everything git printed, on one line.
fn reported_lines(stderr: &str) -> String {
    stderr.lines().map(str::trim).filter(|line| !line.is_empty()).collect::<Vec<_>>().join(" ")
}

/// Names the usual cause of a failed fetch, followed by git's own words.
pub fn fetch_error(repository: &str, stderr: &str) -> String {
    let refused = ["Repository not found", "Authentication failed", "403", "could not read Username"]
        .iter()
        .any(|signal| stderr.contains(signal));
    let summary = if refused {
        format!(
            "GitHub refused to let the GitHub CLI's login fetch {repository}. It needs the repo scope and access to this repository (run `gh auth status` to see which account and scopes it has)."
        )
    } else if stderr.contains("couldn't find remote ref") {
        "GitHub no longer has this pull request's branch or its base branch.".to_string()
    } else {
        "Could not fetch the pull request.".to_string()
    };
    with_detail(summary, "git", Some(&reported_lines(stderr)))
}

#[cfg(test)]
mod tests;
