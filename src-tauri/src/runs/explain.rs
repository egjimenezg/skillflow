//! Draws the diagram that explains a finding, for one whose review gave none,
//! such as findings saved before reviews reported diagrams.
//!
//! A short session of the agent the user chose (`checkers`), with the model
//! and effort they picked: the finding and the code around its lines, read
//! from the reviewed commit like excerpts are, travel in the prompt, and the
//! diagram comes back through a JSON schema. Claude Code gets no tools at
//! all; Codex runs in its read-only sandbox, with approvals refused. Either
//! way it works in an empty folder of its own, since everything it needs is
//! in the prompt.

use std::ffi::OsString;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::watch;

use super::bug_diagram::{self, BugDiagram};
use super::checkers::{self, Agent, Checker};
use super::claude::{self, Turn};
use super::codex::{self, CodexSession};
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
    /// Which agent, model and effort draw it.
    pub checker: Checker,
}

/// A drawn diagram and what drawing it took (`ExplainedFinding` in
/// `src/lib/tauri/types.ts`).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Explained {
    pub diagram: BugDiagram,
    /// What Claude Code reports it cost; Codex reports none.
    pub cost_usd: Option<f64>,
    /// The tokens Codex reports it used.
    pub tokens: Option<u64>,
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
    checkers::validate(&request.checker)?;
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

pub async fn explain(request: &ExplainRequest, data_dir: &Path, mut cancel: watch::Receiver<bool>) -> Result<Explained, String> {
    let tools = environment::tools().await?;
    let codex = match request.checker.agent {
        Agent::Codex => Some(environment::find("codex").await.ok_or("Codex isn't installed: there's no codex on your login shell's PATH.")?),
        Agent::Claude => None,
    };
    let excerpts = excerpts::read(
        &tools,
        data_dir,
        &ExcerptRequest { repository: request.repository.clone(), commit: request.commit.clone(), locations: locations(&request.finding) },
    )
    .await?;
    let asked = prompt(&request.finding, &excerpts);
    let folder = folder_path(data_dir, &request.explanation_id);
    std::fs::create_dir_all(&folder).map_err(|error| format!("Could not prepare a folder for drawing the diagram: {error}"))?;
    let explained = match codex {
        Some(codex) => ask_codex(&codex, request, &asked, &folder, &mut cancel).await,
        None => {
            let arguments = claude::explanation_arguments(&asked, answer_schema(), &request.checker);
            match claude::run_turn(&tools, &folder, arguments, &mut cancel, &|_| {}).await {
                Ok(turn) => interpret(turn),
                Err(message) => Err(message),
            }
        }
    };
    let _ = std::fs::remove_dir_all(&folder);
    explained
}

/// Where one drawing works, under the app's data folder.
fn folder_path(data_dir: &Path, explanation_id: &str) -> PathBuf {
    // `explanation_id` is validated as letters, digits and dashes.
    data_dir.join("explanations").join(explanation_id)
}

/// Codex has no separate system prompt, so the setting goes before the task.
/// Its schema and answer are files in the drawing's folder.
async fn ask_codex(codex: &Path, request: &ExplainRequest, asked: &str, folder: &Path, cancel: &mut watch::Receiver<bool>) -> Result<Explained, String> {
    let (schema, answer) = (folder.join("schema.json"), folder.join("answer.json"));
    std::fs::write(&schema, answer_schema()).map_err(|error| format!("Could not write the diagram's schema: {error}"))?;
    let task = format!("{}\n\n{asked}", claude::EXPLANATION_SETTING);
    let arguments = codex::exec_arguments(&task, folder, &request.checker.model, &request.checker.effort, &schema, &answer);
    let search_path: &OsString = environment::search_path().await;
    let session = codex::run_exec(codex, search_path, folder, arguments, cancel, &|_| {}).await?;
    interpret_codex(session, std::fs::read_to_string(&answer).ok())
}

/// How a Codex session ended, from its answer file and what it reported.
pub fn interpret_codex(session: CodexSession, answer: Option<String>) -> Result<Explained, String> {
    if session.cancelled {
        return Err("Drawing the diagram was cancelled.".into());
    }
    let Some(answer) = answer.filter(|text| !text.trim().is_empty()) else {
        let reason = session
            .failure
            .or_else(|| claude::last_line(&session.stderr).map(str::to_string))
            .unwrap_or_else(|| "Codex gave no reason.".into());
        return Err(format!("Codex stopped without a diagram: {reason}"));
    };
    let output: Value = serde_json::from_str(answer.trim()).map_err(|_| "Codex's diagram didn't match the expected format.".to_string())?;
    Ok(Explained { diagram: diagram_from(&output, "Codex")?, cost_usd: None, tokens: session.tokens })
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
pub fn interpret(turn: Turn) -> Result<Explained, String> {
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
    Ok(Explained { diagram: diagram_from(output, "Claude Code")?, cost_usd: result.cost_usd, tokens: None })
}

/// The answer's diagram, once it holds together.
fn diagram_from(output: &Value, agent: &str) -> Result<BugDiagram, String> {
    let answer: Answer = serde_json::from_value(output.clone()).map_err(|_| format!("{agent}'s diagram didn't match the expected format."))?;
    bug_diagram::usable(Some(answer.diagram)).ok_or_else(|| format!("{agent}'s diagram didn't hold together: its boxes weren't joined. Try again."))
}

#[cfg(test)]
mod tests;
