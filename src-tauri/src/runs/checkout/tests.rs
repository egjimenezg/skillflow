use std::path::{Path, PathBuf};

use super::{authorization_header, fetch_config, fetch_error, fetch_refspecs, layout, FetchAuth};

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
fn sends_the_token_as_basic_credentials() {
    // base64("x-access-token:abc")
    assert_eq!(authorization_header(" abc\n"), "AUTHORIZATION: basic eC1hY2Nlc3MtdG9rZW46YWJj");
}

#[test]
fn explains_a_refused_fetch_and_keeps_what_git_said() {
    let message = fetch_error("egjimenezg/MainInventory", "remote: Repository not found.\nfatal: repository not found\n");

    assert_eq!(
        message,
        "GitHub refused to let this account fetch egjimenezg/MainInventory. A token needs Contents: Read access to it; \
         a GitHub CLI login needs the repo scope. (git: remote: Repository not found. fatal: repository not found)"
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
fn authenticates_fetches_with_a_header_or_the_github_cli() {
    let helper = "!'/opt/homebrew/bin/gh' auth git-credential".to_string();

    assert_eq!(
        (fetch_config(&FetchAuth::Token("abc".into())), fetch_config(&FetchAuth::CredentialHelper(helper.clone()))),
        (
            vec![
                ("credential.helper", String::new()),
                ("http.https://github.com/.extraheader", "AUTHORIZATION: basic eC1hY2Nlc3MtdG9rZW46YWJj".to_string()),
            ],
            vec![("credential.helper", String::new()), ("credential.https://github.com.helper", helper)],
        )
    );
}
