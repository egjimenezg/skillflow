use chrono::{DateTime, TimeZone, Utc};
use serde_json::{json, Value};

use super::{candidate, review_requested_at, search_item_key};

fn at(day: u32) -> DateTime<Utc> {
    Utc.with_ymd_and_hms(2026, 12, day, 12, 0, 0).unwrap()
}

fn pull(reviewers: &[&str], teams: &[&str]) -> Value {
    json!({
        "number": 42,
        "title": "Add supplier pages",
        "html_url": "https://github.com/octo/app/pull/42",
        "state": "open",
        "created_at": at(1).to_rfc3339(),
        "head": { "sha": "a".repeat(40) },
        "base": { "ref": "main" },
        "requested_reviewers": reviewers.iter().map(|login| json!({ "login": login })).collect::<Vec<_>>(),
        "requested_teams": teams.iter().map(|slug| json!({ "slug": slug })).collect::<Vec<_>>(),
    })
}

fn asked(login: &str, day: u32) -> Value {
    json!({ "event": "review_requested", "created_at": at(day).to_rfc3339(), "requested_reviewer": { "login": login } })
}

fn asked_team(slug: &str, day: u32) -> Value {
    json!({ "event": "review_requested", "created_at": at(day).to_rfc3339(), "requested_team": { "slug": slug } })
}

#[test]
fn a_direct_request_counts_from_the_latest_time_the_viewer_was_asked() {
    let timeline = [asked("You", 2), asked("someone", 3), asked("you", 4), asked_team("web", 1)];

    assert_eq!(review_requested_at("you", &pull(&["you"], &["web"]), &timeline), Some(at(4)));
}

#[test]
fn a_team_request_counts_from_the_earliest_waiting_team() {
    // `old` was asked and has since reviewed, so it no longer waits.
    let timeline = [asked_team("web", 3), asked_team("web", 5), asked_team("api", 4), asked_team("old", 1)];

    assert_eq!(review_requested_at("you", &pull(&[], &["web", "api"]), &timeline), Some(at(4)));
}

#[test]
fn falls_back_to_when_the_pull_request_was_opened() {
    let found = candidate("you", &pull(&["you"], &[]), &[json!({ "event": "commented" })]).unwrap();

    assert_eq!(
        (found.number, found.base_ref.as_str(), found.requested_at),
        (42, "main", at(1))
    );
}

#[test]
fn refuses_a_pull_request_missing_what_a_run_needs() {
    let mut incomplete = pull(&["you"], &[]);
    incomplete.as_object_mut().unwrap().remove("head");

    assert_eq!(candidate("you", &incomplete, &[]), None);
}

/// Reads real pull requests with your GitHub CLI login. Set
/// SKILLFLOW_WATCH_REPOSITORY (owner/name), and optionally
/// SKILLFLOW_WATCH_PULL_REQUEST to also read one pull request's timeline.
#[test]
#[ignore = "calls GitHub through your local GitHub CLI login"]
fn finds_real_pull_requests_waiting_on_review() {
    use crate::github::{self, GitHubAccess};

    let repository = std::env::var("SKILLFLOW_WATCH_REPOSITORY").expect("set SKILLFLOW_WATCH_REPOSITORY to owner/name");
    tauri::async_runtime::block_on(async {
        let access = GitHubAccess::GitHubCli;
        let waiting = super::waiting_on_review(&access, &repository).await.unwrap();
        println!("{} pull request(s) in {repository} wait on your review:", waiting.len());
        for candidate in &waiting {
            println!("  #{} requested {} · {}", candidate.number, candidate.requested_at, candidate.title);
        }

        if let Ok(number) = std::env::var("SKILLFLOW_WATCH_PULL_REQUEST") {
            let viewer = github::get(&access, "user").await.unwrap();
            let pull = github::get(&access, &format!("repos/{repository}/pulls/{number}")).await.unwrap();
            let timeline = github::get_all(&access, &format!("repos/{repository}/issues/{number}/timeline?per_page=100")).await.unwrap();
            let read = candidate(viewer["login"].as_str().unwrap(), &pull, &timeline).unwrap();
            println!("#{number}: {} timeline events; counts from {} ({:?})", timeline.len(), read.requested_at, read.title);
        }
    });
}

#[test]
fn names_a_search_result_by_its_repository_and_number() {
    let item = json!({ "number": 7, "repository_url": "https://api.github.com/repos/octo/app" });
    assert_eq!(search_item_key(&item), Some("octo/app#7".to_string()));
    assert_eq!(search_item_key(&json!({ "number": 7 })), None);
}
