//! Applies the findings the user accepted, in the pull request's checkout.
//!
//! One `claude -p` session edits the worktree the run used, with a transform
//! step's permissions, and reports through `--json-schema` whether it addressed
//! each finding. The edits stay local: the result carries the worktree's diff,
//! and nothing is committed or pushed.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::watch;

use super::checkout;
use super::claude::{self, StepContext, StepProgress, Turn};
use super::findings::{Severity, SuggestedChange, TraceStep};
use super::{valid_branch_name, valid_commit, valid_identifier, StepOutcome};
use crate::environment::{self, Tools};
use crate::valid_repository;

const MAX_FINDINGS: usize = 100;
/// The findings travel in the prompt, which is a command-line argument.
const MAX_FINDINGS_BYTES: usize = 200_000;
const MAX_FINDING_ID_LENGTH: usize = 200;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApplyRequest {
    pub application_id: String,
    pub repository: String,
    pub pull_number: u64,
    pub base_ref: String,
    /// The commit the run checked out, which the findings' lines refer to.
    pub head_sha: String,
    pub findings: Vec<FindingToApply>,
}

/// What Claude is told about one accepted finding.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FindingToApply {
    pub id: String,
    pub severity: Severity,
    pub title: String,
    pub explanation: String,
    pub file: String,
    pub line: u32,
    pub suggested_change: Option<SuggestedChange>,
    /// How the problem comes about, when the review traced it.
    #[serde(default)]
    pub trace: Vec<TraceStep>,
}

/// Whether Claude addressed one finding (`FindingResult` in `src/lib/tauri/types.ts`).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FindingResult {
    pub finding_id: String,
    pub addressed: bool,
    pub note: String,
}

/// Progress of an application (`ApplicationEvent` in `src/lib/tauri/types.ts`).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum ApplicationEvent {
    Status { message: String },
    Session { session_id: String },
    Activity { text: String },
    /// Always the last event. `changes` is the checkout's diff against the
    /// pull request's head, when it could be read.
    Finished {
        status: StepOutcome,
        summary: String,
        results: Vec<FindingResult>,
        changes: Option<String>,
        cost_usd: Option<f64>,
    },
}

pub fn validate(request: &ApplyRequest) -> Result<(), String> {
    if !valid_repository(&request.repository) || !valid_branch_name(&request.base_ref) {
        return Err("This pull request's repository or base branch name is not supported.".into());
    }
    if !valid_identifier(&request.application_id) {
        return Err("The application id is invalid.".into());
    }
    if !valid_commit(&request.head_sha) {
        return Err("The run's checkout commit is unknown. Run the workflow again.".into());
    }
    if request.findings.is_empty() {
        return Err("Queue at least one accepted finding for the next update.".into());
    }
    if request.findings.len() > MAX_FINDINGS {
        return Err(format!("At most {MAX_FINDINGS} findings can be applied at once."));
    }
    if request.findings.iter().any(|finding| finding.id.is_empty() || finding.id.len() > MAX_FINDING_ID_LENGTH) {
        return Err("A finding id is invalid.".into());
    }
    let size = serde_json::to_string(&request.findings).map(|text| text.len()).unwrap_or(usize::MAX);
    if size > MAX_FINDINGS_BYTES {
        return Err("These findings are too long to apply at once. Defer some of them and apply the rest first.".into());
    }
    Ok(())
}

/// Runs the application and returns its `Finished` event; progress goes to `send`.
pub async fn apply(
    request: &ApplyRequest,
    data_dir: &Path,
    mut cancel: watch::Receiver<bool>,
    send: &(dyn Fn(ApplicationEvent) + Sync),
) -> ApplicationEvent {
    let (tools, worktree) = match checkout_of(request, data_dir).await {
        Ok(found) => found,
        Err(message) => return finished(StepOutcome::Failed, message, Vec::new(), None, None),
    };

    let count = request.findings.len();
    send(ApplicationEvent::Status {
        message: format!("Applying {count} finding{}…", if count == 1 { "" } else { "s" }),
    });
    let report = |progress: StepProgress| {
        send(match progress {
            StepProgress::Session(session_id) => ApplicationEvent::Session { session_id },
            StepProgress::Activity(text) => ApplicationEvent::Activity { text },
        })
    };
    let context = StepContext {
        run_id: &request.application_id,
        repository: &request.repository,
        pull_number: request.pull_number,
        base_ref: &request.base_ref,
        review_since: None,
    };
    let arguments = claude::application_arguments(&prompt(&request.findings), &context, results_schema());
    let outcome = match claude::run_turn(&tools, &worktree, arguments, &mut cancel, &report).await {
        Ok(turn) => interpret(turn, &request.findings),
        Err(message) => Outcome { status: StepOutcome::Failed, summary: message, results: Vec::new(), cost_usd: None },
    };

    // Even a failed or cancelled session may have edited files.
    send(ApplicationEvent::Status { message: "Reading the changes…".into() });
    let (changes, summary) = match checkout::local_changes(&tools, &worktree).await {
        Ok(diff) => (Some(diff), outcome.summary),
        Err(message) => (None, format!("{} The checkout's changes couldn't be read: {message}", outcome.summary)),
    };
    finished(outcome.status, summary, outcome.results, changes, outcome.cost_usd)
}

fn finished(
    status: StepOutcome,
    summary: String,
    results: Vec<FindingResult>,
    changes: Option<String>,
    cost_usd: Option<f64>,
) -> ApplicationEvent {
    ApplicationEvent::Finished { status, summary, results, changes, cost_usd }
}

/// The run's worktree, as long as it still has the commit the findings refer to.
async fn checkout_of(request: &ApplyRequest, data_dir: &Path) -> Result<(Tools, PathBuf), String> {
    let tools = environment::tools().await?;
    let worktree = checkout::layout(data_dir, &request.repository, request.pull_number).worktree;
    if !worktree.is_dir() {
        return Err("This pull request's checkout is gone. Run the workflow again, then apply its findings.".into());
    }
    let head = checkout::head_sha(&tools, &worktree).await?;
    if head != request.head_sha {
        return Err(format!(
            "The checkout is at {head}, not at {}, the commit these findings were reported on. \
             Run the workflow again, then apply its findings.",
            request.head_sha
        ));
    }
    Ok((tools, worktree))
}

pub fn prompt(findings: &[FindingToApply]) -> String {
    let listed = serde_json::to_string_pretty(findings).unwrap_or_default();
    format!(
        "Address these review findings, which the user accepted. Each has an id, the file and line it refers to \
         (line 0 means the whole file), what is wrong, and sometimes a suggested change and a trace of the steps \
         that lead to the problem.\n\n\
         ```json\n{listed}\n```\n\n\
         When you're done, report on every finding id through the structured output: whether you addressed it, \
         and one sentence on what you changed or why you didn't."
    )
}

pub fn results_schema() -> String {
    json!({
        "type": "object",
        "additionalProperties": false,
        "required": ["results"],
        "properties": {
            "results": {
                "type": "array",
                "items": {
                    "type": "object",
                    "additionalProperties": false,
                    "required": ["findingId", "addressed", "note"],
                    "properties": {
                        "findingId": { "type": "string", "description": "The finding's id, exactly as listed" },
                        "addressed": { "type": "boolean", "description": "Whether the files now address it" },
                        "note": { "type": "string", "description": "One sentence: what changed, or why it wasn't addressed" }
                    }
                }
            }
        }
    })
    .to_string()
}

#[derive(Debug, PartialEq)]
pub struct Outcome {
    pub status: StepOutcome,
    pub summary: String,
    pub results: Vec<FindingResult>,
    pub cost_usd: Option<f64>,
}

/// Decides how the session ended from its final `result` event.
pub fn interpret(turn: Turn, findings: &[FindingToApply]) -> Outcome {
    let cost_usd = turn.result.as_ref().and_then(|result| result.cost_usd);
    let failed = |summary: String| Outcome { status: StepOutcome::Failed, summary, results: Vec::new(), cost_usd };
    if turn.cancelled {
        return Outcome {
            status: StepOutcome::Cancelled,
            summary: "Cancelled. Any edits made before that stay in the checkout.".into(),
            results: Vec::new(),
            cost_usd,
        };
    }
    let Some(result) = turn.result else {
        let detail = claude::last_line(&turn.stderr).map(|line| format!(": {line}")).unwrap_or_default();
        return failed(format!("Claude Code exited without a result{detail}"));
    };
    if !result.succeeded {
        return failed(claude::failure_summary(&result));
    }
    let Some(output) = result.structured_output.as_ref() else {
        return failed("Claude Code finished without reporting on the findings.".into());
    };
    match results_from(output, findings) {
        Ok(results) => {
            let addressed = results.iter().filter(|result| result.addressed).count();
            Outcome {
                status: StepOutcome::Succeeded,
                summary: format!("Addressed {addressed} of {} finding{}.", results.len(), if results.len() == 1 { "" } else { "s" }),
                results,
                cost_usd,
            }
        }
        Err(message) => failed(message),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReportedResult {
    finding_id: String,
    addressed: bool,
    note: String,
}

#[derive(Deserialize)]
struct Report {
    results: Vec<ReportedResult>,
}

/// One result per requested finding, in request order. Ids Claude made up are
/// dropped, and a finding it skipped counts as not addressed.
pub fn results_from(output: &Value, findings: &[FindingToApply]) -> Result<Vec<FindingResult>, String> {
    let report: Report = serde_json::from_value(output.clone())
        .map_err(|_| "Claude Code's report on the findings didn't match the expected format.".to_string())?;
    Ok(findings
        .iter()
        .map(|finding| match report.results.iter().find(|reported| reported.finding_id == finding.id) {
            Some(reported) => FindingResult {
                finding_id: finding.id.clone(),
                addressed: reported.addressed,
                note: reported.note.trim().to_string(),
            },
            None => FindingResult {
                finding_id: finding.id.clone(),
                addressed: false,
                note: "Claude Code didn't report on this finding.".into(),
            },
        })
        .collect())
}

#[cfg(test)]
mod tests;
