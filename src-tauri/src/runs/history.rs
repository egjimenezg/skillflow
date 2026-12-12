//! Which pull requests have been through a workflow: the latest run of each
//! that finished every step, saved so a review watch doesn't pick them again
//! after a restart. Failed and cancelled runs aren't recorded.
//!
//! It also counts a watch's failed runs of each pull request at its head
//! commit, so a watch retries a failed run once and then waits for the user
//! (`watches::selection`). New commits start the count again.
//!
//! The runs themselves, with their findings, are saved by `saved_work.rs`,
//! which keeps each pull request's latest run however it ended.

use std::collections::BTreeMap;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

use crate::store::{JsonFile, Versioned};

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum StartedBy {
    /// The user, from a pull request's workspace.
    You,
    Watch,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompletedRun {
    pub head_sha: String,
    pub finished_at: DateTime<Utc>,
    pub started_by: StartedBy,
}

/// A watch's failed runs of one pull request at one commit.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchFailures {
    pub head_sha: String,
    pub failures: u32,
    pub last_failed_at: DateTime<Utc>,
    /// The latest run's error, exactly as reported.
    pub last_error: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunHistory {
    #[serde(default)]
    version: u32,
    /// By pull request, as `owner/name#number`.
    #[serde(default)]
    pub pull_requests: BTreeMap<String, CompletedRun>,
    /// By pull request; removed once a run of it finishes. Since version 2.
    #[serde(default)]
    pub watch_failures: BTreeMap<String, WatchFailures>,
}

impl Versioned for RunHistory {
    const CURRENT: u32 = 2;
    fn version(&self) -> u32 {
        self.version
    }
    fn set_version(&mut self, version: u32) {
        self.version = version;
    }
}

pub type RunHistoryFile = JsonFile<RunHistory>;

pub fn record(file: &RunHistoryFile, pull_request: &str, run: CompletedRun) -> Result<(), String> {
    file.update(|history| {
        history.watch_failures.remove(pull_request);
        history.pull_requests.insert(pull_request.to_string(), run);
        Ok(())
    })
}

/// Counts a failed watch run, starting again at one for a new head commit.
pub fn record_watch_failure(
    file: &RunHistoryFile,
    pull_request: &str,
    head_sha: &str,
    error: &str,
    now: DateTime<Utc>,
) -> Result<(), String> {
    file.update(|history| {
        let failures = match history.watch_failures.get(pull_request) {
            Some(previous) if previous.head_sha == head_sha => previous.failures + 1,
            _ => 1,
        };
        history.watch_failures.insert(
            pull_request.to_string(),
            WatchFailures { head_sha: head_sha.to_string(), failures, last_failed_at: now, last_error: error.to_string() },
        );
        Ok(())
    })
}

#[cfg(test)]
mod tests;
