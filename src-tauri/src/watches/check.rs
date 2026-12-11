//! One check of a watch: ask GitHub which pull requests wait on review, choose
//! the batch, and run the template on each, in parallel up to the app-wide
//! limit. Every step is written to the watch's history as it happens, and a
//! failure is kept there exactly as it was reported.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use chrono::Utc;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::Notify;

use super::query::{self, Candidate};
use super::selection::{self, Selection};
use super::{
    notify_changed, AlreadyRan, Check, NeedsAttention, NotStarted, RunState, StartedRun, Trigger, Watch, WatchRuntime, WatchesFile,
    MAX_CHECKS_KEPT,
};
use crate::accounts::Accounts;
use crate::runs::history::{self, RunHistoryFile, StartedBy};
use crate::runs::{self, ActiveRuns, RunEvent, RunRequest, RunStepRequest, SkillKind, StepOutcome};
use crate::templates::{self, TemplatesFile, Workflow};

/// Sent when a watch starts a run, so the webview can show it like its own.
pub const RUN_STARTED_EVENT: &str = "watch-run-started";
/// Every event of a run a watch started (`RunEvent`), with the run it belongs to.
pub const RUN_EVENT: &str = "watch-run-event";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct RunStarted {
    watch_id: String,
    run_id: String,
    account_id: u64,
    repository: String,
    number: u64,
    title: String,
    url: String,
    head_sha: String,
    base_ref: String,
    template_id: String,
    template_name: String,
    /// The template's graph, so a pull request without a workflow can show the run on it.
    workflow: Workflow,
    steps: Vec<RunStepRequest>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct WatchRunEvent {
    run_id: String,
    /// `owner/name#number`.
    pull_request: String,
    event: RunEvent,
}

/// How many watch runs go on at once, across every watch. Runs started from a
/// pull request's workspace don't wait for a slot.
#[derive(Default)]
pub struct RunSlots {
    running: Mutex<usize>,
    freed: Notify,
}

pub struct SlotGuard<'a> {
    slots: &'a RunSlots,
    /// Given up while the run waits for the user's answer.
    paused: AtomicBool,
}

impl RunSlots {
    /// Waits until fewer than `limit()` watch runs are going, then takes a slot.
    pub async fn acquire(&self, limit: impl Fn() -> usize) -> SlotGuard<'_> {
        loop {
            // Created before the count is read, so a slot freed in between still wakes it.
            let freed = self.freed.notified();
            {
                let mut running = self.running.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
                if *running < limit() {
                    *running += 1;
                    return SlotGuard { slots: self, paused: AtomicBool::new(false) };
                }
            }
            freed.await;
        }
    }

    pub fn limit_changed(&self) {
        self.freed.notify_waiters();
    }
}

impl SlotGuard<'_> {
    /// Lets another run have the slot while this one waits for the user.
    pub fn pause(&self) {
        if !self.paused.swap(true, Ordering::SeqCst) {
            self.slots.release();
        }
    }

    /// Takes the slot back once the user answered, without waiting for one
    /// to be free: the user is waiting for this run, so it may briefly go
    /// over the limit.
    pub fn resume(&self) {
        if self.paused.swap(false, Ordering::SeqCst) {
            let mut running = self.slots.running.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
            *running += 1;
        }
    }
}

impl RunSlots {
    fn release(&self) {
        if let Ok(mut running) = self.running.lock() {
            *running = running.saturating_sub(1);
        }
        self.freed.notify_waiters();
    }
}

impl Drop for SlotGuard<'_> {
    fn drop(&mut self) {
        if !*self.paused.get_mut() {
            self.slots.release();
        }
    }
}

/// Marks a watch as checking until dropped, even if the check panics.
struct Checking {
    app: AppHandle,
    watch_id: String,
}

impl Drop for Checking {
    fn drop(&mut self) {
        if let Ok(mut checking) = self.app.state::<WatchRuntime>().checking.lock() {
            checking.remove(&self.watch_id);
        }
        notify_changed(&self.app);
    }
}

/// Starts a check of the watch and returns once it is under way. Refused while
/// the watch's previous check is still going.
pub fn start(app: &AppHandle, watch_id: &str, trigger: Trigger) -> Result<(), String> {
    let watch = app
        .state::<WatchesFile>()
        .read()?
        .watches
        .into_iter()
        .find(|watch| watch.id == watch_id)
        .ok_or("That watch no longer exists.")?;
    {
        let runtime = app.state::<WatchRuntime>();
        let mut checking = runtime.checking.lock().map_err(|_| "The watch registry is unavailable.".to_string())?;
        if !checking.insert(watch.id.clone()) {
            let waiting_for_answer = watch
                .checks
                .iter()
                .filter(|check| check.finished_at.is_none())
                .flat_map(|check| &check.started)
                .any(|run| run.state == RunState::NeedsInput);
            return Err(if waiting_for_answer {
                "This watch is still busy with its previous check: one of its runs is waiting for your answer.".into()
            } else {
                "This watch is still busy with its previous check. Wait for its runs to finish.".into()
            });
        }
    }
    let guard = Checking { app: app.clone(), watch_id: watch.id.clone() };
    let check_id = crate::new_id();
    record_check(app, &watch.id, new_check(&check_id, trigger));

    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        perform(&app, &watch, &check_id).await;
        update_check(&app, &watch.id, &check_id, |check| check.finished_at = Some(Utc::now()));
        drop(guard);
    });
    Ok(())
}

/// Records a scheduled check that couldn't start, so the history says why.
pub fn record_skipped(app: &AppHandle, watch_id: &str, trigger: Trigger, reason: String) {
    let mut check = new_check(&crate::new_id(), trigger);
    check.finished_at = Some(Utc::now());
    check.error = Some(format!("Skipped: {reason}"));
    record_check(app, watch_id, check);
}

fn new_check(id: &str, trigger: Trigger) -> Check {
    Check {
        id: id.to_string(),
        trigger,
        started_at: Utc::now(),
        finished_at: None,
        error: None,
        waiting_on_review: None,
        started: Vec::new(),
        already_ran: Vec::new(),
        not_started: Vec::new(),
        needs_attention: Vec::new(),
        left_for_next_check: 0,
        template_reviews: false,
    }
}

async fn perform(app: &AppHandle, watch: &Watch, check_id: &str) {
    let (template_name, workflow, steps) = match template_of(app, watch) {
        Ok(template) => template,
        Err(error) => return update_check(app, &watch.id, check_id, |check| check.error = Some(error)),
    };
    let (total, selection) = match choose(app, watch).await {
        Ok(chosen) => chosen,
        Err(error) => return update_check(app, &watch.id, check_id, |check| check.error = Some(error)),
    };

    let planned: Vec<PlannedRun> = selection
        .start
        .iter()
        .map(|(candidate, attempt)| PlannedRun {
            candidate: candidate.clone(),
            attempt: *attempt,
            run_id: crate::new_id(),
            review_since: watch
                .pick_again
                .iter()
                .find(|pick| pick.number == candidate.number)
                .and_then(|pick| pick.review_since.clone()),
        })
        .collect();
    let template_reviews = steps.iter().any(|step| step.kind == SkillKind::Review);
    record_selection(app, watch, check_id, total, template_reviews, &selection, &planned);

    let mut handles = Vec::new();
    for planned_run in planned {
        let context = BatchRun {
            app: app.clone(),
            watch: watch.clone(),
            check_id: check_id.to_string(),
            template_name: template_name.clone(),
            workflow: workflow.clone(),
            steps: steps.clone(),
        };
        handles.push(tauri::async_runtime::spawn(async move { context.run(planned_run).await }));
    }
    // A failed run ends on its own; the others carry on.
    for handle in handles {
        let _ = handle.await;
    }
}

/// A run a check is about to start.
struct PlannedRun {
    candidate: Candidate,
    /// 1 for a first run at this commit, 2 for the retry after a failure.
    attempt: u32,
    run_id: String,
    /// Review only the changes since this commit, as the user asked.
    review_since: Option<String>,
}

/// The template's name, graph and steps in run order.
fn template_of(app: &AppHandle, watch: &Watch) -> Result<(String, Workflow, Vec<RunStepRequest>), String> {
    let template = app
        .state::<TemplatesFile>()
        .read()?
        .templates
        .into_iter()
        .find(|template| template.id == watch.template_id)
        .ok_or("This watch's workflow template was deleted. Choose another template for it.")?;
    let steps = templates::execution_order(&template.workflow)?
        .into_iter()
        .map(|node| RunStepRequest {
            node_id: node.id.clone(),
            skill_name: node.skill_name.clone(),
            kind: node.kind,
            input: node.input.clone(),
        })
        .collect();
    Ok((template.name, template.workflow, steps))
}

/// Asks GitHub which pull requests wait on review and picks the batch.
async fn choose(app: &AppHandle, watch: &Watch) -> Result<(usize, Selection), String> {
    let access = app.state::<Accounts>().access(watch.account_id).map_err(|_| {
        format!("@{}'s GitHub account isn't connected. Reconnect it in Skillflow so this watch can check.", watch.account_login)
    })?;
    let candidates = query::waiting_on_review(&access, &watch.repository).await?;
    let total = candidates.len();
    let history = app.state::<RunHistoryFile>().read()?;
    let active_runs = app.state::<ActiveRuns>();
    let key = |candidate: &Candidate| format!("{}#{}", watch.repository, candidate.number);
    let pick_again: Vec<u64> = watch.pick_again.iter().map(|pick| pick.number).collect();
    let selection = selection::select(
        candidates,
        watch.batch_size as usize,
        &pick_again,
        |candidate| history.pull_requests.get(&key(candidate)).cloned(),
        |candidate| history.watch_failures.get(&key(candidate)).cloned(),
        |candidate| active_runs.is_busy(&key(candidate)),
    );
    Ok((total, selection))
}

fn record_selection(
    app: &AppHandle,
    watch: &Watch,
    check_id: &str,
    total: usize,
    template_reviews: bool,
    selection: &Selection,
    planned: &[PlannedRun],
) {
    let started_numbers: Vec<u64> = planned.iter().map(|run| run.candidate.number).collect();
    saved(app.state::<WatchesFile>().update(|stored| {
        let Some(stored_watch) = stored.watches.iter_mut().find(|stored_watch| stored_watch.id == watch.id) else {
            return Ok(());
        };
        stored_watch.pick_again.retain(|pick| !started_numbers.contains(&pick.number));
        let Some(check) = stored_watch.checks.iter_mut().find(|check| check.id == check_id) else {
            return Ok(());
        };
        check.waiting_on_review = Some(total);
        check.template_reviews = template_reviews;
        check.started = planned
            .iter()
            .map(|run| StartedRun {
                number: run.candidate.number,
                title: run.candidate.title.clone(),
                url: run.candidate.url.clone(),
                run_id: run.run_id.clone(),
                state: RunState::Queued,
                started_at: None,
                error: None,
                attempt: run.attempt,
                review_since: run.review_since.clone(),
            })
            .collect();
        check.already_ran = selection
            .already_ran
            .iter()
            .map(|(candidate, run)| AlreadyRan {
                number: candidate.number,
                title: candidate.title.clone(),
                url: candidate.url.clone(),
                finished_at: run.finished_at,
                started_by: run.started_by,
                ran_at_sha: Some(run.head_sha.clone()),
                head_sha: Some(candidate.head_sha.clone()),
            })
            .collect();
        check.not_started = selection
            .busy
            .iter()
            .map(|candidate| NotStarted {
                number: candidate.number,
                title: candidate.title.clone(),
                url: candidate.url.clone(),
                reason: "Claude Code is already working on this pull request.".into(),
            })
            .collect();
        check.needs_attention = selection
            .needs_attention
            .iter()
            .map(|(candidate, failures)| NeedsAttention {
                number: candidate.number,
                title: candidate.title.clone(),
                url: candidate.url.clone(),
                head_sha: failures.head_sha.clone(),
                failures: failures.failures,
                last_failed_at: failures.last_failed_at,
                last_error: failures.last_error.clone(),
            })
            .collect();
        check.left_for_next_check = selection.left_for_next_check;
        Ok(())
    }));
    notify_changed(app);
}

/// Everything one run of a batch needs, owned so it can run on its own task.
struct BatchRun {
    app: AppHandle,
    watch: Watch,
    check_id: String,
    template_name: String,
    workflow: Workflow,
    steps: Vec<RunStepRequest>,
}

impl BatchRun {
    /// Counts a failed run toward the pull request's attempts at this commit.
    fn record_failure(&self, pull_request: &str, head_sha: &str, error: &str) {
        let recorded = history::record_watch_failure(&self.app.state::<RunHistoryFile>(), pull_request, head_sha, error, Utc::now());
        if let Err(error) = recorded {
            eprintln!("Skillflow couldn't record a failed watch run of {pull_request}: {error}");
        }
    }

    async fn run(self, planned: PlannedRun) {
        let PlannedRun { candidate, run_id, review_since, .. } = planned;
        let app = &self.app;
        let runtime = app.state::<WatchRuntime>();
        let limit = || app.state::<WatchesFile>().read().map(|stored| stored.max_parallel_runs).unwrap_or(1);
        let slot = runtime.slots.acquire(limit).await;

        let request = RunRequest {
            run_id: run_id.clone(),
            account_id: self.watch.account_id,
            repository: self.watch.repository.clone(),
            pull_number: candidate.number,
            base_ref: candidate.base_ref.clone(),
            steps: self.steps.clone(),
            review_since,
        };
        let pull_request = request.pull_request();
        let registered = runs::validate(&request)
            .and_then(|()| runs::data_dir(app))
            .and_then(|data_dir| Ok((data_dir, app.state::<ActiveRuns>().register(&run_id, &pull_request)?)));
        let (data_dir, cancel) = match registered {
            Ok(registered) => registered,
            Err(error) => {
                self.record_failure(&pull_request, &candidate.head_sha, &error);
                return self.update_run(&run_id, RunState::Failed, Some(error));
            }
        };

        self.update_run(&run_id, RunState::Running, None);
        let _ = app.emit(
            RUN_STARTED_EVENT,
            RunStarted {
                watch_id: self.watch.id.clone(),
                run_id: run_id.clone(),
                account_id: self.watch.account_id,
                repository: self.watch.repository.clone(),
                number: candidate.number,
                title: candidate.title.clone(),
                url: candidate.url.clone(),
                head_sha: candidate.head_sha.clone(),
                base_ref: candidate.base_ref.clone(),
                template_id: self.watch.template_id.clone(),
                template_name: self.template_name.clone(),
                workflow: self.workflow.clone(),
                steps: self.steps.clone(),
            },
        );
        let send = |event: RunEvent| {
            match &event {
                RunEvent::StepNeedsInput { .. } => {
                    slot.pause();
                    self.update_run(&run_id, RunState::NeedsInput, None);
                }
                RunEvent::StepResumed { .. } => {
                    slot.resume();
                    self.update_run(&run_id, RunState::Running, None);
                }
                _ => {}
            }
            let _ = app.emit(RUN_EVENT, WatchRunEvent { run_id: run_id.clone(), pull_request: pull_request.clone(), event });
        };
        let (outcome, error) = runs::execute(app, &request, &data_dir, cancel, StartedBy::Watch, &send).await;
        let state = match outcome {
            StepOutcome::Succeeded => RunState::Succeeded,
            StepOutcome::Failed => {
                self.record_failure(&pull_request, &candidate.head_sha, error.as_deref().unwrap_or("The run failed."));
                RunState::Failed
            }
            // The user stopped it, so it doesn't count as a failure.
            StepOutcome::Cancelled => RunState::Cancelled,
        };
        self.update_run(&run_id, state, error);
    }

    fn update_run(&self, run_id: &str, state: RunState, error: Option<String>) {
        update_check(&self.app, &self.watch.id, &self.check_id, |check| {
            if let Some(run) = check.started.iter_mut().find(|run| run.run_id == run_id) {
                if state == RunState::Running && run.started_at.is_none() {
                    run.started_at = Some(Utc::now());
                }
                run.state = state;
                run.error = error;
            }
        });
    }
}

fn record_check(app: &AppHandle, watch_id: &str, check: Check) {
    saved(app.state::<WatchesFile>().update(|stored| {
        if let Some(watch) = stored.watches.iter_mut().find(|watch| watch.id == watch_id) {
            watch.checks.insert(0, check);
            watch.checks.truncate(MAX_CHECKS_KEPT);
        }
        Ok(())
    }));
    notify_changed(app);
}

fn update_check(app: &AppHandle, watch_id: &str, check_id: &str, change: impl FnOnce(&mut Check)) {
    saved(app.state::<WatchesFile>().update(|stored| {
        let check = stored
            .watches
            .iter_mut()
            .find(|watch| watch.id == watch_id)
            .and_then(|watch| watch.checks.iter_mut().find(|check| check.id == check_id));
        if let Some(check) = check {
            change(check);
        }
        Ok(())
    }));
    notify_changed(app);
}

/// The history is the only place a check reports to, so failing to save it
/// can only be logged.
fn saved(result: Result<(), String>) {
    if let Err(error) = result {
        eprintln!("Skillflow couldn't save a review watch's check: {error}");
    }
}

#[cfg(test)]
mod tests;
