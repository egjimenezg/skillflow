//! Reads GitHub through the GitHub CLI (`gh`), for accounts connected with
//! its login instead of a token, such as in organizations that block
//! fine-grained personal access tokens.
//!
//! `gh` authenticates every call itself (OAuth, SSO, keychain storage), so
//! Skillflow never sees a token for these accounts. Reads use
//! `gh api --method GET` with a path Skillflow builds from validated names.
//! Every write Skillflow makes to GitHub (`post`) goes through `gh` too,
//! whichever way the account was connected.

use std::path::Path;
use std::process::Stdio;

use tokio::io::AsyncWriteExt;
use std::time::Duration;

use serde_json::{Deserializer, Value};
use tokio::process::Command;
use tokio::time::timeout;

use crate::environment;
use crate::github::{status_message, with_detail};

const HOSTNAME: &str = "github.com";
/// gh may wait on the macOS keychain, and a paginated list takes several requests.
const GH_TIMEOUT: Duration = Duration::from_secs(120);
/// gh's exit code when it has no login for the host.
const AUTH_REQUIRED_EXIT_CODE: i32 = 4;

pub async fn get(path: &str) -> Result<Value, String> {
    let output = api(path, Request::Get { paginate: false }).await?;
    values_in(&output)?
        .into_iter()
        .next()
        .ok_or_else(|| "The GitHub CLI returned an empty response.".to_string())
}

/// Every item of a paginated list. `--paginate` prints one JSON array per
/// page, back to back, so the arrays are read as a stream and joined.
pub async fn get_all(path: &str) -> Result<Vec<Value>, String> {
    let output = api(path, Request::Get { paginate: true }).await?;
    let mut items = Vec::new();
    for page in values_in(&output)? {
        match page {
            Value::Array(mut page_items) => items.append(&mut page_items),
            _ => return Err("The GitHub CLI returned an unexpected list response.".into()),
        }
    }
    Ok(items)
}

/// Sends `body` as JSON with a POST, such as a pull request review, and
/// returns what GitHub answered.
pub async fn post(path: &str, body: &Value) -> Result<Value, String> {
    let output = api(path, Request::Post { body }).await?;
    values_in(&output)?
        .into_iter()
        .next()
        .ok_or_else(|| "The GitHub CLI returned an empty response.".to_string())
}

enum Request<'a> {
    Get { paginate: bool },
    Post { body: &'a Value },
}

/// The git credential helper that lets `git fetch` use gh's login, as
/// `gh auth setup-git` would configure it, but only for Skillflow's fetches.
pub async fn git_credential_helper() -> Result<String, String> {
    credential_helper_for(&gh_path().await?)
}

fn credential_helper_for(gh: &Path) -> Result<String, String> {
    let path = gh.to_str().filter(|path| !path.contains('\'')).ok_or("The GitHub CLI's location is not supported.")?;
    Ok(format!("!'{path}' auth git-credential"))
}

async fn gh_path() -> Result<std::path::PathBuf, String> {
    environment::find("gh").await.ok_or_else(|| {
        "The GitHub CLI (gh) was not found. Install it and run `gh auth login`, or connect with a token instead."
            .to_string()
    })
}

async fn api(path: &str, request: Request<'_>) -> Result<String, String> {
    // A path starting with `-` would be read as an option.
    if path.is_empty() || path.starts_with('-') {
        return Err("Invalid GitHub API path.".into());
    }
    let mut command = Command::new(gh_path().await?);
    command
        .args(["api", "--hostname", HOSTNAME])
        .args(["-H", "Accept: application/vnd.github+json", "-H", "X-GitHub-Api-Version: 2022-11-28"]);
    let input = match request {
        Request::Get { paginate } => {
            command.args(["--method", "GET"]);
            if paginate {
                command.arg("--paginate");
            }
            None
        }
        // The body goes through stdin, never the command line.
        Request::Post { body } => {
            command.args(["--method", "POST", "--input", "-"]);
            Some(body.to_string())
        }
    };
    command
        .arg(path)
        .env("PATH", environment::search_path().await)
        .env("GH_PROMPT_DISABLED", "1")
        .env("GH_NO_UPDATE_NOTIFIER", "1")
        .env("NO_COLOR", "1")
        .stdin(if input.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    let output = timeout(GH_TIMEOUT, async {
        let mut child = command.spawn()?;
        if let (Some(input), Some(mut stdin)) = (input, child.stdin.take()) {
            stdin.write_all(input.as_bytes()).await?;
        }
        child.wait_with_output().await
    })
    .await
    .map_err(|_| "The GitHub CLI did not answer in time.".to_string())?
    .map_err(|error| format!("Could not run the GitHub CLI: {error}"))?;

    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout).into_owned())
    } else {
        Err(error_message(output.status.code(), &String::from_utf8_lossy(&output.stderr)))
    }
}

fn values_in(output: &str) -> Result<Vec<Value>, String> {
    Deserializer::from_str(output)
        .into_iter::<Value>()
        .collect::<Result<_, _>>()
        .map_err(|error| format!("The GitHub CLI returned a response Skillflow couldn't read: {error}"))
}

/// gh reports API failures as `gh: Not Found (HTTP 404)`. Its own words are
/// kept after Skillflow's summary, because they name what is missing.
fn error_message(exit_code: Option<i32>, stderr: &str) -> String {
    let reported = reported_lines(stderr);
    let summary = if exit_code == Some(AUTH_REQUIRED_EXIT_CODE) || http_status(stderr) == Some(401) {
        format!("The GitHub CLI isn't logged in to {HOSTNAME}. Run `gh auth login` in a terminal, then try again.")
    } else if let Some(status) = http_status(stderr) {
        status_message(status)
    } else {
        "The GitHub CLI failed.".to_string()
    };
    with_detail(summary, "gh", Some(&reported))
}

fn reported_lines(stderr: &str) -> String {
    stderr.lines().map(str::trim).filter(|line| !line.is_empty()).collect::<Vec<_>>().join(" ")
}

fn http_status(stderr: &str) -> Option<u16> {
    let start = stderr.rfind("(HTTP ")? + "(HTTP ".len();
    stderr[start..].split(')').next()?.trim().parse().ok()
}

#[cfg(test)]
mod tests;
