mod accounts;
mod environment;
mod github;
mod github_cli;
mod runs;
mod saved_work;
mod skills;
mod store;
mod templates;
mod watches;

use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use chrono::Utc;
use serde_json::Value;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;

use accounts::{Accounts, Restoration, RestoredAccount, SavedAccount, SavedAccountsFile};
use github::GitHubAccess;
use runs::history::RunHistoryFile;
use saved_work::SavedWorkDatabase;
use skills::folders::SkillFoldersFile;
use skills::Inventory;
use templates::TemplatesFile;
use watches::{WatchRuntime, WatchesFile};

/// A new id for something Skillflow creates, such as a watch or a run it
/// starts. Fits `runs::valid_identifier`.
pub(crate) fn new_id() -> String {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let nanos = SystemTime::now().duration_since(UNIX_EPOCH).map(|elapsed| elapsed.as_nanos()).unwrap_or_default();
    format!("{nanos:x}-{:x}-{:x}", std::process::id(), COUNTER.fetch_add(1, Ordering::Relaxed))
}

pub(crate) fn valid_repository(repository: &str) -> bool {
    let mut parts = repository.split('/');
    // `.` and `..` are RFC 3986 dot segments: a URL parser resolves them away,
    // letting such a name escape the `/repos/{owner}/{repo}` path it belongs in.
    let valid_segment = |value: &str| {
        !value.is_empty()
            && value != "."
            && value != ".."
            && value
                .chars()
                .all(|character| character.is_ascii_alphanumeric() || "-_.".contains(character))
    };
    matches!((parts.next(), parts.next(), parts.next()), (Some(owner), Some(repo), None) if valid_segment(owner) && valid_segment(repo))
}

#[tauri::command]
async fn connect_github_account(
    token: String,
    accounts: State<'_, Accounts>,
    saved: State<'_, SavedAccountsFile>,
) -> Result<Value, String> {
    if token.trim().is_empty() {
        return Err("Enter a fine-grained personal access token.".into());
    }
    connect(GitHubAccess::Token(token.trim().to_string()), &accounts, &saved).await
}

/// Connects the account the GitHub CLI is logged in to. Every later call for
/// it goes through `gh`, which keeps its own credentials.
#[tauri::command]
async fn connect_github_cli_account(accounts: State<'_, Accounts>, saved: State<'_, SavedAccountsFile>) -> Result<Value, String> {
    connect(GitHubAccess::GitHubCli, &accounts, &saved).await
}

/// Checks the account works, keeps how to reach it, saves who it is (never a
/// token) to reconnect at the next launch, and returns it with its repositories.
async fn connect(access: GitHubAccess, accounts: &Accounts, saved: &SavedAccountsFile) -> Result<Value, String> {
    let method = access.clone();
    let connected = accounts::connection(access, accounts).await?;
    if let RestoredAccount::Connected { account, .. } = &connected {
        if let Some(account) = SavedAccount::from_user(account, &method) {
            accounts::remember(saved, account)?;
        }
    }
    Ok(connected.into_response())
}

/// The accounts saved at earlier launches: connected again when the GitHub
/// CLI still has their login, or marked as needing to be reconnected.
#[tauri::command]
async fn restore_github_accounts(
    restoration: State<'_, Restoration>,
    saved: State<'_, SavedAccountsFile>,
    accounts: State<'_, Accounts>,
) -> Result<Vec<RestoredAccount>, String> {
    saved.read()?;
    Ok(restoration.get(&saved, &accounts).await)
}

/// Lists the skills in the user's `~/.claude/skills`, in their enabled
/// plugins and in the skill folders they added.
///
/// The directories are resolved here rather than accepted from the webview, so
/// the frontend cannot point this command at arbitrary paths on disk.
#[tauri::command]
async fn read_skill_inventory(app: AppHandle, folders: State<'_, SkillFoldersFile>) -> Result<Inventory, String> {
    skill_inventory(&app, &folders)
}

/// Asks for a skill folder with the system's folder picker and adds it. The
/// picker opens here, not in the webview, so the webview never names a path
/// to read. `None` when the picker is cancelled.
#[tauri::command]
async fn add_skill_folder(app: AppHandle, folders: State<'_, SkillFoldersFile>) -> Result<Option<Inventory>, String> {
    let home = home_dir(&app)?;
    let (picked_sender, picked) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title("Add a skill folder")
        .set_directory(&home)
        .pick_folder(move |folder| {
            let _ = picked_sender.send(folder);
        });
    let Some(folder) = picked.await.map_err(|_| "The folder picker closed without an answer.".to_string())? else {
        return Ok(None);
    };
    let folder = folder.into_path().map_err(|error| format!("Skillflow can't use that folder: {error}"))?;
    skills::folders::add(
        &folders,
        &folder,
        &skills::user_skills_directory(&home),
        &skills::enabled_plugin_names(&home.join(".claude")),
    )?;
    skill_inventory(&app, &folders).map(Some)
}

/// Stops listing and running the skills of an added folder. The folder
/// itself stays as it is.
#[tauri::command]
async fn remove_skill_folder(path: String, app: AppHandle, folders: State<'_, SkillFoldersFile>) -> Result<Inventory, String> {
    skills::folders::remove(&folders, &runs::data_dir(&app)?, &path)?;
    skill_inventory(&app, &folders)
}

fn home_dir(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    app.path()
        .home_dir()
        .map_err(|error| format!("Could not find your home directory: {error}"))
}

/// A skill folders file that can't be read is reported with the inventory,
/// which still lists every other skill.
fn skill_inventory(app: &AppHandle, folders: &SkillFoldersFile) -> Result<Inventory, String> {
    let home = home_dir(app)?;
    let (added, problem) = match folders.read() {
        Ok(stored) => (stored.folders, None),
        Err(problem) => (Vec::new(), Some(problem)),
    };
    let mut inventory = skills::read_inventory(&skills::user_skills_directory(&home), &home.join(".claude"), added)?;
    inventory.problems.extend(problem);
    Ok(inventory)
}

/// Forgets a connected account: its token, if it has one, and that it should
/// reconnect at the next launch. Watches that use it stay, and say so.
#[tauri::command]
fn disconnect_github_account(
    account_id: u64,
    accounts: State<'_, Accounts>,
    saved: State<'_, SavedAccountsFile>,
) -> Result<(), String> {
    accounts.remove(account_id)?;
    accounts::forget(&saved, account_id)
}

/// Lists the open pull requests, drafts included, in the given repositories,
/// whoever opened them. Narrowing to the account's own pull requests, or to
/// those waiting on its review, is a view filter in the UI.
#[tauri::command]
async fn list_pull_requests(
    account_id: u64,
    repositories: Vec<String>,
    accounts: State<'_, Accounts>,
) -> Result<Vec<Value>, String> {
    validate_repositories(&repositories)?;
    let access = accounts.access(account_id)?;
    let mut pull_requests = Vec::new();

    for repository in repositories {
        let path = format!("repos/{repository}/pulls?state=open&sort=updated&direction=desc&per_page=100");
        for mut pull_request in github::get_all(&access, &path).await? {
            if let Some(object) = pull_request.as_object_mut() {
                object.insert("repository_full_name".into(), Value::String(repository.clone()));
            }
            pull_requests.push(pull_request);
        }
    }

    pull_requests.sort_by(|left, right| {
        right
            .get("updated_at")
            .and_then(Value::as_str)
            .cmp(&left.get("updated_at").and_then(Value::as_str))
    });

    Ok(pull_requests)
}

/// The open pull requests in the given repositories that wait on the
/// account's review, asked of it directly or of one of its teams, as
/// `owner/name#number`. The same GitHub search a review watch makes.
#[tauri::command]
async fn list_review_requests(
    account_id: u64,
    repositories: Vec<String>,
    accounts: State<'_, Accounts>,
) -> Result<Vec<String>, String> {
    validate_repositories(&repositories)?;
    let access = accounts.access(account_id)?;
    watches::query::waiting_on_review_in(&access, &repositories).await
}

fn validate_repositories(repositories: &[String]) -> Result<(), String> {
    if repositories.is_empty() {
        return Err("Select at least one repository.".into());
    }
    if repositories.iter().any(|repo| !valid_repository(repo)) {
        return Err("One of the selected repositories is invalid.".into());
    }
    Ok(())
}

/// One pull request, in the same shape as `list_pull_requests` gives it, such
/// as one a review watch ran on, so its workspace can open.
#[tauri::command]
async fn read_pull_request(
    account_id: u64,
    repository: String,
    number: u64,
    accounts: State<'_, Accounts>,
) -> Result<Value, String> {
    if !valid_repository(&repository) {
        return Err("This pull request's repository name is invalid.".into());
    }
    let access = accounts.access(account_id)?;
    let mut pull_request = github::get(&access, &format!("repos/{repository}/pulls/{number}"))
        .await
        .map_err(|error| format!("Couldn't read {repository}#{number}: {error}"))?;
    if let Some(object) = pull_request.as_object_mut() {
        object.insert("repository_full_name".into(), Value::String(repository));
    }
    Ok(pull_request)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(Accounts::default())
        .manage(Restoration::default())
        .manage(runs::ActiveRuns::default())
        .manage(runs::questions::Answers::default())
        .manage(WatchRuntime::default())
        .setup(|app| {
            let data_dir = runs::data_dir(app.handle())?;
            app.manage(SavedAccountsFile::load(data_dir.join("accounts.json")));
            app.manage(TemplatesFile::load(data_dir.join("templates.json")));
            app.manage(RunHistoryFile::load(data_dir.join("run-history.json")));
            app.manage(SkillFoldersFile::load(data_dir.join("skill-folders.json")));
            app.manage(SavedWorkDatabase::open(&data_dir.join("skillflow.db")));
            let watches = WatchesFile::load(data_dir.join("watches.json"));
            watches::interrupt_unfinished(&watches, Utc::now());
            app.manage(watches);
            watches::scheduler::spawn(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            connect_github_account,
            connect_github_cli_account,
            disconnect_github_account,
            restore_github_accounts,
            saved_work::read_saved_work,
            saved_work::save_pull_request_workflow,
            saved_work::save_workflow_run,
            saved_work::save_checker_choice,
            saved_work::save_selected_repositories,
            read_skill_inventory,
            add_skill_folder,
            remove_skill_folder,
            list_pull_requests,
            list_review_requests,
            read_pull_request,
            runs::start_workflow_run,
            runs::cancel_workflow_run,
            runs::answer_step,
            runs::double_check_finding,
            runs::explain_finding,
            runs::list_double_check_agents,
            runs::list_completed_runs,
            runs::changes_since_run,
            runs::start_finding_application,
            runs::draft_findings_review,
            runs::publish_findings_review,
            runs::push_checkout,
            runs::read_code_excerpts,
            templates::list_workflow_templates,
            templates::save_workflow_template,
            templates::delete_workflow_template,
            watches::list_watches,
            watches::save_watch,
            watches::set_watch_enabled,
            watches::delete_watch,
            watches::check_watch_now,
            watches::set_pick_again,
            watches::set_watch_run_limit,
            watches::watch_screen_ready,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests;
