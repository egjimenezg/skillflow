//! Draws the diagram that explains a finding, for one whose review gave none,
//! such as findings saved before reviews reported diagrams.
//!
//! A short `claude -p` session with no tools at all: the finding and the code
//! around its lines, read from the reviewed commit like excerpts are, travel
//! in the prompt, and the diagram comes back through `--json-schema`. With
//! nothing to read or run, it works in an empty folder of its own.

use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::watch;

use super::bug_diagram::{self, BugDiagram};
use super::claude::{self, Turn};
use super::excerpts::{self, Excerpt, ExcerptRequest, Location};
use super::findings::TraceStep;
use super::{valid_commit, valid_identifier};
use crate::environment;
use crate::valid_repository;

/// The finding travels in the prompt, which is a command-line argument.
const MAX_FINDING_BYTES: usize = 50_000;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExplainRequest {
    /// Identifies the session, so `cancel_workflow_run` can stop it.
    pub explanation_id: String,
    pub repository: String,
    /// The commit the review saw, which the finding's lines refer to.
    pub commit: String,
    pub finding: FindingToExplain,
}

/// What the session is told about the finding.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FindingToExplain {
    pub title: String,
    pub explanation: String,
    pub file: String,
    pub line: u32,
    #[serde(default)]
    pub trace: Vec<TraceStep>,
}

pub fn validate(request: &ExplainRequest) -> Result<(), String> {
    if !valid_repository(&request.repository) || !valid_commit(&request.commit) {
        return Err("This pull request's repository or reviewed commit is invalid. Run the workflow again.".into());
    }
    if !valid_identifier(&request.explanation_id) {
        return Err("The diagram's id is invalid.".into());
    }
    if request.finding.title.trim().is_empty() {
        return Err("This finding has no title to explain.".into());
    }
    let size = serde_json::to_string(&request.finding).map(|text| text.len()).unwrap_or(usize::MAX);
    if size > MAX_FINDING_BYTES {
        return Err("This finding is too long to draw.".into());
    }
    Ok(())
}

/// The finding's lines: its trace's, or else its own.
fn locations(finding: &FindingToExplain) -> Vec<Location> {
    if finding.trace.is_empty() {
        return (finding.line > 0).then(|| Location { file: finding.file.clone(), line: finding.line }).into_iter().collect();
    }
    finding.trace.iter().map(|step| Location { file: step.file.clone(), line: step.line }).collect()
}

pub async fn explain(request: &ExplainRequest, data_dir: &Path, mut cancel: watch::Receiver<bool>) -> Result<BugDiagram, String> {
    let tools = environment::tools().await?;
    let excerpts = excerpts::read(
        &tools,
        data_dir,
        &ExcerptRequest { repository: request.repository.clone(), commit: request.commit.clone(), locations: locations(&request.finding) },
    )
    .await?;
    let folder = data_dir.join("explanations");
    std::fs::create_dir_all(&folder).map_err(|error| format!("Could not prepare a folder for drawing the diagram: {error}"))?;
    let arguments = claude::explanation_arguments(&prompt(&request.finding, &excerpts), answer_schema());
    interpret(claude::run_turn(&tools, &folder, arguments, &mut cancel, &|_| {}).await?)
}

pub fn prompt(finding: &FindingToExplain, excerpts: &[Excerpt]) -> String {
    let described = serde_json::to_string_pretty(finding).unwrap_or_default();
    let code: Vec<String> = excerpts.iter().filter(|excerpt| excerpt.found && !excerpt.lines.is_empty()).map(code_block).collect();
    let code = if code.is_empty() { "(The code couldn't be read.)".to_string() } else { code.join("\n\n") };
    format!(
        "A code review reported the finding below. Draw the diagram that explains how this bug happens, for someone \
         who hasn't read the code: interpret what the lines do and why it goes wrong, in plain words, rather than \
         quoting them. Report it through the structured output.\n\n\
         ```json\n{described}\n```\n\n\
         The code around the finding's lines, as the review saw it (the line each step points at is marked →):\n\n{code}"
    )
}

/// An excerpt as numbered lines, the one it points at marked.
fn code_block(excerpt: &Excerpt) -> String {
    let lines: Vec<String> = excerpt
        .lines
        .iter()
        .enumerate()
        .map(|(index, text)| {
            let number = excerpt.start_line + index as u32;
            let marker = if number == excerpt.line { "→" } else { " " };
            format!("{marker}{number:>5}| {text}")
        })
        .collect();
    format!("{} (line {}):\n```\n{}\n```", excerpt.file, excerpt.line, lines.join("\n"))
}

pub fn answer_schema() -> String {
    json!({
        "type": "object",
        "additionalProperties": false,
        "required": ["diagram"],
        "properties": { "diagram": bug_diagram::object_schema() }
    })
    .to_string()
}

#[derive(Deserialize)]
struct Answer {
    diagram: BugDiagram,
}

/// The diagram from the session's final `result` event.
pub fn interpret(turn: Turn) -> Result<BugDiagram, String> {
    if turn.cancelled {
        return Err("Drawing the diagram was cancelled.".into());
    }
    let Some(result) = turn.result else {
        let detail = claude::last_line(&turn.stderr).map(|line| format!(": {line}")).unwrap_or_default();
        return Err(format!("Claude Code exited without a diagram{detail}"));
    };
    if result.subtype == "error_max_budget_usd" {
        return Err(format!("Stopped at the diagram's ${} budget.", claude::EXPLANATION_BUDGET_USD));
    }
    if !result.succeeded {
        return Err(claude::failure_summary(&result));
    }
    let output: &Value = result.structured_output.as_ref().ok_or("Claude Code finished without a diagram.")?;
    let answer: Answer = serde_json::from_value(output.clone()).map_err(|_| "Claude Code's diagram didn't match the expected format.".to_string())?;
    bug_diagram::usable(Some(answer.diagram))
        .ok_or_else(|| "Claude Code's diagram didn't hold together: its boxes weren't joined. Try again.".to_string())
}

#[cfg(test)]
mod tests;
