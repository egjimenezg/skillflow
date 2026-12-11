use std::path::{Path, PathBuf};

use super::{blob_named, fetch_config, fetch_error, fetch_refspecs, layout};

#[test]
fn keeps_one_bare_repository_per_repo_and_one_worktree_per_pull_request() {
    let paths = layout(Path::new("/data"), "octo/app", 42);

    assert_eq!(
        (paths.repository, paths.worktree),
        (PathBuf::from("/data/repositories/octo/app.git"), PathBuf::from("/data/worktrees/octo/app/42"))
    );
}

#[test]
fn fetches_the_pull_request_head_and_its_base_branch() {
    assert_eq!(
        fetch_refspecs(7, "main"),
        [
            "+refs/pull/7/head:refs/skillflow/pull/7".to_string(),
            "+refs/heads/main:refs/remotes/origin/main".to_string(),
        ]
    );
}

#[test]
fn explains_a_refused_fetch_and_keeps_what_git_said() {
    let message = fetch_error("egjimenezg/MainInventory", "remote: Repository not found.\nfatal: repository not found\n");

    assert_eq!(
        message,
        "GitHub refused to let the GitHub CLI's login fetch egjimenezg/MainInventory. It needs the repo scope and access \
         to this repository (run `gh auth status` to see which account and scopes it has). \
         (git: remote: Repository not found. fatal: repository not found)"
    );
}

#[test]
fn reports_what_git_said_for_other_failures() {
    let message = fetch_error("octo/app", "fatal: unable to access: Could not resolve host: github.com\n");

    assert_eq!(
        message,
        "Could not fetch the pull request. (git: fatal: unable to access: Could not resolve host: github.com)"
    );
}

#[test]
fn finds_only_a_file_with_exactly_the_requested_path() {
    let listing = b"100644 blob aaaa\tsrc/main.rs\0040000 tree bbbb\tsrc/lib\0";

    assert_eq!(
        (
            blob_named(listing, "src/main.rs"),
            blob_named(listing, "src/lib"),
            blob_named(listing, "src/other.rs"),
            blob_named(b"", "src/main.rs"),
        ),
        (Some("aaaa".to_string()), None, None, None)
    );
}

#[test]
fn fetches_with_the_github_cli_login_only() {
    let helper = "!'/opt/homebrew/bin/gh' auth git-credential";

    assert_eq!(
        fetch_config(helper),
        vec![("credential.helper", String::new()), ("credential.https://github.com.helper", helper.to_string())]
    );
}

#[test]
fn explains_a_refused_push_and_keeps_what_git_said() {
    let state = "Nothing was pushed, and the changes are uncommitted again.";

    assert_eq!(
        (
            super::push_error("octo/app", "fix-list", state, " ! [rejected]        HEAD -> fix-list (fetch first)\n"),
            super::push_error("octo/app", "fix-list", state, "remote: Permission to octo/app.git denied to someone.\n"),
        ),
        (
            "fix-list has new commits on GitHub, so the push was refused. Nothing was pushed, and the changes are \
             uncommitted again. Run the workflow again to start from the latest commit. \
             (git: ! [rejected]        HEAD -> fix-list (fetch first))"
                .to_string(),
            "GitHub refused to let the GitHub CLI's login push to octo/app. Nothing was pushed, and the changes are \
             uncommitted again. It needs the repo scope and write access to that repository (for a fork, the author \
             must allow edits from maintainers). (git: remote: Permission to octo/app.git denied to someone.)"
                .to_string(),
        )
    );
}

/// A local stand-in for GitHub: a bare remote with a `fix` branch, and a
/// detached checkout of it, as a run leaves one.
struct ScratchRemote {
    root: PathBuf,
    remote: PathBuf,
    checkout: PathBuf,
}

impl ScratchRemote {
    fn new(label: &str) -> Self {
        let root = std::env::temp_dir().join(format!("skillflow-push-{label}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let (remote, checkout) = (root.join("remote.git"), root.join("checkout"));
        std::fs::create_dir_all(&checkout).unwrap();
        let scratch = ScratchRemote { root, remote, checkout };
        scratch.git(&scratch.root, &["init", "--quiet", "--bare", "remote.git"]);
        scratch.git(&scratch.checkout, &["init", "--quiet"]);
        scratch.git(&scratch.checkout, &["config", "user.email", "test@example.com"]);
        scratch.git(&scratch.checkout, &["config", "user.name", "Test"]);
        std::fs::write(scratch.checkout.join("list.py"), "def first(items):\n    return items[0]\n").unwrap();
        scratch.git(&scratch.checkout, &["add", "."]);
        scratch.git(&scratch.checkout, &["commit", "--quiet", "-m", "head"]);
        scratch.git(&scratch.checkout, &["push", "--quiet", scratch.remote.to_str().unwrap(), "HEAD:refs/heads/fix"]);
        scratch.git(&scratch.checkout, &["checkout", "--quiet", "--detach"]);
        scratch
    }

    fn git(&self, directory: &Path, args: &[&str]) -> String {
        let output = std::process::Command::new("git").arg("-C").arg(directory).args(args).output().unwrap();
        assert!(output.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&output.stderr));
        String::from_utf8_lossy(&output.stdout).trim().to_string()
    }

    fn tools(&self) -> crate::environment::Tools {
        crate::environment::Tools {
            claude: PathBuf::from("claude"),
            git: PathBuf::from("git"),
            path: std::env::var_os("PATH").unwrap_or_default(),
            plugin_dirs: Vec::new(),
        }
    }

    fn target(&self) -> super::PushTarget<'static> {
        super::PushTarget { url: self.remote.to_str().unwrap().to_string(), repository: "octo/app", branch: "fix" }
    }
}

impl Drop for ScratchRemote {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

#[test]
fn commits_the_checkout_and_pushes_it_to_the_branch() {
    let scratch = ScratchRemote::new("ok");
    std::fs::write(scratch.checkout.join("list.py"), "def first(items):\n    return items[0] if items else None\n").unwrap();
    std::fs::write(scratch.checkout.join("NOTES.md"), "new file\n").unwrap();

    let pushed = tauri::async_runtime::block_on(super::commit_and_push(
        &scratch.tools(),
        &scratch.checkout,
        "",
        &scratch.target(),
        "Address review findings",
    ))
    .unwrap();

    assert_eq!(
        (
            scratch.git(&scratch.remote, &["rev-parse", "refs/heads/fix"]),
            scratch.git(&scratch.remote, &["log", "-1", "--format=%s", "fix"]),
            scratch.git(&scratch.remote, &["show", "--name-only", "--format=", "fix"]),
        ),
        (pushed, "Address review findings".to_string(), "NOTES.md\nlist.py".to_string())
    );
}

#[test]
fn undoes_the_commit_when_the_branch_moved_on() {
    let scratch = ScratchRemote::new("moved");
    let head = scratch.git(&scratch.checkout, &["rev-parse", "HEAD"]);
    // Someone else pushes to the branch after the run checked it out.
    let other = scratch.root.join("other");
    scratch.git(&scratch.root, &["clone", "--quiet", "--branch", "fix", scratch.remote.to_str().unwrap(), "other"]);
    scratch.git(&other, &["-c", "user.email=a@b.c", "-c", "user.name=A", "commit", "--quiet", "--allow-empty", "-m", "theirs"]);
    scratch.git(&other, &["push", "--quiet", "origin", "fix"]);
    std::fs::write(scratch.checkout.join("list.py"), "changed\n").unwrap();

    let error = tauri::async_runtime::block_on(super::commit_and_push(
        &scratch.tools(),
        &scratch.checkout,
        "",
        &scratch.target(),
        "Address review findings",
    ))
    .unwrap_err();

    assert!(error.starts_with("fix has new commits on GitHub, so the push was refused. Nothing was pushed"), "{error}");
    assert_eq!(
        (scratch.git(&scratch.checkout, &["rev-parse", "HEAD"]), scratch.git(&scratch.checkout, &["status", "--porcelain"])),
        (head, "M  list.py".to_string())
    );
}

#[test]
fn refuses_to_push_a_checkout_without_changes() {
    let scratch = ScratchRemote::new("clean");

    let error = tauri::async_runtime::block_on(super::commit_and_push(
        &scratch.tools(),
        &scratch.checkout,
        "",
        &scratch.target(),
        "Nothing",
    ))
    .unwrap_err();

    assert_eq!(error, "The checkout has no changes to push.");
}
