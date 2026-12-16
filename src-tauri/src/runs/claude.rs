//! Runs one workflow step as its own `claude -p` process.
//!
//! Every step gets a fresh Claude Code session in the pull request's worktree,
//! with permissions that match what the step is for: review steps can only
//! read, transform steps can also edit. Progress arrives as `stream-json`
//! lines; review findings arrive validated against `--json-schema`.

use std::path::Path;
use std::process::Stdio;
use std::time::Duration;

use serde_json::Value;
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, BufReader};
use tokio::process::{Child, Command};
use tokio::sync::watch;
use tokio::time::{sleep_until, Instant};

use crate::environment::Tools;
use super::checkers::Checker;
use super::findings::{from_structured_output, report_schema, Finding, Verdict};
use super::questions::{self, StepQuestion};
use super::{RunStepRequest, SkillKind, StepOutcome};

/// Each step's spending cap, enforced by Claude Code itself.
pub const STEP_BUDGET_USD: &str = "5";
/// A double-check reads around one finding, so it gets a smaller cap than a step.
pub const DOUBLE_CHECK_BUDGET_USD: &str = "2";
/// Drawing one finding's diagram reads only its prompt.
pub const EXPLANATION_BUDGET_USD: &str = "1";
/// How long a step gets to end its turn after an interrupt before it is killed.
const INTERRUPT_GRACE: Duration = Duration::from_secs(10);
const ACTIVITY_LENGTH: usize = 140;
const SUMMARY_LENGTH: usize = 600;
const STDERR_TAIL_LENGTH: usize = 2000;

/// Only the user's own settings, skills and MCP servers load. The worktree may
/// hold someone else's pull request, and a non-interactive run would otherwise
/// run its `.claude/settings.json` hooks and `.mcp.json` servers without asking.
const ISOLATION_ARGUMENTS: [&str; 3] = ["--setting-sources", "user", "--strict-mcp-config"];

const READ_ONLY_TOOLS: &str = "Read,Grep,Glob,Bash(git diff *),Bash(git log *),Bash(git show *),Bash(git status *)";
const EDITING_TOOLS: &str = "Read,Grep,Glob,Edit,Write,Bash(git diff *),Bash(git log *),Bash(git show *),Bash(git status *)";

pub struct StepContext<'a> {
    pub run_id: &'a str,
    pub repository: &'a str,
    pub pull_number: u64,
    pub base_ref: &'a str,
    /// For a second review, the commit the previous review ran at: review
    /// steps look only at what changed since.
    pub review_since: Option<&'a str>,
}

#[derive(Debug, PartialEq)]
pub struct StepResult {
    pub outcome: StepOutcome,
    pub summary: String,
    pub findings: Vec<Finding>,
    /// A review step's call on the pull request, once it reported.
    pub verdict: Option<Verdict>,
    pub cost_usd: Option<f64>,
}

impl StepResult {
    pub fn failed(summary: impl Into<String>, cost_usd: Option<f64>) -> Self {
        StepResult { outcome: StepOutcome::Failed, summary: summary.into(), findings: Vec::new(), verdict: None, cost_usd }
    }

    pub fn cancelled(cost_usd: Option<f64>) -> Self {
        StepResult {
            outcome: StepOutcome::Cancelled,
            summary: "Cancelled.".into(),
            findings: Vec::new(),
            verdict: None,
            cost_usd,
        }
    }

    /// Also charged with what the step's earlier turns cost, before it asked the user.
    pub fn with_earlier_cost(self, earlier: Option<f64>) -> Self {
        StepResult { cost_usd: sum_costs(earlier, self.cost_usd), ..self }
    }
}

pub fn sum_costs(earlier: Option<f64>, later: Option<f64>) -> Option<f64> {
    match (earlier, later) {
        (Some(earlier), Some(later)) => Some(earlier + later),
        (earlier, later) => earlier.or(later),
    }
}

/// What a step reports while it runs.
#[derive(Debug)]
pub enum StepProgress {
    Session(String),
    Activity(String),
}

#[derive(Debug, PartialEq)]
pub enum StreamUpdate {
    Session(String),
    /// Something the step said.
    Activity(String),
    /// A tool the step used, described for the activity list.
    ToolCall(String),
    /// The skill called `AskUserQuestion`, which a step can't show.
    Question(Vec<StepQuestion>),
    Finished(ResultMessage),
}

/// How a step's next turn starts: with its skill, or, after it asked, with
/// the user's answer in the same session.
pub enum StepTurn {
    Begin { command: String },
    Answer { session_id: String, answer: String },
}

pub enum StepEnd {
    Finished(StepResult),
    /// The step asked the user something and ended its turn; answering
    /// resumes `session_id`.
    NeedsInput(InputRequest),
}

#[derive(Debug, PartialEq)]
pub struct InputRequest {
    pub session_id: String,
    pub questions: Vec<StepQuestion>,
    /// What the step said when it asked, which may explain the questions.
    pub message: String,
    pub cost_usd: Option<f64>,
}

/// The `result` event that ends a `claude -p` turn.
#[derive(Debug, PartialEq, Clone)]
pub struct ResultMessage {
    pub succeeded: bool,
    pub subtype: String,
    pub text: String,
    pub cost_usd: Option<f64>,
    pub structured_output: Option<Value>,
}

/// The slash commands Claude Code offers in `directory`, skills included.
///
/// `/clear` in a fresh session needs no model turn, so this costs nothing; its
/// `init` event lists the commands. Skill command names can't be derived from
/// their folders (synced skills gain a plugin prefix), so they are looked up.
pub async fn available_commands(tools: &Tools, directory: &Path) -> Result<Vec<String>, String> {
    let output = base_command(tools, directory)
        .args(["-p", "/clear", "--output-format", "stream-json", "--verbose", "--no-session-persistence"])
        .args(ISOLATION_ARGUMENTS)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .await
        .map_err(|error| format!("Could not start Claude Code: {error}"))?;
    String::from_utf8_lossy(&output.stdout)
        .lines()
        .find_map(slash_commands_in_init)
        .ok_or_else(|| {
            format!(
                "Claude Code did not start: {}",
                last_line(&String::from_utf8_lossy(&output.stderr)).unwrap_or("no details")
            )
        })
}

fn slash_commands_in_init(line: &str) -> Option<Vec<String>> {
    let event: Value = serde_json::from_str(line).ok()?;
    if event.get("type")?.as_str()? != "system" || event.get("subtype")?.as_str()? != "init" {
        return None;
    }
    let commands = event.get("slash_commands")?.as_array()?;
    Some(commands.iter().filter_map(Value::as_str).map(str::to_string).collect())
}

/// Finds the command for a skill: its own name, or a single plugin-prefixed
/// `plugin:name`. Two plugins offering the same name is ambiguous.
pub fn resolve_command<'a>(commands: &'a [String], skill_name: &str) -> Option<&'a str> {
    if let Some(exact) = commands.iter().find(|command| command.as_str() == skill_name) {
        return Some(exact);
    }
    let suffix = format!(":{skill_name}");
    let mut prefixed = commands.iter().filter(|command| command.ends_with(&suffix));
    match (prefixed.next(), prefixed.next()) {
        (Some(only), None) => Some(only),
        _ => None,
    }
}

/// The step's skill as a slash command, followed by the input the user gave
/// it, if any, which the skill reads as its arguments.
pub fn step_arguments(command: &str, input: Option<&str>, kind: SkillKind, context: &StepContext) -> Vec<String> {
    let prompt = match input.map(str::trim).filter(|input| !input.is_empty()) {
        Some(input) => format!("/{command} {input}"),
        None => format!("/{command}"),
    };
    turn_arguments(&prompt, kind, context)
}

/// The user's answer, as the next turn of the step's session.
pub fn answer_arguments(session_id: &str, answer: &str, kind: SkillKind, context: &StepContext) -> Vec<String> {
    let mut arguments = turn_arguments(answer, kind, context);
    arguments.extend(["--resume".into(), session_id.into()]);
    arguments
}

/// A follow-up turn in a review step's session that asks for its findings
/// through the structured output.
pub fn report_arguments(session_id: &str, context: &StepContext) -> Vec<String> {
    let mut arguments = turn_arguments(REPORT_PROMPT, SkillKind::Review, context);
    arguments.extend(["--resume".into(), session_id.into()]);
    arguments
}

const REPORT_PROMPT: &str = "Report every finding from your review above through the structured output tool, exactly \
     as you found them, with file paths relative to the repository root. Leave none out, whatever you called it \
     (required, blocking, suggestion, nit): give each the severity that matches, and the word you used for it as its \
     label. For a finding about how the code behaves, include the steps that lead to it as its trace, and a small \
     diagram that explains how the bug happens to someone who hasn't read the code. If your review \
     gave an overall verdict, such as approve or request changes, report it as the verdict; otherwise leave the \
     verdict null. In titles, explanations and notes, wrap code in backticks: names of functions, classes, variables \
     and files, and expressions. Report an empty list if there were no findings.";

fn turn_arguments(prompt: &str, kind: SkillKind, context: &StepContext) -> Vec<String> {
    let mut arguments = session_arguments(prompt, step_instructions(kind, context), STEP_BUDGET_USD);
    match kind {
        SkillKind::Review => {
            arguments.extend(read_only_arguments());
            arguments.extend(["--json-schema".into(), report_schema()]);
        }
        SkillKind::Transform => arguments.extend(editing_arguments()),
    }
    arguments
}

/// A session that edits files to address accepted findings, then reports on
/// each one through `results_schema`.
pub fn application_arguments(prompt: &str, context: &StepContext, results_schema: String) -> Vec<String> {
    let mut arguments = session_arguments(prompt, application_instructions(context), STEP_BUDGET_USD);
    arguments.extend(editing_arguments());
    arguments.extend(["--json-schema".into(), results_schema]);
    arguments
}

/// A fresh, read-only session that checks one finding and reports through
/// `verdict_schema`. It never resumes the review that reported the finding.
pub fn double_check_arguments(prompt: &str, context: &StepContext, verdict_schema: String, checker: &Checker) -> Vec<String> {
    let mut arguments = session_arguments(prompt, double_check_instructions(context), DOUBLE_CHECK_BUDGET_USD);
    arguments.extend(read_only_arguments());
    arguments.extend(["--json-schema".into(), verdict_schema]);
    arguments.extend(["--model".into(), checker.model.clone(), "--effort".into(), checker.effort.clone()]);
    arguments
}

/// What every unattended turn runs with, whatever it is allowed to do.
fn session_arguments(prompt: &str, instructions: String, budget_usd: &str) -> Vec<String> {
    let mut arguments: Vec<String> = vec![
        "-p".into(),
        prompt.into(),
        "--output-format".into(),
        "stream-json".into(),
        "--verbose".into(),
        "--append-system-prompt".into(),
        instructions,
        "--max-budget-usd".into(),
        budget_usd.into(),
        // Nobody can approve anything mid-run; deny instead of waiting.
        "--permission-prompts".into(),
        "none".into(),
    ];
    arguments.extend(ISOLATION_ARGUMENTS.map(String::from));
    arguments
}

fn read_only_arguments() -> [String; 4] {
    ["--permission-mode".into(), "dontAsk".into(), "--allowedTools".into(), READ_ONLY_TOOLS.into()]
}

fn editing_arguments() -> [String; 4] {
    ["--permission-mode".into(), "acceptEdits".into(), "--allowedTools".into(), EDITING_TOOLS.into()]
}

fn step_instructions(kind: SkillKind, context: &StepContext) -> String {
    let setting = format!(
        "Skillflow is running this skill unattended on GitHub pull request {}#{}. \
         The working directory is a checkout of the pull request's head commit, and the pull request's changes are \
         `git diff origin/{}...HEAD`. Nobody can approve actions during this run. \
         If you can't go on without an answer from the user, don't look for a tool to ask with: stop, and end your reply \
         with a {} block holding JSON like {{\"questions\": [{{\"question\": \"…\", \"header\": \"a short label\", \
         \"options\": [{{\"label\": \"…\", \"description\": \"…\"}}], \"multiSelect\": false}}]}} \
         (options are optional; the user can always write their own answer). \
         Skillflow pauses the run, shows the user your questions, and sends their answers as your next message. \
         Ask only what you can't find out or reasonably decide yourself.",
        context.repository, context.pull_number, context.base_ref, questions::QUESTIONS_FENCE
    );
    let scope = match (kind, context.review_since) {
        (SkillKind::Review, Some(since)) => format!(
            " This is a second review: the pull request was reviewed at commit {since}, so review only what changed since, \
             `git diff {since}..HEAD`, and report findings only in those changes. Read the rest of the code for context."
        ),
        _ => String::new(),
    };
    let task = match kind {
        SkillKind::Review => {
            "Report every finding through the structured output, with file paths relative to the repository root, \
             and keep the skill's own word for how serious each one is as its label. \
             Include a suggestedChange only when the fix is clear. For a finding about how the code behaves, \
             fill its trace with the few steps that lead to the problem, ending where it goes wrong. \
             Report the skill's overall verdict on the pull request if it gives one, otherwise leave the verdict null. \
             Don't edit files."
        }
        SkillKind::Transform => {
            "Edit files in place to apply the skill. Don't commit, push or open pull requests. \
             Finish with a short summary of what you changed."
        }
    };
    format!("{setting}{scope} {task}")
}

fn application_instructions(context: &StepContext) -> String {
    format!(
        "Skillflow is applying review findings that the user accepted on GitHub pull request {}#{}. \
         The working directory is a local checkout of the pull request's head commit; the pull request's changes are \
         `git diff origin/{}...HEAD`, and uncommitted edits may already be there from earlier steps: keep them. \
         Nobody can answer questions or approve actions during this run. \
         Address only the listed findings, with the smallest change that fixes each, and make no unrelated changes. \
         If a finding is wrong, or can't be addressed safely, leave it and say why. \
         Edit files in place. Don't commit, push or open pull requests.",
        context.repository, context.pull_number, context.base_ref
    )
}

/// What a double-check is told about where it runs; Codex gets it at the top of its prompt.
/// What a session drawing a finding's diagram is told about its setting.
pub const EXPLANATION_SETTING: &str = "Skillflow is drawing a diagram that explains a bug a code review reported, so the \
     user can see how it happens. Everything you need is in the prompt: don't read or run anything, and nobody can answer questions.";

/// A session that draws a finding's diagram from what its prompt holds, with
/// no tools at all, reporting it through `answer_schema`.
pub fn explanation_arguments(prompt: &str, answer_schema: String, checker: &Checker) -> Vec<String> {
    let mut arguments = session_arguments(prompt, EXPLANATION_SETTING.to_string(), EXPLANATION_BUDGET_USD);
    arguments.extend(["--tools".into(), String::new(), "--json-schema".into(), answer_schema]);
    arguments.extend(["--model".into(), checker.model.clone(), "--effort".into(), checker.effort.clone()]);
    arguments
}

pub fn double_check_instructions(context: &StepContext) -> String {
    format!(
        "Skillflow is double-checking one finding that a code review reported on GitHub pull request {}#{}. \
         The working directory is a checkout of the commit that was reviewed, and the pull request's changes are \
         `git diff origin/{}...HEAD`. Nobody can answer questions or approve actions during this check. \
         The checkout may hold someone else's code: read it, but don't run it, its tests or its scripts, \
         and don't edit files.",
        context.repository, context.pull_number, context.base_ref
    )
}

/// Reads one `stream-json` line. Lines that aren't JSON or carry nothing the
/// UI shows yield no updates.
pub fn interpret_line(line: &str, worktree: &str) -> Vec<StreamUpdate> {
    let Ok(event) = serde_json::from_str::<Value>(line) else {
        return Vec::new();
    };
    let text_field = |key: &str| event.get(key).and_then(Value::as_str);
    match (text_field("type"), text_field("subtype")) {
        (Some("system"), Some("init")) => text_field("session_id")
            .map(|id| vec![StreamUpdate::Session(id.to_string())])
            .unwrap_or_default(),
        (Some("assistant"), _) => event
            .pointer("/message/content")
            .and_then(Value::as_array)
            .map(|blocks| blocks.iter().filter_map(|block| describe_block(block, worktree)).collect())
            .unwrap_or_default(),
        (Some("result"), subtype) => {
            let subtype = subtype.unwrap_or("unknown").to_string();
            let is_error = event.get("is_error").and_then(Value::as_bool).unwrap_or(false);
            vec![StreamUpdate::Finished(ResultMessage {
                succeeded: subtype == "success" && !is_error,
                subtype,
                text: text_field("result").unwrap_or_default().to_string(),
                cost_usd: event.get("total_cost_usd").and_then(Value::as_f64),
                structured_output: event.get("structured_output").filter(|value| !value.is_null()).cloned(),
            })]
        }
        _ => Vec::new(),
    }
}

fn describe_block(block: &Value, worktree: &str) -> Option<StreamUpdate> {
    match block.get("type")?.as_str()? {
        "tool_use" => {
            let name = block.get("name")?.as_str()?;
            let input = block.get("input").unwrap_or(&Value::Null);
            if name == "AskUserQuestion" {
                let asked = questions::from_tool_input(input);
                if !asked.is_empty() {
                    return Some(StreamUpdate::Question(asked));
                }
            }
            Some(StreamUpdate::ToolCall(describe_tool_use(name, input, worktree)))
        }
        "text" => {
            let first_line = block.get("text")?.as_str()?.lines().find(|line| !line.trim().is_empty())?;
            Some(StreamUpdate::Activity(truncate(first_line.trim(), ACTIVITY_LENGTH)))
        }
        _ => None,
    }
}

/// A short, readable line for a tool call, with worktree paths made relative.
pub fn describe_tool_use(name: &str, input: &Value, worktree: &str) -> String {
    let field = |key: &str| {
        input.get(key).and_then(Value::as_str).map(|value| {
            let relative = value.strip_prefix(worktree).unwrap_or(value);
            relative.trim_start_matches('/').to_string()
        })
    };
    let (verb, detail) = match name {
        "Read" => ("Read", field("file_path")),
        "Edit" | "MultiEdit" => ("Edit", field("file_path")),
        "Write" => ("Write", field("file_path")),
        "Grep" => ("Search for", field("pattern")),
        "Glob" => ("Find files", field("pattern")),
        "Bash" => ("Run", field("command")),
        "Skill" => ("Use skill", field("skill")),
        "StructuredOutput" => ("Report findings", None),
        other => (other, None),
    };
    let line = match detail {
        Some(detail) if !detail.is_empty() => format!("{verb} {detail}"),
        _ => verb.to_string(),
    };
    truncate(&line, ACTIVITY_LENGTH)
}

/// Decides how a step ended from its final `result` event.
pub fn finish_step(
    step: &RunStepRequest,
    context: &StepContext,
    result: Option<ResultMessage>,
    cancelled: bool,
    stderr: &str,
) -> StepResult {
    let cost_usd = result.as_ref().and_then(|result| result.cost_usd);
    if cancelled {
        return StepResult::cancelled(cost_usd);
    }
    let Some(result) = result else {
        let detail = last_line(stderr).map(|line| format!(": {line}")).unwrap_or_default();
        return StepResult::failed(format!("Claude Code exited without a result{detail}"), None);
    };
    if !result.succeeded {
        return StepResult::failed(failure_summary(&result), cost_usd);
    }
    match step.kind {
        SkillKind::Transform => StepResult {
            outcome: StepOutcome::Succeeded,
            summary: truncate(result.text.trim(), SUMMARY_LENGTH),
            findings: Vec::new(),
            verdict: None,
            cost_usd,
        },
        SkillKind::Review => {
            let Some(output) = result.structured_output.as_ref() else {
                return StepResult::failed("The skill finished without reporting findings.", cost_usd);
            };
            match from_structured_output(output, context.run_id, &step.node_id, &step.skill_name) {
                Ok(report) => StepResult {
                    outcome: StepOutcome::Succeeded,
                    summary: format!(
                        "Reported {} finding{}.",
                        report.findings.len(),
                        if report.findings.len() == 1 { "" } else { "s" }
                    ),
                    findings: report.findings,
                    verdict: Some(report.verdict),
                    cost_usd,
                },
                Err(message) => StepResult::failed(message, cost_usd),
            }
        }
    }
}

pub fn failure_summary(result: &ResultMessage) -> String {
    match result.subtype.as_str() {
        "error_max_budget_usd" => format!("Stopped at the step's ${STEP_BUDGET_USD} budget."),
        "error_max_turns" => "Stopped after reaching the turn limit.".into(),
        subtype if result.text.trim().is_empty() => format!("Claude Code reported {subtype}."),
        _ => truncate(result.text.trim(), SUMMARY_LENGTH),
    }
}

/// Runs one turn of a step: its skill, or the user's answer to what it
/// asked. The step either finishes or asks again.
pub async fn run_step(
    tools: &Tools,
    worktree: &Path,
    turn: StepTurn,
    step: &RunStepRequest,
    context: &StepContext<'_>,
    cancel: &mut watch::Receiver<bool>,
    report: &(dyn Fn(StepProgress) + Sync),
) -> StepEnd {
    let skill_arguments = match &turn {
        StepTurn::Begin { command } => step_arguments(command, step.input.as_deref(), step.kind, context),
        StepTurn::Answer { session_id, answer } => answer_arguments(session_id, answer, step.kind, context),
    };
    let skill_turn = match run_turn(tools, worktree, skill_arguments, cancel, report).await {
        Ok(turn) => turn,
        Err(message) => return StepEnd::Finished(StepResult::failed(message, None)),
    };
    if let Some(request) = input_request(&skill_turn) {
        return StepEnd::NeedsInput(request);
    }

    // Review skills with their own report format (such as `/code-review`)
    // answer in prose and skip the structured output. Asking again in the
    // same session turns those findings into the schema without redoing the review.
    let reported_in_prose = step.kind == SkillKind::Review
        && !skill_turn.cancelled
        && skill_turn.result.as_ref().is_some_and(|result| result.succeeded && result.structured_output.is_none());
    let turn = match (&skill_turn.session_id, reported_in_prose) {
        (Some(session_id), true) => {
            report(StepProgress::Activity("Ask for the findings in Skillflow's format".into()));
            match run_turn(tools, worktree, report_arguments(session_id, context), cancel, report).await {
                Ok(report_turn) => Turn { result: add_costs(&skill_turn.result, report_turn.result), ..report_turn },
                Err(message) => return StepEnd::Finished(StepResult::failed(message, skill_turn.cost_usd())),
            }
        }
        _ => skill_turn,
    };
    StepEnd::Finished(finish_step(step, context, turn.result, turn.cancelled, &turn.stderr))
}

/// A turn that ended asking the user something, in a questions block or a
/// call to `AskUserQuestion`, unless it was cancelled or has no session to
/// resume.
pub fn input_request(turn: &Turn) -> Option<InputRequest> {
    if turn.cancelled {
        return None;
    }
    let reply = turn.result.as_ref().map(|result| result.text.as_str()).unwrap_or_default();
    let (message, questions) = questions::from_reply(reply)
        .or_else(|| (!turn.questions.is_empty()).then(|| (reply.trim().to_string(), turn.questions.clone())))?;
    Some(InputRequest {
        session_id: turn.session_id.clone()?,
        questions,
        message: truncate(&message, SUMMARY_LENGTH),
        cost_usd: turn.cost_usd(),
    })
}

/// One `claude -p` process: a single turn of a step's session.
pub struct Turn {
    pub result: Option<ResultMessage>,
    pub session_id: Option<String>,
    pub cancelled: bool,
    pub stderr: String,
    /// What the turn asked the user, if it asked after its last other tool call.
    pub questions: Vec<StepQuestion>,
}

impl Turn {
    fn cost_usd(&self) -> Option<f64> {
        self.result.as_ref().and_then(|result| result.cost_usd)
    }
}

/// The later turn's result, charged with what the earlier turn cost too.
fn add_costs(earlier: &Option<ResultMessage>, later: Option<ResultMessage>) -> Option<ResultMessage> {
    let earlier_cost = earlier.as_ref().and_then(|result| result.cost_usd);
    later.map(|result| ResultMessage { cost_usd: sum_costs(earlier_cost, result.cost_usd), ..result })
}

pub async fn run_turn(
    tools: &Tools,
    worktree: &Path,
    arguments: Vec<String>,
    cancel: &mut watch::Receiver<bool>,
    report: &(dyn Fn(StepProgress) + Sync),
) -> Result<Turn, String> {
    let mut child = base_command(tools, worktree)
        .args(arguments)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("Could not start Claude Code: {error}"))?;
    let stdout = child.stdout.take().expect("stdout is piped");
    let stderr_tail = tokio::spawn(read_tail(child.stderr.take().expect("stderr is piped")));

    // Claude Code reports resolved paths (`/private/var/...` for `/var/...`).
    let root = worktree.canonicalize().unwrap_or_else(|_| worktree.to_path_buf()).to_string_lossy().into_owned();
    let mut lines = BufReader::new(stdout).lines();
    let mut turn = Turn { result: None, session_id: None, cancelled: false, stderr: String::new(), questions: Vec::new() };
    let mut watching_cancel = true;
    let mut kill_at: Option<Instant> = None;

    if *cancel.borrow() {
        turn.cancelled = true;
        watching_cancel = false;
        let _ = child.start_kill();
    }

    loop {
        tokio::select! {
            line = lines.next_line() => match line {
                Ok(Some(line)) => {
                    for update in interpret_line(&line, &root) {
                        match update {
                            // `init` repeats whenever background work resumes the session.
                            StreamUpdate::Session(id) if turn.session_id.as_deref() != Some(id.as_str()) => {
                                turn.session_id = Some(id.clone());
                                report(StepProgress::Session(id));
                            }
                            StreamUpdate::Session(_) => {}
                            StreamUpdate::Activity(text) => report(StepProgress::Activity(text)),
                            // A step that went on working after asking decided
                            // for itself, so it doesn't wait for an answer.
                            StreamUpdate::ToolCall(text) => {
                                turn.questions.clear();
                                report(StepProgress::Activity(text));
                            }
                            StreamUpdate::Question(asked) => {
                                report(StepProgress::Activity(format!("Asked: {}", truncate(&asked[0].question, ACTIVITY_LENGTH))));
                                turn.questions = asked;
                            }
                            StreamUpdate::Finished(message) => turn.result = Some(message),
                        }
                    }
                }
                _ => break,
            },
            changed = cancel.changed(), if watching_cancel => match changed {
                Ok(()) if *cancel.borrow() => {
                    turn.cancelled = true;
                    watching_cancel = false;
                    interrupt(&mut child);
                    kill_at = Some(Instant::now() + INTERRUPT_GRACE);
                }
                Ok(()) => {}
                Err(_) => watching_cancel = false,
            },
            _ = sleep_until(kill_at.unwrap_or_else(Instant::now)), if kill_at.is_some() => {
                let _ = child.start_kill();
                kill_at = None;
            }
        }
    }

    let _ = child.wait().await;
    turn.stderr = stderr_tail.await.unwrap_or_default();
    Ok(turn)
}

fn base_command(tools: &Tools, directory: &Path) -> Command {
    let mut command = Command::new(&tools.claude);
    command
        .current_dir(directory)
        .env("PATH", &tools.path)
        // Set when Skillflow itself is started from a Claude Code session;
        // a nested `claude` would otherwise treat itself as a child of it.
        .env_remove("CLAUDECODE")
        .env_remove("CLAUDE_CODE_ENTRYPOINT")
        .stdin(Stdio::null())
        .kill_on_drop(true);
    for plugin in &tools.plugin_dirs {
        command.arg("--plugin-dir").arg(plugin);
    }
    command
}

/// SIGINT ends the current turn cleanly; SIGTERM would leave it unfinished.
#[cfg(unix)]
fn interrupt(child: &mut Child) {
    match child.id().and_then(|pid| i32::try_from(pid).ok()) {
        // SAFETY: `kill` only sends a signal to a process id we spawned.
        Some(pid) => unsafe {
            libc::kill(pid, libc::SIGINT);
        },
        None => {
            let _ = child.start_kill();
        }
    }
}

#[cfg(not(unix))]
fn interrupt(child: &mut Child) {
    let _ = child.start_kill();
}

async fn read_tail(mut stream: impl AsyncRead + Unpin) -> String {
    let mut buffer = Vec::new();
    let _ = stream.read_to_end(&mut buffer).await;
    let text = String::from_utf8_lossy(&buffer);
    let start = text.len().saturating_sub(STDERR_TAIL_LENGTH);
    let start = (start..=text.len()).find(|index| text.is_char_boundary(*index)).unwrap_or(text.len());
    text[start..].to_string()
}

pub fn last_line(text: &str) -> Option<&str> {
    text.lines().rev().map(str::trim).find(|line| !line.is_empty())
}

fn truncate(text: &str, limit: usize) -> String {
    if text.chars().count() <= limit {
        return text.to_string();
    }
    let mut shortened: String = text.chars().take(limit - 1).collect();
    shortened.push('…');
    shortened
}

#[cfg(test)]
mod tests;
