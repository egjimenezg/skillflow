//! What changed in a pull request since its workflow last finished: the
//! commits pushed after the commit the run ended at, the files they touch and
//! their diff.
//!
//! Read with git from the bare repository a run fetched the pull request into
//! (`checkout`), after fetching its head again with the GitHub CLI's login,
//! so it needs no more access than a run does (GitHub's compare API would
//! need a pasted token to read contents).

use std::path::Path;

use serde::Serialize;

use super::checkout::{self, git_output, has_commit_in, truncate_diff};
use crate::environment::Tools;

/// The most commits listed; the diff and file list still cover them all.
const MAX_COMMITS: usize = 50;
const FIELD_SEPARATOR: char = '\u{1f}';

/// `ChangesSinceRun` in `src/lib/tauri/types.ts`.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangesSinceRun {
    /// The commit the run finished at.
    pub ran_at: String,
    /// The pull request's head on GitHub now.
    pub head_sha: String,
    /// The branch was rewritten (force-pushed), so `ran_at` isn't in its
    /// history anymore; the diff still compares the two commits.
    pub rewritten: bool,
    /// Newest first, at most `MAX_COMMITS`.
    pub commits: Vec<NewCommit>,
    /// How many commits there are in all.
    pub commit_count: usize,
    pub files: Vec<ChangedFile>,
    pub diff: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NewCommit {
    pub sha: String,
    pub author: String,
    /// ISO 8601, as git reports it.
    pub authored_at: String,
    /// The first line of its message.
    pub subject: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangedFile {
    pub path: String,
    /// `None` for a binary file.
    pub additions: Option<u32>,
    pub deletions: Option<u32>,
}

/// Fetches the pull request's head and describes what changed since `ran_at`.
/// Callers hold `checkout::lock_repository` around it.
pub async fn since_run(
    tools: &Tools,
    data_dir: &Path,
    credential_helper: &str,
    repository: &str,
    pull_number: u64,
    ran_at: &str,
) -> Result<ChangesSinceRun, String> {
    let head = checkout::fetch_latest_head(tools, data_dir, credential_helper, repository, pull_number).await?;
    let bare = checkout::layout(data_dir, repository, pull_number).repository;
    describe(tools, &bare, ran_at, &head).await
}

/// What changed in `repository` from `ran_at` to `head`.
pub async fn describe(tools: &Tools, repository: &Path, ran_at: &str, head: &str) -> Result<ChangesSinceRun, String> {
    if !has_commit_in(tools, repository, ran_at).await {
        return Err(format!(
            "Skillflow's copy of the repository no longer has the commit the run finished at ({}), so it can't tell what changed since.",
            short(ran_at)
        ));
    }
    let rewritten = git_output(tools, repository, &["merge-base", "--is-ancestor", ran_at, head]).await.is_err();
    let range = format!("{ran_at}..{head}");
    let count = git_output(tools, repository, &["rev-list", "--count", &range]).await?;
    let log_format = format!("--format=%H{FIELD_SEPARATOR}%an{FIELD_SEPARATOR}%aI{FIELD_SEPARATOR}%s");
    let max_count = format!("--max-count={MAX_COMMITS}");
    let log = git_output(tools, repository, &["log", "--no-color", &log_format, &max_count, &range]).await?;
    let numstat = git_output(tools, repository, &["diff", "--no-color", "--no-ext-diff", "--numstat", ran_at, head]).await?;
    let diff = git_output(tools, repository, &["diff", "--no-color", "--no-ext-diff", "--unified=3", ran_at, head]).await?;
    Ok(ChangesSinceRun {
        ran_at: ran_at.to_string(),
        head_sha: head.to_string(),
        rewritten,
        commits: parse_log(&log),
        commit_count: count.parse().unwrap_or(0),
        files: parse_numstat(&numstat),
        diff: truncate_diff(diff),
    })
}

fn short(sha: &str) -> &str {
    &sha[..sha.len().min(7)]
}

/// `git log` lines of `sha␟author␟date␟subject`.
pub fn parse_log(log: &str) -> Vec<NewCommit> {
    log.lines()
        .filter_map(|line| {
            let mut fields = line.splitn(4, FIELD_SEPARATOR);
            Some(NewCommit {
                sha: fields.next()?.to_string(),
                author: fields.next()?.to_string(),
                authored_at: fields.next()?.to_string(),
                subject: fields.next().unwrap_or_default().to_string(),
            })
        })
        .collect()
}

/// `git diff --numstat` lines: additions, deletions (`-` for binary files), path.
pub fn parse_numstat(numstat: &str) -> Vec<ChangedFile> {
    numstat
        .lines()
        .filter_map(|line| {
            let mut fields = line.splitn(3, '\t');
            let additions = fields.next()?.parse().ok();
            let deletions = fields.next()?.parse().ok();
            Some(ChangedFile { path: fields.next()?.to_string(), additions, deletions })
        })
        .collect()
}

#[cfg(test)]
mod tests;
