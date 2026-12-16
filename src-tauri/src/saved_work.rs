//! The user's work that survives a restart, in a SQLite database
//! (`skillflow.db`) in the app's data folder: each pull request's workflow and
//! its latest run with the findings and their triage, the last double-check
//! choice, and the repositories selected for each account.
//!
//! Settings that are small and rarely change stay JSON files (`store.rs`). A
//! run is large and changes every second while it goes, so it has a row of its
//! own instead of a file holding every run.
//!
//! The webview owns what a workflow graph and a run look like
//! (`src/features/workflows/types.ts`, `src/features/workflow-runs/types.ts`),
//! so both are kept as the JSON it sends. `FORMAT` covers that JSON too: raise
//! it, and convert the rows, when its shape changes.
//!
//! Like the JSON files, a database that can't be read is never overwritten:
//! every save is refused with the reason, so the user can fix or move it.

use std::collections::BTreeMap;
use std::path::Path;
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;

use chrono::{SecondsFormat, Utc};
use rusqlite::{params, Connection, OptionalExtension};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::State;

use crate::runs::checkers::{self, Checker};
use crate::runs::ActiveRuns;
use crate::valid_repository;

/// The format this build writes, kept in the database's `user_version`.
const FORMAT: u32 = 1;

const CHECKER: &str = "checker";
const DIAGRAM_CHECKER: &str = "diagram_checker";

/// What an agent choice is for: each is remembered on its own, so drawing
/// can use a lighter model than double-checking.
#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ChoiceFor {
    DoubleCheck,
    Diagram,
}

impl ChoiceFor {
    fn preference(self) -> &'static str {
        match self {
            ChoiceFor::DoubleCheck => CHECKER,
            ChoiceFor::Diagram => DIAGRAM_CHECKER,
        }
    }
}

const TABLES: &str = "
    CREATE TABLE workflows (
        pull_request TEXT PRIMARY KEY,
        graph TEXT NOT NULL,
        template_id TEXT,
        saved_at TEXT NOT NULL
    );
    CREATE TABLE runs (
        pull_request TEXT PRIMARY KEY,
        run TEXT NOT NULL,
        saved_at TEXT NOT NULL
    );
    CREATE TABLE selected_repositories (
        account_id INTEGER PRIMARY KEY,
        repositories TEXT NOT NULL
    );
    CREATE TABLE preferences (
        name TEXT PRIMARY KEY,
        value TEXT NOT NULL
    );
";

/// The open database, or why it couldn't be opened.
pub struct SavedWorkDatabase(Result<Mutex<Connection>, String>);

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedWorkflow {
    pub graph: Value,
    /// The template it was last copied from or saved as.
    pub template_id: Option<String>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedRun {
    pub run: Value,
    /// The last sign of life of a run that Skillflow closed on.
    pub saved_at: String,
}

/// Everything saved (`SavedWork` in `src/lib/tauri/types.ts`). Workflows and
/// runs are by pull request, as `owner/name#number`.
#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedWork {
    pub workflows: BTreeMap<String, SavedWorkflow>,
    pub runs: BTreeMap<String, SavedRun>,
    pub checker: Option<Checker>,
    /// Who draws the diagram explaining a finding.
    pub diagram_checker: Option<Checker>,
    /// By account id.
    pub selected_repositories: BTreeMap<i64, Vec<String>>,
}

/// What the webview starts from.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedWorkAtLaunch {
    #[serde(flatten)]
    work: SavedWork,
    /// The runs, applications and double-checks still going. Empty at launch,
    /// but not when only the window was reloaded.
    active_ids: Vec<String>,
}

impl SavedWorkDatabase {
    /// Opens the database, creating it when there is none yet.
    pub fn open(path: &Path) -> Self {
        SavedWorkDatabase(connect(path).map(Mutex::new))
    }

    fn connection(&self) -> Result<MutexGuard<'_, Connection>, String> {
        self.0
            .as_ref()
            .map_err(Clone::clone)?
            .lock()
            .map_err(|_| "Skillflow's saved work is unavailable.".to_string())
    }

    pub fn read(&self) -> Result<SavedWork, String> {
        let connection = self.connection()?;
        let mut work = SavedWork::default();

        let mut workflows = connection.prepare("SELECT pull_request, graph, template_id FROM workflows").map_err(unreadable)?;
        let rows = workflows
            .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get(2)?)))
            .map_err(unreadable)?;
        for row in rows {
            let (pull_request, graph, template_id) = row.map_err(unreadable)?;
            let graph = parse(&graph, &format!("the workflow of {pull_request}"))?;
            work.workflows.insert(pull_request, SavedWorkflow { graph, template_id });
        }

        let mut runs = connection.prepare("SELECT pull_request, run, saved_at FROM runs").map_err(unreadable)?;
        let rows = runs
            .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get(2)?)))
            .map_err(unreadable)?;
        for row in rows {
            let (pull_request, run, saved_at) = row.map_err(unreadable)?;
            let run = parse(&run, &format!("the run of {pull_request}"))?;
            work.runs.insert(pull_request, SavedRun { run, saved_at });
        }

        let mut selections = connection.prepare("SELECT account_id, repositories FROM selected_repositories").map_err(unreadable)?;
        let rows = selections
            .query_map([], |row| Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?)))
            .map_err(unreadable)?;
        for row in rows {
            let (account_id, repositories) = row.map_err(unreadable)?;
            work.selected_repositories.insert(account_id, parse(&repositories, "the selected repositories")?);
        }

        let preference = |name: &str, what: &str| -> Result<Option<Checker>, String> {
            let value: Option<String> = connection
                .query_row("SELECT value FROM preferences WHERE name = ?1", [name], |row| row.get(0))
                .optional()
                .map_err(unreadable)?;
            value.map(|value| parse(&value, what)).transpose()
        };
        work.checker = preference(CHECKER, "the double-check choice")?;
        work.diagram_checker = preference(DIAGRAM_CHECKER, "the choice of who draws diagrams")?;
        Ok(work)
    }

    /// Saves a pull request's workflow, or forgets it once it has no steps.
    pub fn save_workflow(&self, pull_request: &str, workflow: &SavedWorkflow) -> Result<(), String> {
        validate_pull_request(pull_request)?;
        let nodes = workflow.graph.get("nodes").and_then(Value::as_object).ok_or("This workflow can't be saved: it has no steps list.")?;
        let connection = self.connection()?;
        if nodes.is_empty() {
            connection.execute("DELETE FROM workflows WHERE pull_request = ?1", [pull_request]).map_err(unsaved)?;
            return Ok(());
        }
        connection
            .execute(
                "INSERT OR REPLACE INTO workflows (pull_request, graph, template_id, saved_at) VALUES (?1, ?2, ?3, ?4)",
                params![pull_request, workflow.graph.to_string(), workflow.template_id, now()],
            )
            .map_err(unsaved)?;
        Ok(())
    }

    /// Saves a pull request's latest run in place of the one before it.
    pub fn save_run(&self, pull_request: &str, run: &Value) -> Result<(), String> {
        validate_pull_request(pull_request)?;
        if !run.is_object() {
            return Err("This run can't be saved: it isn't a run.".into());
        }
        self.connection()?
            .execute(
                "INSERT OR REPLACE INTO runs (pull_request, run, saved_at) VALUES (?1, ?2, ?3)",
                params![pull_request, run.to_string(), now()],
            )
            .map_err(unsaved)?;
        Ok(())
    }

    pub fn save_checker(&self, purpose: ChoiceFor, checker: &Checker) -> Result<(), String> {
        checkers::validate(checker)?;
        self.connection()?
            .execute("INSERT OR REPLACE INTO preferences (name, value) VALUES (?1, ?2)", params![purpose.preference(), to_json(checker)?])
            .map_err(unsaved)?;
        Ok(())
    }

    /// Saves an account's selection, or forgets it once it's empty.
    pub fn save_selected_repositories(&self, account_id: i64, repositories: &[String]) -> Result<(), String> {
        if !repositories.iter().all(|repository| valid_repository(repository)) {
            return Err("One of the selected repositories has an invalid name.".into());
        }
        let connection = self.connection()?;
        if repositories.is_empty() {
            connection.execute("DELETE FROM selected_repositories WHERE account_id = ?1", [account_id]).map_err(unsaved)?;
            return Ok(());
        }
        connection
            .execute(
                "INSERT OR REPLACE INTO selected_repositories (account_id, repositories) VALUES (?1, ?2)",
                params![account_id, to_json(&repositories)?],
            )
            .map_err(unsaved)?;
        Ok(())
    }
}

fn connect(path: &Path) -> Result<Connection, String> {
    let failed = |error: &dyn std::fmt::Display| {
        format!("Skillflow couldn't open {} ({error}). Fix or move that file, then restart Skillflow.", path.display())
    };
    if let Some(folder) = path.parent() {
        std::fs::create_dir_all(folder).map_err(|error| failed(&error))?;
    }
    let mut connection = Connection::open(path).map_err(|error| failed(&error))?;
    connection.busy_timeout(Duration::from_secs(5)).map_err(|error| failed(&error))?;
    let format: u32 = connection.pragma_query_value(None, "user_version", |row| row.get(0)).map_err(|error| failed(&error))?;
    if format > FORMAT {
        return Err(format!("{} was written by a newer version of Skillflow. Update Skillflow to use it.", path.display()));
    }
    // Saves are frequent while a run goes; a write-ahead log makes each one cheap.
    connection.pragma_update(None, "journal_mode", "WAL").map_err(|error| failed(&error))?;
    connection.pragma_update(None, "synchronous", "NORMAL").map_err(|error| failed(&error))?;
    if format == 0 {
        let transaction = connection.transaction().map_err(|error| failed(&error))?;
        transaction.execute_batch(TABLES).map_err(|error| failed(&error))?;
        transaction.pragma_update(None, "user_version", FORMAT).map_err(|error| failed(&error))?;
        transaction.commit().map_err(|error| failed(&error))?;
    }
    Ok(connection)
}

/// Accepts `owner/name#number`.
fn validate_pull_request(pull_request: &str) -> Result<(), String> {
    match pull_request.split_once('#') {
        Some((repository, number)) if valid_repository(repository) && number.parse::<u64>().is_ok() => Ok(()),
        _ => Err("This work can't be saved: its pull request is invalid.".into()),
    }
}

fn now() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

fn parse<T: DeserializeOwned>(text: &str, what: &str) -> Result<T, String> {
    serde_json::from_str(text).map_err(|error| format!("Skillflow couldn't read {what} from its saved work: {error}"))
}

fn to_json<T: Serialize>(value: &T) -> Result<String, String> {
    serde_json::to_string(value).map_err(|error| format!("Skillflow couldn't save your work: {error}"))
}

fn unreadable(error: rusqlite::Error) -> String {
    format!("Skillflow couldn't read its saved work: {error}")
}

fn unsaved(error: rusqlite::Error) -> String {
    format!("Skillflow couldn't save your work: {error}")
}

// Commands that touch the disk run off the main thread. The webview waits for
// each save of a pull request before sending its next (`createKeyedSaver`), so
// an older one can't land last.

#[tauri::command(async)]
pub fn read_saved_work(database: State<'_, SavedWorkDatabase>, runs: State<'_, ActiveRuns>) -> Result<SavedWorkAtLaunch, String> {
    Ok(SavedWorkAtLaunch { work: database.read()?, active_ids: runs.ids() })
}

#[tauri::command(async)]
pub fn save_pull_request_workflow(
    database: State<'_, SavedWorkDatabase>,
    pull_request: String,
    graph: Value,
    template_id: Option<String>,
) -> Result<(), String> {
    database.save_workflow(&pull_request, &SavedWorkflow { graph, template_id })
}

#[tauri::command(async)]
pub fn save_workflow_run(database: State<'_, SavedWorkDatabase>, pull_request: String, run: Value) -> Result<(), String> {
    database.save_run(&pull_request, &run)
}

#[tauri::command(async)]
pub fn save_checker_choice(database: State<'_, SavedWorkDatabase>, checker: Checker, purpose: ChoiceFor) -> Result<(), String> {
    database.save_checker(purpose, &checker)
}

#[tauri::command(async)]
pub fn save_selected_repositories(
    database: State<'_, SavedWorkDatabase>,
    account_id: i64,
    repositories: Vec<String>,
) -> Result<(), String> {
    database.save_selected_repositories(account_id, &repositories)
}

#[cfg(test)]
mod tests;
