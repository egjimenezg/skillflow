//! Reads from the GitHub REST API for one connected account, either directly
//! with a pasted token or through the GitHub CLI's own login.
//!
//! Both routes take the same API paths (`user`, `repos/{owner}/{repo}/pulls`…)
//! and return the same JSON, so the commands built on them don't care which
//! one an account uses.

use reqwest::{
    header::{ACCEPT, AUTHORIZATION, LINK, USER_AGENT},
    Client, Response,
};
use serde_json::Value;

use crate::github_cli;

const API_ROOT: &str = "https://api.github.com/";

/// How Skillflow reaches GitHub for one account.
#[derive(Clone)]
pub enum GitHubAccess {
    /// A pasted personal access token, sent to the REST API by Skillflow.
    Token(String),
    /// The GitHub CLI's login. `gh` makes every call and keeps its own
    /// credentials, so Skillflow never holds a token for this account.
    GitHubCli,
}

impl GitHubAccess {
    /// How the webview labels the account.
    pub fn method_name(&self) -> &'static str {
        match self {
            GitHubAccess::Token(_) => "token",
            GitHubAccess::GitHubCli => "githubCli",
        }
    }
}

/// One JSON object, such as `user`.
pub async fn get(access: &GitHubAccess, path: &str) -> Result<Value, String> {
    match access {
        GitHubAccess::Token(token) => rest_get(&Client::new(), &format!("{API_ROOT}{path}"), token)
            .await?
            .json::<Value>()
            .await
            .map_err(|error| format!("GitHub returned an unexpected response: {error}")),
        GitHubAccess::GitHubCli => github_cli::get(path).await,
    }
}

/// Every item of a paginated list, such as `user/repos?per_page=100`.
pub async fn get_all(access: &GitHubAccess, path: &str) -> Result<Vec<Value>, String> {
    match access {
        GitHubAccess::Token(token) => rest_get_all(token, path).await,
        GitHubAccess::GitHubCli => github_cli::get_all(path).await,
    }
}

async fn rest_get_all(token: &str, path: &str) -> Result<Vec<Value>, String> {
    let client = Client::new();
    let mut items = Vec::new();
    let mut next_url = Some(format!("{API_ROOT}{path}"));
    while let Some(url) = next_url {
        let response = rest_get(&client, &url, token).await?;
        next_url = next_link(&response);
        let mut page = response
            .json::<Vec<Value>>()
            .await
            .map_err(|error| format!("GitHub returned an unexpected list response: {error}"))?;
        items.append(&mut page);
    }
    Ok(items)
}

async fn rest_get(client: &Client, url: &str, token: &str) -> Result<Response, String> {
    let response = client
        .get(url)
        .header(ACCEPT, "application/vnd.github+json")
        .header(AUTHORIZATION, format!("Bearer {}", token.trim()))
        .header(USER_AGENT, "skillflow-desktop")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .send()
        .await
        .map_err(|error| format!("Could not connect to GitHub. Check your connection and try again. ({error})"))?;

    if response.status().is_success() {
        return Ok(response);
    }
    let status = response.status().as_u16();
    let body = response.text().await.unwrap_or_default();
    Err(rest_error(status, &body))
}

/// Keeps GitHub's own explanation, which names what is missing (for
/// example "Resource not accessible by personal access token").
fn rest_error(status: u16, body: &str) -> String {
    let github_message = serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|body| body.get("message")?.as_str().map(str::to_string));
    with_detail(status_message(status), "GitHub", github_message.as_deref())
}

/// Adds what a tool or service reported to Skillflow's own summary.
pub fn with_detail(summary: String, source: &str, detail: Option<&str>) -> String {
    match detail.map(str::trim).filter(|detail| !detail.is_empty()) {
        Some(detail) => format!("{summary} ({source}: {detail})"),
        None => summary,
    }
}

pub fn status_message(status: u16) -> String {
    match status {
        401 => "GitHub rejected these credentials. Check them and try again.".into(),
        403 => "GitHub denied this request. Check the token permissions, organization approval, or API rate limit.".into(),
        404 => "A GitHub resource could not be found or this account cannot access it.".into(),
        422 => "GitHub could not process this request.".into(),
        code => format!("GitHub returned an error ({code})."),
    }
}

fn next_link(response: &Response) -> Option<String> {
    response
        .headers()
        .get(LINK)
        .and_then(|value| value.to_str().ok())
        .and_then(parse_next_link)
}

/// Pulls the `rel="next"` URL out of a GitHub `Link` header value.
fn parse_next_link(links: &str) -> Option<String> {
    links.split(',').find_map(|link| {
        if link.contains("rel=\"next\"") {
            let start = link.find('<')? + 1;
            let end = link[start..].find('>')? + start;
            Some(link[start..end].to_string())
        } else {
            None
        }
    })
}

#[cfg(test)]
mod tests;
