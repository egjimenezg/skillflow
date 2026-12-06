//! Which pull requests have been through a workflow: the latest run of each
//! that finished every step, saved so a review watch doesn't pick them again
//! after a restart. Failed and cancelled runs aren't recorded.
//!
//! Only this record survives a restart. The runs themselves, with their
//! findings, still live in the webview's memory.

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

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunHistory {
    #[serde(default)]
    version: u32,
    /// By pull request, as `owner/name#number`.
    #[serde(default)]
    pub pull_requests: BTreeMap<String, CompletedRun>,
}

impl Versioned for RunHistory {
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
        history.pull_requests.insert(pull_request.to_string(), run);
        Ok(())
    })
}
