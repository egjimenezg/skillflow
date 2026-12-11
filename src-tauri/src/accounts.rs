//! Connected GitHub accounts: how each one reaches GitHub, held in memory, and
//! the list of accounts to reconnect at the next launch, saved to disk.
//!
//! Only who the account is and how it was connected is saved, never a token.
//! At launch, an account connected with the GitHub CLI reconnects through
//! `gh` as long as `gh` is still logged in as that account; one connected with
//! a pasted token waits for the token to be pasted again.

use std::collections::HashMap;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::OnceCell;

use crate::github::{self, GitHubAccess};
use crate::store::{JsonFile, Versioned};

/// How each connected account reaches GitHub. A token never crosses the IPC
/// bridge: the webview receives only the numeric account id and sends it back
/// to address this entry, so a compromised frontend cannot read or exfiltrate it.
#[derive(Default)]
pub struct Accounts(Mutex<HashMap<u64, GitHubAccess>>);

impl Accounts {
    /// Copies out what a request needs. The lock is released before any await,
    /// so a slow GitHub call never blocks another command.
    pub fn access(&self, account_id: u64) -> Result<GitHubAccess, String> {
        let accounts = self
            .0
            .lock()
            .map_err(|_| "The account store is unavailable.".to_string())?;
        accounts
            .get(&account_id)
            .cloned()
            .ok_or_else(|| "Connect a GitHub account first.".to_string())
    }

    pub fn insert(&self, account_id: u64, access: GitHubAccess) -> Result<(), String> {
        self.0
            .lock()
            .map_err(|_| "The account store is unavailable.".to_string())?
            .insert(account_id, access);
        Ok(())
    }

    pub fn remove(&self, account_id: u64) -> Result<(), String> {
        self.0
            .lock()
            .map_err(|_| "The account store is unavailable.".to_string())?
            .remove(&account_id);
        Ok(())
    }
}

/// An account to reconnect at launch.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedAccount {
    pub id: u64,
    pub login: String,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub avatar_url: String,
    /// `token` or `githubCli`, as `GitHubAccess::method_name` gives it.
    pub connected_with: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedAccounts {
    #[serde(default)]
    version: u32,
    #[serde(default)]
    pub accounts: Vec<SavedAccount>,
}

impl Versioned for SavedAccounts {
    const CURRENT: u32 = 1;
    fn version(&self) -> u32 {
        self.version
    }
    fn set_version(&mut self, version: u32) {
        self.version = version;
    }
}

pub type SavedAccountsFile = JsonFile<SavedAccounts>;

impl SavedAccount {
    pub fn from_user(user: &Value, access: &GitHubAccess) -> Option<Self> {
        Some(SavedAccount {
            id: user.get("id")?.as_u64()?,
            login: user.get("login")?.as_str()?.to_string(),
            name: user.get("name").and_then(Value::as_str).map(str::to_string),
            avatar_url: user.get("avatar_url").and_then(Value::as_str).unwrap_or_default().to_string(),
            connected_with: access.method_name().to_string(),
        })
    }
}

/// Adds the account to the list to reconnect, or updates it.
pub fn remember(file: &SavedAccountsFile, account: SavedAccount) -> Result<(), String> {
    file.update(|saved| {
        saved.accounts.retain(|existing| existing.id != account.id);
        saved.accounts.push(account);
        Ok(())
    })
}

pub fn forget(file: &SavedAccountsFile, account_id: u64) -> Result<(), String> {
    file.update(|saved| {
        saved.accounts.retain(|existing| existing.id != account_id);
        Ok(())
    })
}

/// What the webview shows for a saved account after launch.
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "status", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum RestoredAccount {
    /// Same shape as a fresh connection's response.
    Connected { account: Value, repositories: Vec<Value>, connected_with: String },
    NeedsReconnecting { account: SavedAccount, reason: String },
}

/// The launch's reconnection, done once and shared by the webview and the
/// review watch scheduler, whichever asks first.
#[derive(Default)]
pub struct Restoration(OnceCell<Vec<RestoredAccount>>);

impl Restoration {
    pub async fn get(&self, saved: &SavedAccountsFile, accounts: &Accounts) -> Vec<RestoredAccount> {
        self.0.get_or_init(|| restore(saved, accounts)).await.clone()
    }
}

async fn restore(saved: &SavedAccountsFile, accounts: &Accounts) -> Vec<RestoredAccount> {
    let saved_accounts = match saved.read() {
        Ok(saved) => saved.accounts,
        Err(_) => return Vec::new(),
    };
    let mut restored = Vec::new();
    for account in saved_accounts {
        restored.push(match account.connected_with.as_str() {
            "githubCli" => reconnect_with_github_cli(account, accounts).await,
            _ => RestoredAccount::NeedsReconnecting {
                reason: "Skillflow never saves tokens. Paste this account's token again to reconnect it.".into(),
                account,
            },
        });
    }
    restored
}

async fn reconnect_with_github_cli(account: SavedAccount, accounts: &Accounts) -> RestoredAccount {
    let needs_reconnecting = |account: SavedAccount, reason: String| RestoredAccount::NeedsReconnecting { account, reason };
    let access = GitHubAccess::GitHubCli;
    let user = match github::get(&access, "user").await {
        Ok(user) => user,
        Err(error) => return needs_reconnecting(account, error),
    };
    let logged_in_as = user.get("login").and_then(Value::as_str).unwrap_or("another account").to_string();
    if user.get("id").and_then(Value::as_u64) != Some(account.id) {
        let reason = format!(
            "The GitHub CLI is logged in as @{logged_in_as}, not @{}. Switch with `gh auth switch --user {}`, \
             or log in with `gh auth login`, then connect again.",
            account.login, account.login
        );
        return needs_reconnecting(account, reason);
    }
    match connection(access, accounts).await {
        Ok(connected) => connected,
        Err(error) => needs_reconnecting(account, error),
    }
}

/// Checks the account works, keeps how to reach it, and returns the account
/// with its repositories. `connectedWith` tells the webview how, never a token.
pub async fn connection(access: GitHubAccess, accounts: &Accounts) -> Result<RestoredAccount, String> {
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
    let connected_with = access.method_name().to_string();
    accounts.insert(account_id, access)?;
    Ok(RestoredAccount::Connected { account, repositories, connected_with })
}

impl RestoredAccount {
    /// The response of a connect command.
    pub fn into_response(self) -> Value {
        match self {
            RestoredAccount::Connected { account, repositories, connected_with } => {
                json!({ "account": account, "repositories": repositories, "connectedWith": connected_with })
            }
            RestoredAccount::NeedsReconnecting { account, reason } => json!({ "account": account, "reason": reason }),
        }
    }
}
