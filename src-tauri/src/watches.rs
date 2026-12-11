//! Review watches: for a repository, regularly find the open pull requests
//! waiting on the account's review and run a workflow template on some of them.
//!
//! The scheduler runs in Rust (`scheduler`), so checks keep their times when
//! the window is hidden or reloads, and starts runs through the same runner as
//! the workspace's "Run workflow" (`runs::execute`). A watch only reads from
//! GitHub and runs skills locally: it never publishes, applies or pushes
//! anything, and its findings wait for the user to triage them as usual.
//!
//! Watches, with their recent checks, are saved in `watches.json` in the app's
//! data folder (`Watches`, mirrored by `Watch` in `src/lib/tauri/types.ts`).

mod check;
pub mod query;
mod schedule;
pub mod scheduler;
mod selection;

use std::collections::HashSet;
use std::sync::Mutex;

use chrono::{DateTime, Local, Utc};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::accounts::SavedAccountsFile;
use crate::runs::history::StartedBy;
use crate::runs::SkillKind;
use crate::store::{JsonFile, Versioned};
use crate::templates::{TemplateView, TemplatesFile};
use crate::valid_repository;
pub use check::RunSlots;
pub use schedule::{Schedule, Trigger};

const MAX_CHECKS_KEPT: usize = 20;
const MAX_BATCH_SIZE: u32 = 50;
const MAX_PARALLEL_RUNS: usize = 10;
const DEFAULT_PARALLEL_RUNS: usize = 3;

/// Tells the webview to read the watches again.
pub const CHANGED_EVENT: &str = "watches-changed";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Watch {
    pub id: String,
    pub account_id: u64,
    /// Kept so the watch stays readable while its account isn't connected.
    pub account_login: String,
    pub repository: String,
    pub enabled: bool,
    #[serde(deserialize_with = "schedule::read")]
    pub schedule: Schedule,
    pub template_id: String,
    /// The most runs one check starts.
    pub batch_size: u32,
    /// Pull requests the user asked to pick again at the next check, even
    /// though they already finished a workflow, each with how to review it.
    #[serde(default, deserialize_with = "read_pick_again")]
    pub pick_again: Vec<PickAgain>,
    /// The latest scheduled time a check was made for (see `schedule`).
    #[serde(default)]
    pub last_handled_slot: Option<DateTime<Utc>>,
    /// Newest first.
    #[serde(default)]
    pub checks: Vec<Check>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PickAgain {
    pub number: u64,
    /// Review only the changes since this commit, the one the previous run
    /// finished at. `None` runs the whole workflow again, as a fresh review.
    #[serde(default)]
    pub review_since: Option<String>,
}

/// Before version 3, a pick was only the pull request's number.
fn read_pick_again<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<Vec<PickAgain>, D::Error> {
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Saved {
        Number(u64),
        Pick(PickAgain),
    }
    Ok(Vec::<Saved>::deserialize(deserializer)?
        .into_iter()
        .map(|saved| match saved {
            Saved::Number(number) => PickAgain { number, review_since: None },
            Saved::Pick(pick) => pick,
        })
        .collect())
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Check {
    pub id: String,
    pub trigger: Trigger,
    pub started_at: DateTime<Utc>,
    /// Once every run it started has ended.
    pub finished_at: Option<DateTime<Utc>>,
    /// Why the check failed, as GitHub, `gh` or Skillflow reported it.
    pub error: Option<String>,
    /// How many pull requests waited on review, once GitHub answered.
    pub waiting_on_review: Option<usize>,
    pub started: Vec<StartedRun>,
    pub already_ran: Vec<AlreadyRan>,
    pub not_started: Vec<NotStarted>,
    /// Failed at their current commit as often as a watch retries, so they
    /// wait for the user. Since version 2.
    #[serde(default)]
    pub needs_attention: Vec<NeedsAttention>,
    pub left_for_next_check: usize,
    /// Whether the template this check ran has a review step, so a pull
    /// request that already ran and got new commits since can be reviewed
    /// again. Since version 3.
    #[serde(default)]
    pub template_reviews: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RunState {
    /// Waiting for one of the app's parallel run slots.
    Queued,
    Running,
    /// A step asked the user something; the run has given up its slot until
    /// they answer in the pull request's workspace. Since version 4.
    NeedsInput,
    Succeeded,
    Failed,
    Cancelled,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartedRun {
    pub number: u64,
    pub title: String,
    pub url: String,
    pub run_id: String,
    pub state: RunState,
    pub started_at: Option<DateTime<Utc>>,
    pub error: Option<String>,
    /// 1 for a first run at this commit, 2 for the retry after a failure.
    #[serde(default = "first_attempt")]
    pub attempt: u32,
    /// Set when the user asked to review only the changes since this
    /// commit. Since version 3.
    #[serde(default)]
    pub review_since: Option<String>,
}

fn first_attempt() -> u32 {
    1
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NeedsAttention {
    pub number: u64,
    pub title: String,
    pub url: String,
    pub head_sha: String,
    pub failures: u32,
    pub last_failed_at: DateTime<Utc>,
    /// Exactly as reported.
    pub last_error: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AlreadyRan {
    pub number: u64,
    pub title: String,
    pub url: String,
    pub finished_at: DateTime<Utc>,
    pub started_by: StartedBy,
    /// The commit that run finished at. Since version 3.
    #[serde(default)]
    pub ran_at_sha: Option<String>,
    /// The pull request's head commit at this check: when it isn't
    /// `ran_at_sha`, the pull request changed since. Since version 3.
    #[serde(default)]
    pub head_sha: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotStarted {
    pub number: u64,
    pub title: String,
    pub url: String,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Watches {
    #[serde(default)]
    version: u32,
    /// How many runs all watches together keep going at once.
    #[serde(default = "default_parallel_runs")]
    pub max_parallel_runs: usize,
    #[serde(default)]
    pub watches: Vec<Watch>,
}

/// Version 2 added schedule kinds (`Schedule`); version 1 files are read as
/// daily schedules, or "Check now" only when they had no days. Version 3
/// added the commits of pull requests that already ran, whether a check's
/// template reviews, and second reviews of only the new commits (picks were
/// only numbers before). Version 4 added runs waiting for the user's answer.
fn default_parallel_runs() -> usize {
    DEFAULT_PARALLEL_RUNS
}

impl Default for Watches {
    fn default() -> Self {
        Watches { version: 0, max_parallel_runs: DEFAULT_PARALLEL_RUNS, watches: Vec::new() }
    }
}

impl Versioned for Watches {
    const CURRENT: u32 = 4;
    fn version(&self) -> u32 {
        self.version
    }
    fn set_version(&mut self, version: u32) {
        self.version = version;
    }
}

pub type WatchesFile = JsonFile<Watches>;

/// What runs in memory alongside the saved watches.
#[derive(Default)]
pub struct WatchRuntime {
    /// Watches with a check under way.
    checking: Mutex<HashSet<String>>,
    /// Set once the webview listens for watch runs, so none starts unseen.
    screen_ready: tokio::sync::watch::Sender<bool>,
    pub slots: RunSlots,
}

impl WatchRuntime {
    fn is_checking(&self, watch_id: &str) -> bool {
        self.checking.lock().map(|checking| checking.contains(watch_id)).unwrap_or(false)
    }
}

/// A check left unfinished when Skillflow closed can't be resumed: its runs
/// stopped with the app. Called once at launch.
pub fn interrupt_unfinished(file: &WatchesFile, now: DateTime<Utc>) {
    let unfinished = file
        .read()
        .map(|watches| watches.watches.iter().flat_map(|watch| &watch.checks).any(|check| check.finished_at.is_none()))
        .unwrap_or(false);
    if !unfinished {
        return;
    }
    let _ = file.update(|watches| {
        for check in watches.watches.iter_mut().flat_map(|watch| watch.checks.iter_mut()) {
            if check.finished_at.is_some() {
                continue;
            }
            check.finished_at = Some(now);
            for run in check.started.iter_mut() {
                run.error = match run.state {
                    RunState::Queued | RunState::Running => Some("Skillflow closed before this run finished.".into()),
                    RunState::NeedsInput => Some("Skillflow closed while this run was waiting for your answer.".into()),
                    _ => continue,
                };
                run.state = RunState::Failed;
            }
        }
        Ok(())
    });
}

/// A watch as the webview shows it.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchView {
    #[serde(flatten)]
    pub watch: Watch,
    pub next_check: Option<DateTime<Utc>>,
    pub checking: bool,
    /// `None` when the template was deleted.
    pub template_name: Option<String>,
    /// The most one check can cost: the batch size times the template's worst case.
    pub worst_case_cost_usd: Option<f64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchesView {
    pub max_parallel_runs: usize,
    pub watches: Vec<WatchView>,
}

fn view(app: &AppHandle) -> Result<WatchesView, String> {
    let watches = app.state::<WatchesFile>().read()?;
    let templates = app.state::<TemplatesFile>().read().map(|stored| stored.templates).unwrap_or_default();
    let runtime = app.state::<WatchRuntime>();
    let now = Local::now();
    Ok(WatchesView {
        max_parallel_runs: watches.max_parallel_runs,
        watches: watches
            .watches
            .into_iter()
            .map(|watch| {
                let template = templates.iter().find(|template| template.id == watch.template_id).cloned().map(TemplateView::of);
                WatchView {
                    next_check: if watch.enabled { watch.schedule.next_slot(&now) } else { None },
                    checking: runtime.is_checking(&watch.id),
                    template_name: template.as_ref().map(|view| view.template.name.clone()),
                    worst_case_cost_usd: template.map(|view| view.worst_case_cost_usd * f64::from(watch.batch_size)),
                    watch,
                }
            })
            .collect(),
    })
}

pub fn notify_changed(app: &AppHandle) {
    let _ = app.emit(CHANGED_EVENT, ());
}

#[tauri::command]
pub fn list_watches(app: AppHandle) -> Result<WatchesView, String> {
    view(&app)
}

/// What the webview sends to create a watch (no id) or change one.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchDraft {
    #[serde(default)]
    pub id: Option<String>,
    pub account_id: u64,
    pub repository: String,
    pub enabled: bool,
    pub schedule: Schedule,
    pub template_id: String,
    pub batch_size: u32,
}

#[tauri::command]
pub fn save_watch(
    app: AppHandle,
    draft: WatchDraft,
    saved_accounts: State<'_, SavedAccountsFile>,
    templates: State<'_, TemplatesFile>,
    watches: State<'_, WatchesFile>,
) -> Result<(), String> {
    if !valid_repository(&draft.repository) {
        return Err("Choose a repository to watch.".into());
    }
    draft.schedule.validate()?;
    if !(1..=MAX_BATCH_SIZE).contains(&draft.batch_size) {
        return Err(format!("The batch size must be between 1 and {MAX_BATCH_SIZE}."));
    }
    let account_login = saved_accounts
        .read()?
        .accounts
        .into_iter()
        .find(|account| account.id == draft.account_id)
        .map(|account| account.login)
        .ok_or("Connect this watch's GitHub account first.")?;
    if !templates.read()?.templates.iter().any(|template| template.id == draft.template_id) {
        return Err("Choose a workflow template for the watch to run.".into());
    }

    // A new or changed schedule starts from now: it never makes up for the past.
    let starting_slot = draft.schedule.latest_slot(&Local::now());
    watches.update(|stored| {
        let existing = draft.id.as_ref().and_then(|id| stored.watches.iter_mut().find(|watch| &watch.id == id));
        match existing {
            Some(watch) => {
                if watch.schedule != draft.schedule || (draft.enabled && !watch.enabled) {
                    watch.last_handled_slot = starting_slot;
                }
                watch.account_id = draft.account_id;
                watch.account_login = account_login;
                watch.repository = draft.repository.clone();
                watch.enabled = draft.enabled;
                watch.schedule = draft.schedule.clone();
                watch.template_id = draft.template_id.clone();
                watch.batch_size = draft.batch_size;
            }
            None if draft.id.is_some() => return Err("That watch no longer exists.".into()),
            None => stored.watches.push(Watch {
                id: crate::new_id(),
                account_id: draft.account_id,
                account_login,
                repository: draft.repository.clone(),
                enabled: draft.enabled,
                schedule: draft.schedule.clone(),
                template_id: draft.template_id.clone(),
                batch_size: draft.batch_size,
                pick_again: Vec::new(),
                last_handled_slot: starting_slot,
                checks: Vec::new(),
            }),
        }
        Ok(())
    })?;
    notify_changed(&app);
    Ok(())
}

#[tauri::command]
pub fn set_watch_enabled(app: AppHandle, watch_id: String, enabled: bool, watches: State<'_, WatchesFile>) -> Result<(), String> {
    let now = Local::now();
    watches.update(|stored| {
        let watch = find(&mut stored.watches, &watch_id)?;
        if enabled && !watch.enabled {
            watch.last_handled_slot = watch.schedule.latest_slot(&now);
        }
        watch.enabled = enabled;
        Ok(())
    })?;
    notify_changed(&app);
    Ok(())
}

#[tauri::command]
pub fn delete_watch(
    app: AppHandle,
    watch_id: String,
    runtime: State<'_, WatchRuntime>,
    watches: State<'_, WatchesFile>,
) -> Result<(), String> {
    if runtime.is_checking(&watch_id) {
        return Err("This watch is checking right now. Wait for its runs to finish, then delete it.".into());
    }
    watches.update(|stored| {
        stored.watches.retain(|watch| watch.id != watch_id);
        Ok(())
    })?;
    notify_changed(&app);
    Ok(())
}

/// Starts a check now, outside the schedule. Returns once it is under way.
#[tauri::command]
pub fn check_watch_now(app: AppHandle, watch_id: String) -> Result<(), String> {
    check::start(&app, &watch_id, Trigger::Manual)
}

/// Picks a pull request that already finished a workflow again at the next
/// check (`pick: true`), or stops that. With `review_since`, its review steps
/// look only at the changes since that commit; that needs a template with a
/// review step.
#[tauri::command]
pub fn set_pick_again(
    app: AppHandle,
    watch_id: String,
    number: u64,
    pick: bool,
    review_since: Option<String>,
    watches: State<'_, WatchesFile>,
    templates: State<'_, TemplatesFile>,
) -> Result<(), String> {
    let review_since = review_since.filter(|_| pick);
    if let Some(since) = review_since.as_deref() {
        if !crate::runs::valid_commit(since) {
            return Err("The commit to review the changes since is invalid.".into());
        }
        let template_id = watches.read()?.watches.into_iter().find(|watch| watch.id == watch_id).map(|watch| watch.template_id);
        let reviews = templates
            .read()?
            .templates
            .iter()
            .find(|template| Some(&template.id) == template_id.as_ref())
            .is_some_and(|template| template.workflow.nodes.values().any(|node| node.kind == SkillKind::Review));
        if !reviews {
            return Err("This watch's workflow has no review skill, so there's nothing to review again.".into());
        }
    }
    watches.update(|stored| {
        let watch = find(&mut stored.watches, &watch_id)?;
        watch.pick_again.retain(|picked| picked.number != number);
        if pick {
            watch.pick_again.push(PickAgain { number, review_since });
        }
        Ok(())
    })?;
    notify_changed(&app);
    Ok(())
}

#[tauri::command]
pub fn set_watch_run_limit(
    app: AppHandle,
    limit: usize,
    runtime: State<'_, WatchRuntime>,
    watches: State<'_, WatchesFile>,
) -> Result<(), String> {
    if !(1..=MAX_PARALLEL_RUNS).contains(&limit) {
        return Err(format!("Watches can run between 1 and {MAX_PARALLEL_RUNS} pull requests at once."));
    }
    watches.update(|stored| {
        stored.max_parallel_runs = limit;
        Ok(())
    })?;
    runtime.slots.limit_changed();
    notify_changed(&app);
    Ok(())
}

/// The webview calls this once it listens for watch runs. Until then, no
/// scheduled check starts.
#[tauri::command]
pub fn watch_screen_ready(runtime: State<'_, WatchRuntime>) {
    runtime.screen_ready.send_replace(true);
}

fn find<'a>(watches: &'a mut [Watch], watch_id: &str) -> Result<&'a mut Watch, String> {
    watches.iter_mut().find(|watch| watch.id == watch_id).ok_or_else(|| "That watch no longer exists.".to_string())
}

#[cfg(test)]
mod tests;
