//! Runs a pull request's skill workflow.
//!
//! A run checks the pull request out into a worktree (`checkout`), looks up
//! the slash command of each skill, then runs the steps one after another, each
//! as its own `claude -p` process (`claude`). Progress streams to the webview
//! over a Tauri channel as `RunEvent`s.
//!
//! Afterwards, the findings the user accepted can be applied in that same
//! worktree (`apply`), and the edits reviewed, then committed and pushed to
//! the pull request's branch (`push_checkout`). Findings can also be
//! published for the author as one review (`publish`), or double-checked one
//! at a time (`double_check`). Every write to GitHub goes through the GitHub
//! CLI's login.
//!
//! A run starts from a pull request's workspace (`start_workflow_run`) or from
//! a review watch (`crate::watches`); both go through `execute`. A run that
//! finishes every step is recorded in `history`.

mod apply;
mod bug_diagram;
mod changes;
pub mod checkers;
mod checkout;
mod claude;
mod codex;
mod double_check;
mod excerpts;
mod explain;
mod findings;
pub mod history;
mod publish;
pub mod questions;

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use chrono::Utc;
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};
use tokio::sync::watch;

use crate::accounts::Accounts;
use crate::skills::{self, folders::SkillFoldersFile};
use crate::{environment, github_cli, valid_repository};
use history::{CompletedRun, RunHistoryFile, StartedBy};
use apply::{ApplicationEvent, ApplyRequest};
use changes::ChangesSinceRun;
use checkers::CheckerOption;
use double_check::{DoubleCheck, DoubleCheckRequest};
use excerpts::{Excerpt, ExcerptRequest};
use explain::{Explained, ExplainRequest};
use findings::Decision;
use publish::{DraftRequest, PublishRequest, PublishedReview, ReviewDraft};
use claude::{StepContext, StepEnd, StepProgress, StepResult, StepTurn};
use questions::{Answers, StepQuestion};
use findings::{Finding, Verdict};

pub const MAX_STEPS: usize = 20;
/// The longest input a step can be given, in characters.
pub const MAX_STEP_INPUT_LENGTH: usize = 4000;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SkillKind {
    Transform,
    Review,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum StepOutcome {
    Succeeded,
    Failed,
    Cancelled,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunRequest {
    pub run_id: String,
    pub account_id: u64,
    pub repository: String,
    pub pull_number: u64,
    pub base_ref: String,
    /// In execution order.
    pub steps: Vec<RunStepRequest>,
    /// For a second review: review steps look only at the changes since
    /// this commit, the one the previous review ran at. Transform steps run
    /// as usual. A review watch sets it when the user asks to review only a
    /// pull request's new commits.
    #[serde(default)]
    pub review_since: Option<String>,
}

impl RunRequest {
    /// `owner/name#number`, which identifies the pull request across the app.
    pub fn pull_request(&self) -> String {
        format!("{}#{}", self.repository, self.pull_number)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunStepRequest {
    pub node_id: String,
    pub skill_name: String,
    pub kind: SkillKind,
    /// What the user gave the skill ahead of time: it runs as
    /// `/<skill> <input>`, which the skill reads as its arguments.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub input: Option<String>,
}

/// The most one step can cost: its budget cap, twice for a review step, which
/// may need a resumed turn to report its findings.
pub fn worst_case_step_cost_usd(kind: SkillKind) -> f64 {
    let cap: f64 = claude::STEP_BUDGET_USD.parse().unwrap_or(0.0);
    match kind {
        SkillKind::Transform => cap,
        SkillKind::Review => cap * 2.0,
    }
}

/// Progress of a run (`RunEvent` in `src/lib/tauri/types.ts`).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum RunEvent {
    RunStatus { message: String },
    CheckoutReady { worktree_path: String, head_sha: String },
    StepStarted { node_id: String },
    StepSession { node_id: String, session_id: String },
    StepActivity { node_id: String, text: String },
    /// The step asked the user something; the run waits for `answer_step`
    /// or a cancel. `cost_usd` is what the step has cost so far.
    StepNeedsInput { node_id: String, questions: Vec<StepQuestion>, message: String, cost_usd: Option<f64> },
    /// The user answered, and the step goes on in the same session.
    StepResumed { node_id: String },
    StepFinished {
        node_id: String,
        status: StepOutcome,
        summary: String,
        findings: Vec<Finding>,
        /// A review step's call on the pull request; `None` for a transform
        /// step, or a step that didn't finish.
        verdict: Option<Verdict>,
        cost_usd: Option<f64>,
    },
    /// Always the last event. `error` is set when the run stopped early.
    RunFinished { error: Option<String> },
}

/// Runs, finding applications and double-checks in progress, each with its
/// cancel switch and, unless it works apart from the checkout, the pull
/// request it holds.
#[derive(Default)]
pub struct ActiveRuns(Mutex<HashMap<String, ActiveRun>>);

struct ActiveRun {
    pull_request: Option<String>,
    cancel: watch::Sender<bool>,
}

impl ActiveRuns {
    /// One run or application per pull request at a time, because they share its worktree.
    pub fn register(&self, run_id: &str, pull_request: &str) -> Result<watch::Receiver<bool>, String> {
        let mut runs = self.0.lock().map_err(|_| "The run registry is unavailable.".to_string())?;
        if runs.values().any(|run| run.pull_request.as_deref() == Some(pull_request)) {
            return Err("Claude Code is already working on this pull request. Wait for it to finish, or cancel it.".into());
        }
        let (cancel, cancelled) = watch::channel(false);
        runs.insert(run_id.to_string(), ActiveRun { pull_request: Some(pull_request.to_string()), cancel });
        Ok(cancelled)
    }

    /// Work with a checkout of its own, such as a double-check: it can be
    /// cancelled, and doesn't keep runs of its pull request waiting.
    fn register_apart(&self, id: &str) -> Result<watch::Receiver<bool>, String> {
        let mut runs = self.0.lock().map_err(|_| "The run registry is unavailable.".to_string())?;
        if runs.contains_key(id) {
            return Err("This double-check is already running.".into());
        }
        let (cancel, cancelled) = watch::channel(false);
        runs.insert(id.to_string(), ActiveRun { pull_request: None, cancel });
        Ok(cancelled)
    }

    fn cancel(&self, run_id: &str) {
        if let Ok(runs) = self.0.lock() {
            if let Some(run) = runs.get(run_id) {
                let _ = run.cancel.send(true);
            }
        }
    }

    fn finish(&self, run_id: &str) {
        if let Ok(mut runs) = self.0.lock() {
            runs.remove(run_id);
        }
    }

    /// What is going now: runs, applications and double-checks.
    pub fn ids(&self) -> Vec<String> {
        self.0.lock().map(|runs| runs.keys().cloned().collect()).unwrap_or_default()
    }

    /// Whether Claude Code is working on the pull request (`owner/name#number`).
    pub fn is_busy(&self, pull_request: &str) -> bool {
        self.0
            .lock()
            .map(|runs| runs.values().any(|run| run.pull_request.as_deref() == Some(pull_request)))
            .unwrap_or(true)
    }
}

/// Starts a run and returns once it is under way; progress arrives on `on_event`.
#[tauri::command]
pub async fn start_workflow_run(
    app: AppHandle,
    accounts: State<'_, Accounts>,
    runs: State<'_, ActiveRuns>,
    request: RunRequest,
    on_event: Channel<RunEvent>,
) -> Result<(), String> {
    validate(&request)?;
    // The pull request must belong to a connected account, but its code is
    // fetched with the GitHub CLI's login, never with the account's token.
    accounts.access(request.account_id)?;
    let data_dir = data_dir(&app)?;
    let cancel = runs.register(&request.run_id, &request.pull_request())?;

    tauri::async_runtime::spawn(async move {
        let send = |event: RunEvent| {
            let _ = on_event.send(event);
        };
        execute(&app, &request, &data_dir, cancel, StartedBy::You, &send).await;
    });
    Ok(())
}

/// Runs a registered run to its end, then records it and sends `RunFinished`.
/// Returns how it ended and why it stopped, if it did.
pub async fn execute(
    app: &AppHandle,
    request: &RunRequest,
    data_dir: &Path,
    cancel: watch::Receiver<bool>,
    started_by: StartedBy,
    send: &(dyn Fn(RunEvent) + Sync),
) -> (StepOutcome, Option<String>) {
    let cancelled = cancel.clone();
    let outcome = match skill_folder_plugins(app, data_dir) {
        Ok(plugin_dirs) => run_workflow(request, data_dir, plugin_dirs, &app.state::<Answers>(), cancel, send).await,
        Err(error) => Err(error),
    };
    app.state::<ActiveRuns>().finish(&request.run_id);
    let ended = match outcome {
        Ok(head_sha) => {
            let run = CompletedRun { head_sha, finished_at: Utc::now(), started_by };
            match history::record(&app.state::<RunHistoryFile>(), &request.pull_request(), run) {
                Ok(()) => (StepOutcome::Succeeded, None),
                Err(error) => (StepOutcome::Failed, Some(format!("The run finished, but Skillflow couldn't record it: {error}"))),
            }
        }
        Err(error) if *cancelled.borrow() => (StepOutcome::Cancelled, Some(error)),
        Err(error) => (StepOutcome::Failed, Some(error)),
    };
    send(RunEvent::RunFinished { error: ended.1.clone() });
    ended
}

/// Applies the accepted findings in the run's checkout and returns once that is
/// under way; progress arrives on `on_event`, ending with `finished`.
#[tauri::command]
pub async fn start_finding_application(
    app: AppHandle,
    runs: State<'_, ActiveRuns>,
    request: ApplyRequest,
    on_event: Channel<ApplicationEvent>,
) -> Result<(), String> {
    apply::validate(&request)?;
    let data_dir = data_dir(&app)?;
    let pull_request = format!("{}#{}", request.repository, request.pull_number);
    let cancel = runs.register(&request.application_id, &pull_request)?;

    tauri::async_runtime::spawn(async move {
        let send = |event: ApplicationEvent| {
            let _ = on_event.send(event);
        };
        let finished = apply::apply(&request, &data_dir, cancel, &send).await;
        app.state::<ActiveRuns>().finish(&request.application_id);
        send(finished);
    });
    Ok(())
}

/// Places the findings for a review: inline where the pull request's diff
/// allows it, in the summary otherwise. Nothing is sent to GitHub.
#[tauri::command]
pub async fn draft_findings_review(app: AppHandle, request: DraftRequest) -> Result<ReviewDraft, String> {
    publish::validate_draft_request(&request)?;
    let tools = environment::tools().await?;
    let diff = checkout::pull_request_diff(
        &tools,
        &data_dir(&app)?,
        &request.repository,
        &request.base_ref,
        &request.head_sha,
    )
    .await?;
    Ok(publish::draft(&request, &diff))
}

/// Posts a draft, exactly as the user saw it, as a comment, an approval or a
/// change request. An approval first checks that the pull request's head is
/// still the commit the run reviewed.
#[tauri::command]
pub async fn publish_findings_review(request: PublishRequest) -> Result<PublishedReview, String> {
    publish::validate_publish_request(&request)?;
    let pull_request_path = format!("repos/{}/pulls/{}", request.repository, request.pull_number);
    if request.decision == Decision::Approve {
        let pull_request = github_cli::get(&pull_request_path).await?;
        let head_sha = pull_request
            .pointer("/head/sha")
            .and_then(serde_json::Value::as_str)
            .ok_or_else(|| "GitHub didn't say which commit the pull request is at, so Skillflow won't approve it.".to_string())?;
        if let Some(reason) = publish::approval_blocker(&request.draft.commit_sha, head_sha) {
            return Err(reason);
        }
    }
    let path = format!("{pull_request_path}/reviews");
    let review = github_cli::post(&path, &publish::review_payload(&request.draft, request.decision)).await?;
    let url = review
        .get("html_url")
        .and_then(serde_json::Value::as_str)
        .map(str::to_string)
        .unwrap_or_else(|| format!("https://github.com/{}/pull/{}", request.repository, request.pull_number));
    Ok(PublishedReview { url, finding_ids: publish::published_finding_ids(&request.draft), decision: request.decision })
}

/// The code around each location, as it is in the commit the review saw.
#[tauri::command]
pub async fn read_code_excerpts(app: AppHandle, request: ExcerptRequest) -> Result<Vec<Excerpt>, String> {
    excerpts::validate(&request)?;
    let tools = environment::tools().await?;
    excerpts::read(&tools, &data_dir(&app)?, &request).await
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PushRequest {
    push_id: String,
    repository: String,
    pull_number: u64,
    /// Where the pull request's branch lives; a fork's, for a pull request from one.
    head_repository: String,
    head_ref: String,
    /// The commit the checkout should be at, so nothing unexpected is pushed.
    expected_sha: String,
    message: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PushedCommit {
    commit_sha: String,
    url: String,
}

/// Commits the checkout's changes and pushes them to the pull request's branch.
#[tauri::command]
pub async fn push_checkout(
    app: AppHandle,
    runs: State<'_, ActiveRuns>,
    request: PushRequest,
) -> Result<PushedCommit, String> {
    validate_push(&request)?;
    let data_dir = data_dir(&app)?;
    let pull_request = format!("{}#{}", request.repository, request.pull_number);
    runs.register(&request.push_id, &pull_request)?;
    let pushed = push(&request, &data_dir).await;
    runs.finish(&request.push_id);
    pushed
}

async fn push(request: &PushRequest, data_dir: &Path) -> Result<PushedCommit, String> {
    let tools = environment::tools().await?;
    let worktree = checkout::layout(data_dir, &request.repository, request.pull_number).worktree;
    if !worktree.is_dir() {
        return Err("This pull request's checkout is gone, so there is nothing to push.".into());
    }
    let head = checkout::head_sha(&tools, &worktree).await?;
    if head != request.expected_sha {
        return Err(format!(
            "The checkout is at {head}, not at {}, so Skillflow won't push it. Run the workflow again.",
            request.expected_sha
        ));
    }
    let credential_helper = github_cli::git_credential_helper().await?;
    let target = checkout::PushTarget {
        url: format!("https://github.com/{}.git", request.head_repository),
        repository: &request.head_repository,
        branch: &request.head_ref,
    };
    let commit_sha = checkout::commit_and_push(&tools, &worktree, &credential_helper, &target, &request.message).await?;
    Ok(PushedCommit { url: format!("https://github.com/{}/commit/{commit_sha}", request.head_repository), commit_sha })
}

fn validate_push(request: &PushRequest) -> Result<(), String> {
    if !valid_repository(&request.repository) || !valid_repository(&request.head_repository) {
        return Err("This pull request's repository name is invalid.".into());
    }
    if !valid_branch_name(&request.head_ref) {
        return Err("This pull request's branch name is not supported.".into());
    }
    if !valid_identifier(&request.push_id) || !valid_commit(&request.expected_sha) {
        return Err("The checkout's commit is unknown. Run the workflow again.".into());
    }
    if request.message.trim().is_empty() {
        return Err("Write a commit message first.".into());
    }
    if request.message.len() > 20_000 {
        return Err("The commit message is too long.".into());
    }
    Ok(())
}

pub fn data_dir(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    app.path()
        .app_data_dir()
        .map_err(|error| format!("Could not find Skillflow's data folder: {error}"))
}

/// The latest run of each pull request that finished every step, by
/// `owner/name#number`, with the commit it finished at.
#[tauri::command]
pub fn list_completed_runs(history: State<'_, RunHistoryFile>) -> Result<BTreeMap<String, CompletedRun>, String> {
    Ok(history.read()?.pull_requests)
}

/// What was pushed to the pull request since its workflow last finished:
/// fetches its head again with the GitHub CLI's login and compares it, in
/// Skillflow's copy of the repository, with the commit the run finished at.
#[tauri::command]
pub async fn changes_since_run(
    repository: String,
    pull_number: u64,
    app: AppHandle,
) -> Result<ChangesSinceRun, String> {
    if !valid_repository(&repository) || pull_number == 0 {
        return Err("This pull request's repository or number is not supported.".into());
    }
    let completed = app
        .state::<RunHistoryFile>()
        .read()?
        .pull_requests
        .remove(&format!("{repository}#{pull_number}"))
        .ok_or("This pull request's workflow hasn't finished a run yet, so there's nothing to compare with.")?;
    let tools = environment::tools().await?;
    let data_dir = data_dir(&app)?;
    let credential_helper = github_cli::git_credential_helper().await?;
    let _repository_lock = checkout::lock_repository(&repository).await;
    changes::since_run(&tools, &data_dir, &credential_helper, &repository, pull_number, &completed.head_sha).await
}

/// Has a fresh, read-only Claude Code session check whether one finding is
/// real, at the commit the review saw, and resolves with what it concluded.
/// What it does along the way arrives on `on_activity`. It works in a
/// checkout of its own, so a run or an application of the same pull request
/// can go on meanwhile; `cancel_workflow_run` with its `check_id` stops it.
#[tauri::command]
pub async fn double_check_finding(
    app: AppHandle,
    runs: State<'_, ActiveRuns>,
    request: DoubleCheckRequest,
    on_activity: Channel<String>,
) -> Result<DoubleCheck, String> {
    double_check::validate(&request)?;
    let data_dir = data_dir(&app)?;
    let cancel = runs.register_apart(&request.check_id)?;
    let activity = |text: String| {
        let _ = on_activity.send(text);
    };
    let checked = double_check::check(&request, &data_dir, cancel, &activity).await;
    runs.finish(&request.check_id);
    checked
}

/// Draws the diagram that explains a finding whose review gave none, with a
/// short session of the agent the user chose, which reads nothing but its
/// prompt. `cancel_workflow_run` stops it.
#[tauri::command]
pub async fn explain_finding(app: AppHandle, runs: State<'_, ActiveRuns>, request: ExplainRequest) -> Result<Explained, String> {
    explain::validate(&request)?;
    let data_dir = data_dir(&app)?;
    let cancel = runs.register_apart(&request.explanation_id)?;
    let explained = explain::explain(&request, &data_dir, cancel).await;
    runs.finish(&request.explanation_id);
    explained
}

/// The agents that can double-check a finding (Claude Code and Codex), whether
/// each is installed, and the models and efforts it offers.
#[tauri::command]
pub async fn list_double_check_agents() -> Vec<CheckerOption> {
    checkers::available().await
}

/// Hands the user's answer to a step that asked, so its run goes on.
#[tauri::command]
pub fn answer_step(run_id: String, node_id: String, answer: String, answers: State<'_, Answers>) -> Result<(), String> {
    let answer = answer.trim().to_string();
    if answer.is_empty() {
        return Err("Write an answer first.".into());
    }
    valid_step_input("the step", &answer).map_err(|_| {
        format!("An answer can be at most {MAX_STEP_INPUT_LENGTH} characters of plain text.")
    })?;
    answers.answer(&run_id, &node_id, answer)
}

/// Interrupts a run's current step, a finding application or a double-check.
/// A run or an application still ends with its final event (`runFinished` or
/// `finished`); a double-check's command fails with "cancelled".
#[tauri::command]
pub fn cancel_workflow_run(run_id: String, runs: State<'_, ActiveRuns>) {
    runs.cancel(&run_id);
}

/// The plugins for the user's added skill folders, so their skills can run.
fn skill_folder_plugins(app: &AppHandle, data_dir: &Path) -> Result<Vec<PathBuf>, String> {
    let folders = app.state::<SkillFoldersFile>().read()?.folders;
    skills::folders::plugin_directories(&folders, data_dir)
}

/// Returns the commit the run checked out, once every step succeeded.
async fn run_workflow(
    request: &RunRequest,
    data_dir: &Path,
    plugin_dirs: Vec<PathBuf>,
    answers: &Answers,
    mut cancel: watch::Receiver<bool>,
    send: &(dyn Fn(RunEvent) + Sync),
) -> Result<String, String> {
    let status = |message: &str| send(RunEvent::RunStatus { message: message.into() });

    status("Finding Claude Code…");
    let tools = &environment::Tools { plugin_dirs, ..environment::tools().await? };

    status("Fetching the pull request…");
    let credential_helper = github_cli::git_credential_helper().await?;
    let repository_lock = checkout::lock_repository(&request.repository).await;
    let checkout = checkout::prepare(
        tools,
        data_dir,
        &credential_helper,
        &request.repository,
        request.pull_number,
        &request.base_ref,
    )
    .await?;
    drop(repository_lock);
    send(RunEvent::CheckoutReady {
        worktree_path: checkout.path.to_string_lossy().into_owned(),
        head_sha: checkout.head_sha.clone(),
    });

    if let Some(since) = &request.review_since {
        if !checkout::has_commit(tools, &checkout.path, since).await {
            return Err(format!(
                "The commit the previous review ran at ({}) is no longer in the pull request's history, probably because its branch was force-pushed. Start a fresh review instead.",
                &since[..7]
            ));
        }
    }

    status("Looking up skills…");
    let commands = claude::available_commands(tools, &checkout.path).await?;
    let context = StepContext {
        run_id: &request.run_id,
        repository: &request.repository,
        pull_number: request.pull_number,
        base_ref: &request.base_ref,
        review_since: request.review_since.as_deref(),
    };

    for step in &request.steps {
        if *cancel.borrow() {
            return Err("The run was cancelled.".into());
        }
        status(&format!("Running {}…", step.skill_name));
        send(RunEvent::StepStarted { node_id: step.node_id.clone() });

        let result = match claude::resolve_command(&commands, &step.skill_name) {
            Some(command) => {
                let report = |progress: StepProgress| {
                    send(match progress {
                        StepProgress::Session(session_id) => {
                            RunEvent::StepSession { node_id: step.node_id.clone(), session_id }
                        }
                        StepProgress::Activity(text) => RunEvent::StepActivity { node_id: step.node_id.clone(), text },
                    })
                };
                let mut turn = StepTurn::Begin { command: command.to_string() };
                // What the step cost in the turns before it asked.
                let mut spent: Option<f64> = None;
                loop {
                    match claude::run_step(tools, &checkout.path, turn, step, &context, &mut cancel, &report).await {
                        StepEnd::Finished(result) => break result.with_earlier_cost(spent),
                        StepEnd::NeedsInput(asked) => {
                            spent = claude::sum_costs(spent, asked.cost_usd);
                            status(&format!("{} is waiting for your answer…", step.skill_name));
                            send(RunEvent::StepNeedsInput {
                                node_id: step.node_id.clone(),
                                questions: asked.questions,
                                message: asked.message,
                                cost_usd: spent,
                            });
                            match answers.wait(&request.run_id, &step.node_id, &mut cancel).await {
                                Ok(answer) => {
                                    send(RunEvent::StepResumed { node_id: step.node_id.clone() });
                                    status(&format!("Running {}…", step.skill_name));
                                    turn = StepTurn::Answer { session_id: asked.session_id, answer };
                                }
                                Err(_) => break StepResult::cancelled(spent),
                            }
                        }
                    }
                }
            }
            None => StepResult::failed(
                format!(
                    "Claude Code has no /{} command. Check that the skill is still in ~/.claude/skills, an enabled plugin or one of your skill folders.",
                    step.skill_name
                ),
                None,
            ),
        };

        let outcome = result.outcome;
        let failure_reason = result.summary.clone();
        send(RunEvent::StepFinished {
            node_id: step.node_id.clone(),
            status: outcome,
            summary: result.summary,
            findings: result.findings,
            verdict: result.verdict,
            cost_usd: result.cost_usd,
        });
        match outcome {
            StepOutcome::Succeeded => {}
            StepOutcome::Cancelled => return Err("The run was cancelled.".into()),
            StepOutcome::Failed => return Err(format!("Stopped because {} failed: {failure_reason}", step.skill_name)),
        }
    }
    Ok(checkout.head_sha)
}

pub fn validate(request: &RunRequest) -> Result<(), String> {
    if !valid_repository(&request.repository) {
        return Err("This pull request's repository name is invalid.".into());
    }
    if !valid_branch_name(&request.base_ref) {
        return Err("This pull request's base branch name is not supported.".into());
    }
    if !valid_identifier(&request.run_id) {
        return Err("The run id is invalid.".into());
    }
    if request.review_since.as_deref().is_some_and(|sha| !valid_commit(sha)) {
        return Err("The commit to review the changes since is invalid.".into());
    }
    if request.steps.is_empty() {
        return Err("Assign at least one skill before running the workflow.".into());
    }
    if request.steps.len() > MAX_STEPS {
        return Err(format!("A workflow can run at most {MAX_STEPS} skills."));
    }
    for step in &request.steps {
        if !valid_identifier(&step.node_id) || !valid_skill_name(&step.skill_name) {
            return Err(format!("The skill \"{}\" can't be run by name.", step.skill_name));
        }
        if let Some(input) = &step.input {
            valid_step_input(&step.skill_name, input)?;
        }
    }
    Ok(())
}

pub(crate) fn valid_commit(sha: &str) -> bool {
    matches!(sha.len(), 40 | 64) && sha.chars().all(|c| c.is_ascii_hexdigit())
}

pub fn valid_identifier(value: &str) -> bool {
    !value.is_empty() && value.len() <= 64 && value.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

/// A step's input follows its `/name` in the prompt: plain text, lines and
/// tabs allowed, of a bounded length.
pub fn valid_step_input(skill_name: &str, input: &str) -> Result<(), String> {
    if input.chars().count() > MAX_STEP_INPUT_LENGTH {
        return Err(format!("The input for {skill_name} is longer than {MAX_STEP_INPUT_LENGTH} characters."));
    }
    if input.chars().any(|character| character.is_control() && character != '\n' && character != '\t') {
        return Err(format!("The input for {skill_name} has characters that can't be sent to it."));
    }
    Ok(())
}

/// Skill names become a `/name` prompt, so they must stay a single plain word.
pub fn valid_skill_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 100
        && !name.starts_with(['-', ':'])
        && name.chars().all(|c| c.is_ascii_alphanumeric() || "-_.:".contains(c))
}

/// A conservative subset of git's ref name rules: the branch name ends up in a
/// refspec and in the instructions Claude reads, so anything unusual is refused.
pub fn valid_branch_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 255
        && !name.starts_with(['-', '/', '.'])
        && !name.ends_with(['/', '.'])
        && !name.ends_with(".lock")
        && !name.contains("..")
        && !name.contains("//")
        && !name.contains("@{")
        && name.chars().all(|c| c.is_ascii_alphanumeric() || "-_./".contains(c))
}

#[cfg(test)]
mod tests;
