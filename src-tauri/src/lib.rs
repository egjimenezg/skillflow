mod environment;
mod github;
mod github_cli;
mod runs;
mod skills;

use std::collections::HashMap;
use std::sync::Mutex;

use serde_json::{json, Value};
use tauri::{AppHandle, Manager, State};

use github::GitHubAccess;
use skills::Inventory;

/// How each connected account reaches GitHub. A token never crosses the IPC
/// bridge: the webview receives only the numeric account id and sends it back
/// to address this entry, so a compromised frontend cannot read or exfiltrate it.
#[derive(Default)]
pub(crate) struct Accounts(Mutex<HashMap<u64, GitHubAccess>>);

impl Accounts {
    /// Copies out what a request needs. The lock is released before any await,
    /// so a slow GitHub call never blocks another command.
    pub(crate) fn access(&self, account_id: u64) -> Result<GitHubAccess, String> {
        let accounts = self
            .0
            .lock()
            .map_err(|_| "The account store is unavailable.".to_string())?;
        accounts
            .get(&account_id)
            .cloned()
            .ok_or_else(|| "Connect a GitHub account first.".to_string())
    }

    fn insert(&self, account_id: u64, access: GitHubAccess) -> Result<(), String> {
        self.0
            .lock()
            .map_err(|_| "The account store is unavailable.".to_string())?
            .insert(account_id, access);
        Ok(())
    }

    fn remove(&self, account_id: u64) -> Result<(), String> {
        self.0
            .lock()
            .map_err(|_| "The account store is unavailable.".to_string())?
            .remove(&account_id);
        Ok(())
    }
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
async fn connect_github_account(token: String, accounts: State<'_, Accounts>) -> Result<Value, String> {
    if token.trim().is_empty() {
        return Err("Enter a fine-grained personal access token.".into());
    }
    connect(GitHubAccess::Token(token.trim().to_string()), &accounts).await
}

/// Connects the account the GitHub CLI is logged in to. Every later call for
/// it goes through `gh`, which keeps its own credentials.
#[tauri::command]
async fn connect_github_cli_account(accounts: State<'_, Accounts>) -> Result<Value, String> {
    connect(GitHubAccess::GitHubCli, &accounts).await
}

/// Checks the account works, keeps how to reach it, and returns the account
/// with its repositories. `connectedWith` tells the webview how, never a token.
async fn connect(access: GitHubAccess, accounts: &Accounts) -> Result<Value, String> {
    let account = github::get(&access, "user").await?;
    let repositories = github::get_all(
        &access,
        "user/repos?affiliation=owner,collaborator,organization_member&visibility=all&sort=updated&direction=desc&per_page=100",
    )
    .await?;

    let account_id = account
        .get("id")
        .and_then(Value::as_u64)
        .ok_or_else(|| "GitHub returned an account without an id.".to_string())?;
    let connected_with = access.method_name();
    accounts.insert(account_id, access)?;

    Ok(json!({ "account": account, "repositories": repositories, "connectedWith": connected_with }))
}

/// Lists the skills in the user's `~/.claude/skills` and in their enabled plugins.
///
/// The directory is resolved here rather than accepted from the webview, so
/// the frontend cannot point this command at arbitrary paths on disk.
#[tauri::command]
async fn read_skill_inventory(app: AppHandle) -> Result<Inventory, String> {
    let home = app
        .path()
        .home_dir()
        .map_err(|error| format!("Could not find your home directory: {error}"))?;
    skills::read_inventory(&skills::user_skills_directory(&home), &home.join(".claude"))
}

/// Forgets a connected account and, for a token account, its token.
#[tauri::command]
fn disconnect_github_account(account_id: u64, accounts: State<'_, Accounts>) -> Result<(), String> {
    accounts.remove(account_id)
}

/// Lists every pull request in the given repositories, whoever opened it.
/// Narrowing to the account's own pull requests is a view filter in the UI.
#[tauri::command]
async fn list_pull_requests(
    account_id: u64,
    repositories: Vec<String>,
    accounts: State<'_, Accounts>,
) -> Result<Vec<Value>, String> {
    if repositories.is_empty() {
        return Err("Select at least one repository.".into());
    }
    if repositories.iter().any(|repo| !valid_repository(repo)) {
        return Err("One of the selected repositories is invalid.".into());
    }

    let access = accounts.access(account_id)?;
    let mut pull_requests = Vec::new();

    for repository in repositories {
        let path = format!("repos/{repository}/pulls?state=all&sort=updated&direction=desc&per_page=100");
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(Accounts::default())
        .manage(runs::ActiveRuns::default())
        .invoke_handler(tauri::generate_handler![
            connect_github_account,
            connect_github_cli_account,
            disconnect_github_account,
            read_skill_inventory,
            list_pull_requests,
            runs::start_workflow_run,
            runs::cancel_workflow_run,
            runs::start_finding_application,
            runs::draft_findings_review,
            runs::publish_findings_review,
            runs::push_checkout,
            runs::read_code_excerpts,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests;
