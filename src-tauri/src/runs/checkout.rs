//! Checks a pull request out into a git worktree that its skills run in.
//!
//! Each repository is fetched once into a bare repository under the app's data
//! directory, and each pull request gets its own worktree there. Steps of a run
//! share that worktree, so a review step sees the edits of the transform step
//! before it. Starting a new run for the same pull request replaces it.

use std::path::{Path, PathBuf};
use std::process::Stdio;

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use tokio::process::Command;

use crate::environment::Tools;
use crate::github::with_detail;

/// How `git fetch` authenticates to github.com.
pub enum FetchAuth {
    /// A personal access token, sent as an HTTP header.
    Token(String),
    /// A credential helper command, here the GitHub CLI's (`gh auth git-credential`).
    CredentialHelper(String),
}

/// The git configuration a fetch runs with, as `GIT_CONFIG_*` pairs.
///
/// An empty `credential.helper` first clears any configured helper, so git
/// never falls back to the macOS keychain or to a different stored login.
pub fn fetch_config(auth: &FetchAuth) -> Vec<(&'static str, String)> {
    let mut config = vec![("credential.helper", String::new())];
    match auth {
        FetchAuth::Token(token) => config.push(("http.https://github.com/.extraheader", authorization_header(token))),
        FetchAuth::CredentialHelper(helper) => config.push(("credential.https://github.com.helper", helper.clone())),
    }
    config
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

pub async fn prepare(
    tools: &Tools,
    data_dir: &Path,
    auth: &FetchAuth,
    repository: &str,
    pull_number: u64,
    base_ref: &str,
) -> Result<Checkout, String> {
    let paths = layout(data_dir, repository, pull_number);
    let git = Git { tools, auth };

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
    git.fetch(&paths.repository, repository, &[&head_refspec, &base_refspec])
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

/// The value of the `Authorization` header git sends to github.com.
pub fn authorization_header(token: &str) -> String {
    let credentials = BASE64.encode(format!("x-access-token:{}", token.trim()));
    format!("AUTHORIZATION: basic {credentials}")
}

struct Git<'a> {
    tools: &'a Tools,
    auth: &'a FetchAuth,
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

    /// Fetches as the account. Its credentials travel in environment variables,
    /// never in the command line (visible to `ps`) or in a config file on
    /// disk, and only for requests to github.com.
    async fn fetch(&self, directory: &Path, repository: &str, refspecs: &[&str]) -> Result<(), String> {
        let mut command = self.command(Some(directory));
        let config = fetch_config(self.auth);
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
            "GitHub refused to let this account fetch {repository}. A token needs Contents: Read access to it; a GitHub CLI login needs the repo scope."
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
