use std::path::{Path, PathBuf};

use super::{fetch_config, fetch_error, fetch_refspecs, layout};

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
fn fetches_with_the_github_cli_login_only() {
    let helper = "!'/opt/homebrew/bin/gh' auth git-credential";

    assert_eq!(
        fetch_config(helper),
        vec![("credential.helper", String::new()), ("credential.https://github.com.helper", helper.to_string())]
    );
}
