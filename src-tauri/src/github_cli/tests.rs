use std::path::Path;

use serde_json::json;

use super::{credential_helper_for, error_message, values_in};

#[test]
fn reads_back_to_back_pages_as_separate_values() {
    let output = "[{\"id\":1},{\"id\":2}][{\"id\":3}]\n";

    assert_eq!(values_in(output), Ok(vec![json!([{ "id": 1 }, { "id": 2 }]), json!([{ "id": 3 }])]));
}

#[test]
fn refuses_output_that_is_not_json() {
    assert!(values_in("<html>").is_err());
}

#[test]
fn explains_a_missing_login_and_keeps_what_gh_said() {
    let login = "The GitHub CLI isn't logged in to github.com. Run `gh auth login` in a terminal, then try again.";

    assert_eq!(
        (
            error_message(Some(4), "To get started with GitHub CLI, please run:  gh auth login\n"),
            error_message(Some(1), "gh: Bad credentials (HTTP 401)"),
        ),
        (
            format!("{login} (gh: To get started with GitHub CLI, please run:  gh auth login)"),
            format!("{login} (gh: gh: Bad credentials (HTTP 401))"),
        )
    );
}

#[test]
fn keeps_gh_explanation_of_an_api_failure() {
    assert_eq!(
        error_message(Some(1), "gh: Resource not accessible by integration (HTTP 403)\n"),
        "GitHub denied this request. Check the token permissions, organization approval, or API rate limit. \
         (gh: gh: Resource not accessible by integration (HTTP 403))"
    );
}

#[test]
fn reports_every_line_of_other_failures() {
    assert_eq!(
        error_message(Some(1), "error connecting to api.github.com\ncheck your internet connection\n"),
        "The GitHub CLI failed. (gh: error connecting to api.github.com check your internet connection)"
    );
}

#[test]
fn builds_a_credential_helper_that_runs_gh_by_its_full_path() {
    assert_eq!(
        credential_helper_for(Path::new("/opt/homebrew/bin/gh")),
        Ok("!'/opt/homebrew/bin/gh' auth git-credential".to_string())
    );
    assert!(credential_helper_for(Path::new("/odd'path/gh")).is_err());
}

/// Lists the first repositories of this machine's GitHub CLI login:
/// `cargo test lists_repositories_with_the_local_github_cli -- --ignored --nocapture`
#[test]
#[ignore]
fn lists_repositories_with_the_local_github_cli() {
    tauri::async_runtime::block_on(async {
        let user = super::get("user").await.unwrap();
        let repositories = super::get_all("user/repos?per_page=100").await.unwrap();
        println!("logged in as {}; {} repositories", user["login"], repositories.len());
    });
}
