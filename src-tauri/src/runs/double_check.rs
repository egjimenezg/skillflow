//! Double-checks one finding before the user acts on it.
//!
//! A fresh `claude -p` session, read-only, looks at the finding in a worktree
//! of its own at the reviewed commit, and says through `--json-schema`
//! whether the problem is real. It never resumes the review that reported the
//! finding, so it doesn't start out agreeing with it, and its worktree is
//! apart from the pull request's checkout, so a run or an application can go
//! on meanwhile and edits made there don't change what it sees.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::watch;

use super::checkout;
use super::claude::{self, StepContext, StepProgress, Turn};
use super::findings::{usable_trace, Severity, TraceStep};
use super::{valid_branch_name, valid_commit, valid_identifier};
use crate::environment::{self, Tools};
use crate::valid_repository;

/// The finding travels in the prompt, which is a command-line argument.
const MAX_FINDING_BYTES: usize = 50_000;
const MAX_EVIDENCE: usize = 8;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DoubleCheckRequest {
    /// Identifies the check, so `cancel_workflow_run` can stop it.
    pub check_id: String,
    pub repository: String,
    pub pull_number: u64,
    pub base_ref: String,
    /// The commit the review saw, which the finding's lines refer to.
    pub commit: String,
    pub finding: FindingToCheck,
}

/// What the session is told about the finding.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FindingToCheck {
    pub severity: Severity,
    pub title: String,
    pub explanation: String,
    pub file: String,
    pub line: u32,
    #[serde(default)]
    pub trace: Vec<TraceStep>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CheckVerdict {
    /// The problem happens as the finding says, or close to it.
    Confirmed,
    /// The code prevents it.
    Refuted,
    /// The code alone can't settle it.
    Unsure,
}

/// The outcome of a double-check (`DoubleCheck` in `src/lib/tauri/types.ts`).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DoubleCheck {
    pub verdict: CheckVerdict,
    pub reasoning: String,
    /// The lines that decide it, each with what it shows.
    pub evidence: Vec<TraceStep>,
    pub cost_usd: Option<f64>,
}

pub fn validate(request: &DoubleCheckRequest) -> Result<(), String> {
    if !valid_repository(&request.repository) || !valid_branch_name(&request.base_ref) {
        return Err("This pull request's repository or base branch name is not supported.".into());
    }
    if !valid_identifier(&request.check_id) {
        return Err("The double-check's id is invalid.".into());
    }
    if !valid_commit(&request.commit) {
        return Err("The commit this finding was reported on is unknown. Run the workflow again.".into());
    }
    if request.finding.title.trim().is_empty() {
        return Err("This finding has no title to check.".into());
    }
    let size = serde_json::to_string(&request.finding).map(|text| text.len()).unwrap_or(usize::MAX);
    if size > MAX_FINDING_BYTES {
        return Err("This finding is too long to double-check.".into());
    }
    Ok(())
}

/// Checks the finding at the reviewed commit and returns what the session
/// concluded; what it does along the way goes to `activity`.
pub async fn check(
    request: &DoubleCheckRequest,
    data_dir: &Path,
    mut cancel: watch::Receiver<bool>,
    activity: &(dyn Fn(String) + Sync),
) -> Result<DoubleCheck, String> {
    let tools = environment::tools().await?;
    let repository = checkout::layout(data_dir, &request.repository, request.pull_number).repository;
    let worktree = worktree_path(data_dir, &request.check_id);

    let lock = checkout::lock_repository(&request.repository).await;
    let added = add_worktree(&tools, &repository, &worktree, &request.commit).await;
    drop(lock);
    added?;

    let context = StepContext {
        run_id: &request.check_id,
        repository: &request.repository,
        pull_number: request.pull_number,
        base_ref: &request.base_ref,
        review_since: None,
    };
    let report = |progress: StepProgress| {
        if let StepProgress::Activity(text) = progress {
            activity(text);
        }
    };
    let arguments = claude::double_check_arguments(&prompt(&request.finding), &context, verdict_schema());
    let checked = match claude::run_turn(&tools, &worktree, arguments, &mut cancel, &report).await {
        Ok(turn) => interpret(turn),
        Err(message) => Err(message),
    };

    let _lock = checkout::lock_repository(&request.repository).await;
    let removed = checkout::remove_detached_worktree(&tools, &repository, &worktree).await;
    match (checked, removed) {
        (Ok(result), Ok(())) => Ok(result),
        (Ok(_), Err(message)) => Err(format!("The double-check finished, but {}", lowercase_first(&message))),
        (Err(message), _) => Err(message),
    }
}

/// Where a check's own worktree goes, under the app's data folder.
pub fn worktree_path(data_dir: &Path, check_id: &str) -> PathBuf {
    // `check_id` is validated as letters, digits and dashes.
    data_dir.join("double-checks").join(check_id)
}

/// The reviewed commit, checked out on its own, once the bare repository is
/// known to have it.
async fn add_worktree(tools: &Tools, repository: &Path, worktree: &Path, commit: &str) -> Result<(), String> {
    if !repository.join("HEAD").exists() {
        return Err("Skillflow has no copy of this pull request's repository. Run the workflow again, then double-check.".into());
    }
    if !checkout::has_commit_in(tools, repository, commit).await {
        return Err(format!(
            "Skillflow's copy of the repository no longer has the reviewed commit ({}). Run the workflow again.",
            &commit[..7]
        ));
    }
    checkout::add_detached_worktree(tools, repository, worktree, commit).await
}

fn lowercase_first(text: &str) -> String {
    let mut characters = text.chars();
    match characters.next() {
        Some(first) => first.to_lowercase().chain(characters).collect(),
        None => String::new(),
    }
}

pub fn prompt(finding: &FindingToCheck) -> String {
    let described = serde_json::to_string_pretty(finding).unwrap_or_default();
    format!(
        "A code review reported the finding below on this pull request. Check on your own whether it is real. \
         Read the code it points to and follow how that code actually runs: its callers, and any guards, types, \
         configuration or tests that would prevent the problem or make it worse. Don't take the finding's word for \
         anything, and don't dismiss it without evidence. Line 0 means the whole file.\n\n\
         ```json\n{described}\n```\n\n\
         Report through the structured output: confirmed if the problem really happens (say so if it happens \
         differently than described), refuted if the code prevents it, or unsure if the code alone can't settle \
         it. Give your reasoning in a few sentences, and as evidence the lines that decide it, each with a short note."
    )
}

pub fn verdict_schema() -> String {
    json!({
        "type": "object",
        "additionalProperties": false,
        "required": ["verdict", "reasoning", "evidence"],
        "properties": {
            "verdict": { "type": "string", "enum": ["confirmed", "refuted", "unsure"] },
            "reasoning": { "type": "string", "description": "A few sentences: why the problem does or doesn't happen" },
            "evidence": {
                "type": "array",
                "maxItems": MAX_EVIDENCE,
                "items": {
                    "type": "object",
                    "additionalProperties": false,
                    "required": ["file", "line", "note"],
                    "properties": {
                        "file": { "type": "string", "description": "Path relative to the repository root" },
                        "line": { "type": "integer", "minimum": 1 },
                        "note": { "type": "string", "description": "One short sentence: what this line shows" }
                    }
                }
            }
        }
    })
    .to_string()
}

#[derive(Deserialize)]
struct Report {
    verdict: CheckVerdict,
    reasoning: String,
    #[serde(default)]
    evidence: Vec<TraceStep>,
}

/// Decides how the session ended from its final `result` event.
pub fn interpret(turn: Turn) -> Result<DoubleCheck, String> {
    if turn.cancelled {
        return Err("The double-check was cancelled.".into());
    }
    let Some(result) = turn.result else {
        let detail = claude::last_line(&turn.stderr).map(|line| format!(": {line}")).unwrap_or_default();
        return Err(format!("Claude Code exited without a result{detail}"));
    };
    if result.subtype == "error_max_budget_usd" {
        return Err(format!("Stopped at the double-check's ${} budget.", claude::DOUBLE_CHECK_BUDGET_USD));
    }
    if !result.succeeded {
        return Err(claude::failure_summary(&result));
    }
    let Some(output) = result.structured_output.as_ref() else {
        return Err("Claude Code finished without saying whether the finding holds.".into());
    };
    let mut checked = from_output(output)?;
    checked.cost_usd = result.cost_usd;
    Ok(checked)
}

pub fn from_output(output: &Value) -> Result<DoubleCheck, String> {
    let report: Report = serde_json::from_value(output.clone())
        .map_err(|_| "Claude Code's double-check didn't match the expected format.".to_string())?;
    Ok(DoubleCheck {
        verdict: report.verdict,
        reasoning: report.reasoning.trim().to_string(),
        evidence: usable_trace(report.evidence),
        cost_usd: None,
    })
}

#[cfg(test)]
mod tests;
