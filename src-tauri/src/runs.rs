//! Runs a pull request's skill workflow.
//!
//! A run checks the pull request out into a worktree (`checkout`), looks up
//! the slash command of each skill, then runs the steps one after another, each
//! as its own `claude -p` process (`claude`). Progress streams to the webview
//! over a Tauri channel as `RunEvent`s.

mod checkout;
mod claude;
mod findings;

use std::collections::HashMap;
use std::path::Path;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};
use tokio::sync::watch;

use crate::github::GitHubAccess;
use crate::{environment, github_cli, valid_repository, Accounts};
use checkout::FetchAuth;
use claude::{StepContext, StepProgress, StepResult};
use findings::Finding;

const MAX_STEPS: usize = 20;

#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SkillKind {
    Transform,
    Review,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum StepOutcome {
    Succeeded,
    Failed,
    Cancelled,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunRequest {
    run_id: String,
    account_id: u64,
    repository: String,
    pull_number: u64,
    base_ref: String,
    /// In execution order.
    steps: Vec<RunStepRequest>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunStepRequest {
    node_id: String,
    skill_name: String,
    kind: SkillKind,
}

/// Progress of a run (`RunEvent` in `src/lib/tauri/types.ts`).
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum RunEvent {
    RunStatus { message: String },
    CheckoutReady { worktree_path: String, head_sha: String },
    StepStarted { node_id: String },
    StepSession { node_id: String, session_id: String },
    StepActivity { node_id: String, text: String },
    StepFinished {
        node_id: String,
        status: StepOutcome,
        summary: String,
        findings: Vec<Finding>,
        cost_usd: Option<f64>,
    },
    /// Always the last event. `error` is set when the run stopped early.
    RunFinished { error: Option<String> },
}

/// Runs in progress, each with the pull request it holds and its cancel switch.
#[derive(Default)]
pub struct ActiveRuns(Mutex<HashMap<String, ActiveRun>>);

struct ActiveRun {
    pull_request: String,
    cancel: watch::Sender<bool>,
}

impl ActiveRuns {
    /// One run per pull request at a time, because runs share its worktree.
    fn register(&self, run_id: &str, pull_request: &str) -> Result<watch::Receiver<bool>, String> {
        let mut runs = self.0.lock().map_err(|_| "The run registry is unavailable.".to_string())?;
        if runs.values().any(|run| run.pull_request == pull_request) {
            return Err("A run is already in progress for this pull request.".into());
        }
        let (cancel, cancelled) = watch::channel(false);
        runs.insert(run_id.to_string(), ActiveRun { pull_request: pull_request.to_string(), cancel });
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
    let access = accounts.access(request.account_id)?;
    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("Could not find Skillflow's data folder: {error}"))?;
    let pull_request = format!("{}#{}", request.repository, request.pull_number);
    let cancel = runs.register(&request.run_id, &pull_request)?;

    tauri::async_runtime::spawn(async move {
        let outcome = run_workflow(&request, &access, &data_dir, cancel, &on_event).await;
        app.state::<ActiveRuns>().finish(&request.run_id);
        let _ = on_event.send(RunEvent::RunFinished { error: outcome.err() });
    });
    Ok(())
}

/// Interrupts a run's current step; the run then ends with a `runFinished` event.
#[tauri::command]
pub fn cancel_workflow_run(run_id: String, runs: State<'_, ActiveRuns>) {
    runs.cancel(&run_id);
}

async fn run_workflow(
    request: &RunRequest,
    access: &GitHubAccess,
    data_dir: &Path,
    mut cancel: watch::Receiver<bool>,
    events: &Channel<RunEvent>,
) -> Result<(), String> {
    let send = |event: RunEvent| {
        let _ = events.send(event);
    };
    let status = |message: &str| send(RunEvent::RunStatus { message: message.into() });

    status("Finding Claude Code…");
    let tools = &environment::tools().await?;

    status("Fetching the pull request…");
    let auth = match access {
        GitHubAccess::Token(token) => FetchAuth::Token(token.clone()),
        GitHubAccess::GitHubCli => FetchAuth::CredentialHelper(github_cli::git_credential_helper().await?),
    };
    let checkout = checkout::prepare(
        tools,
        data_dir,
        &auth,
        &request.repository,
        request.pull_number,
        &request.base_ref,
    )
    .await?;
    send(RunEvent::CheckoutReady {
        worktree_path: checkout.path.to_string_lossy().into_owned(),
        head_sha: checkout.head_sha.clone(),
    });

    status("Looking up skills…");
    let commands = claude::available_commands(tools, &checkout.path).await?;
    let context = StepContext {
        run_id: &request.run_id,
        repository: &request.repository,
        pull_number: request.pull_number,
        base_ref: &request.base_ref,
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
                claude::run_step(tools, &checkout.path, command, step, &context, &mut cancel, &report).await
            }
            None => StepResult::failed(
                format!(
                    "Claude Code has no /{} command. Check that the skill is installed in ~/.claude/skills.",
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
            cost_usd: result.cost_usd,
        });
        match outcome {
            StepOutcome::Succeeded => {}
            StepOutcome::Cancelled => return Err("The run was cancelled.".into()),
            StepOutcome::Failed => return Err(format!("Stopped because {} failed: {failure_reason}", step.skill_name)),
        }
    }
    Ok(())
}

fn validate(request: &RunRequest) -> Result<(), String> {
    if !valid_repository(&request.repository) {
        return Err("This pull request's repository name is invalid.".into());
    }
    if !valid_branch_name(&request.base_ref) {
        return Err("This pull request's base branch name is not supported.".into());
    }
    if !valid_identifier(&request.run_id) {
        return Err("The run id is invalid.".into());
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
    }
    Ok(())
}

fn valid_identifier(value: &str) -> bool {
    !value.is_empty() && value.len() <= 64 && value.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

/// Skill names become a `/name` prompt, so they must stay a single plain word.
fn valid_skill_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 100
        && !name.starts_with(['-', ':'])
        && name.chars().all(|c| c.is_ascii_alphanumeric() || "-_.:".contains(c))
}

/// A conservative subset of git's ref name rules: the branch name ends up in a
/// refspec and in the instructions Claude reads, so anything unusual is refused.
fn valid_branch_name(name: &str) -> bool {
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
