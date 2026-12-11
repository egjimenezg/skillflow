//! Finds the open pull requests in a repository that wait on the account's
//! review, and when that review was requested.
//!
//! GitHub search's `review-requested:@me` covers requests to the account and
//! to any team it belongs to (`user-review-requested:@me` would cover only
//! direct ones). Search doesn't say when a review was requested, so each pull
//! request's timeline is read for its `review_requested` events. Everything
//! is a GET through `github::get`, so a pasted token stays read-only.

use chrono::{DateTime, Utc};
use serde_json::Value;

use crate::github::{self, GitHubAccess};

/// GitHub search returns at most 1,000 results, 100 a page.
const MAX_SEARCH_PAGES: usize = 10;
const SEARCH_PAGE_SIZE: usize = 100;
/// Repositories searched together in one query. Each adds a `repo:`
/// qualifier, and GitHub refuses queries past a few hundred characters.
const REPOSITORIES_PER_SEARCH: usize = 5;

/// An open pull request waiting on the account's review.
#[derive(Debug, Clone, PartialEq)]
pub struct Candidate {
    pub number: u64,
    pub title: String,
    pub url: String,
    pub head_sha: String,
    pub base_ref: String,
    pub requested_at: DateTime<Utc>,
}

pub async fn waiting_on_review(access: &GitHubAccess, repository: &str) -> Result<Vec<Candidate>, String> {
    let viewer = github::get(access, "user")
        .await
        .map_err(|error| format!("Couldn't read which GitHub account this watch uses: {error}"))?;
    let login = viewer
        .get("login")
        .and_then(Value::as_str)
        .ok_or("GitHub returned an account without a login.")?
        .to_string();

    let mut candidates = Vec::new();
    for number in search(access, repository).await? {
        let pull = github::get(access, &format!("repos/{repository}/pulls/{number}"))
            .await
            .map_err(|error| format!("Couldn't read {repository}#{number}: {error}"))?;
        // Search can lag behind a pull request that just closed or merged.
        if pull.get("state").and_then(Value::as_str) != Some("open") {
            continue;
        }
        let timeline = github::get_all(access, &format!("repos/{repository}/issues/{number}/timeline?per_page=100"))
            .await
            .map_err(|error| format!("Couldn't read the timeline of {repository}#{number}: {error}"))?;
        candidates.push(
            candidate(&login, &pull, &timeline)
                .ok_or_else(|| format!("GitHub returned {repository}#{number} without its title, commit or branches."))?,
        );
    }
    Ok(candidates)
}

async fn search(access: &GitHubAccess, repository: &str) -> Result<Vec<u64>, String> {
    let items = search_waiting_on_review(access, &format!("repo:{repository}"))
        .await
        .map_err(|error| format!("Couldn't search {repository} for pull requests waiting on your review: {error}"))?;
    Ok(items.iter().filter_map(|item| item.get("number").and_then(Value::as_u64)).collect())
}

/// The open pull requests in `repositories` that wait on the account's
/// review, directly or through one of its teams, as `owner/name#number`.
pub async fn waiting_on_review_in(access: &GitHubAccess, repositories: &[String]) -> Result<Vec<String>, String> {
    let mut keys = Vec::new();
    for group in repositories.chunks(REPOSITORIES_PER_SEARCH) {
        let qualifiers: Vec<String> = group.iter().map(|repository| format!("repo:{repository}")).collect();
        let items = search_waiting_on_review(access, &qualifiers.join("+")).await.map_err(|error| {
            format!("Couldn't search {} for pull requests waiting on your review: {error}", group.join(", "))
        })?;
        keys.extend(items.iter().filter_map(search_item_key));
    }
    Ok(keys)
}

/// `owner/name#number` for a search result, whose repository comes only as
/// its API URL (`https://api.github.com/repos/owner/name`).
pub fn search_item_key(item: &Value) -> Option<String> {
    let url = item.get("repository_url")?.as_str()?;
    let repository = &url[url.find("/repos/")? + "/repos/".len()..];
    Some(format!("{repository}#{}", item.get("number")?.as_u64()?))
}

/// Several `repo:` qualifiers match any of those repositories.
async fn search_waiting_on_review(access: &GitHubAccess, repositories: &str) -> Result<Vec<Value>, String> {
    let mut found = Vec::new();
    for page in 1..=MAX_SEARCH_PAGES {
        let path = format!(
            "search/issues?q={repositories}+is:pr+is:open+review-requested:%40me&sort=created&order=asc&per_page={SEARCH_PAGE_SIZE}&page={page}"
        );
        let results = github::get(access, &path).await?;
        let items = results.get("items").and_then(Value::as_array).cloned().unwrap_or_default();
        let last_page = items.len() < SEARCH_PAGE_SIZE;
        found.extend(items);
        if last_page {
            break;
        }
    }
    Ok(found)
}

/// The pull request as a candidate, or `None` when GitHub left out a field it needs.
pub fn candidate(viewer: &str, pull: &Value, timeline: &[Value]) -> Option<Candidate> {
    let text = |pointer: &str| pull.pointer(pointer).and_then(Value::as_str).map(str::to_string);
    let created_at = text("/created_at").and_then(|time| time.parse().ok())?;
    Some(Candidate {
        number: pull.get("number")?.as_u64()?,
        title: text("/title")?,
        url: text("/html_url")?,
        head_sha: text("/head/sha")?,
        base_ref: text("/base/ref")?,
        requested_at: review_requested_at(viewer, pull, timeline).unwrap_or(created_at),
    })
}

/// When the review waiting on `viewer` was requested.
///
/// A direct request counts from its latest event: asking again restarts the
/// wait. When only teams are asked, team membership isn't read (that needs
/// more permissions); search already said one of the waiting teams is the
/// viewer's, so the wait counts from the earliest of their latest requests.
/// `None` when the timeline has no matching event.
pub fn review_requested_at(viewer: &str, pull: &Value, timeline: &[Value]) -> Option<DateTime<Utc>> {
    let names = |pointer: &str, field: &str| -> Vec<String> {
        pull.pointer(pointer)
            .and_then(Value::as_array)
            .map(|items| items.iter().filter_map(|item| item.get(field)?.as_str().map(str::to_string)).collect())
            .unwrap_or_default()
    };
    let latest_request = |matches: &dyn Fn(&Value) -> bool| -> Option<DateTime<Utc>> {
        timeline
            .iter()
            .filter(|event| event.get("event").and_then(Value::as_str) == Some("review_requested") && matches(event))
            .filter_map(|event| event.get("created_at")?.as_str()?.parse().ok())
            .max()
    };

    let asked_directly = names("/requested_reviewers", "login").iter().any(|login| login.eq_ignore_ascii_case(viewer));
    if asked_directly {
        let names_viewer = |event: &Value| {
            event.pointer("/requested_reviewer/login").and_then(Value::as_str).is_some_and(|login| login.eq_ignore_ascii_case(viewer))
        };
        if let Some(requested) = latest_request(&names_viewer) {
            return Some(requested);
        }
    }
    names("/requested_teams", "slug")
        .iter()
        .filter_map(|slug| latest_request(&|event: &Value| event.pointer("/requested_team/slug").and_then(Value::as_str) == Some(slug)))
        .min()
}

#[cfg(test)]
mod tests;
