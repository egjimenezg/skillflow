//! The agents that can double-check a finding: Claude Code and Codex, each
//! when it is installed, with the models and efforts it offers.
//!
//! Claude Code has no command that lists models, so its choices are its
//! model aliases, which always name the latest of each family. Codex lists
//! its own (`codex debug models`), with the efforts each model supports.

use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::process::Command;
use tokio::time::timeout;

use crate::environment;

const CODEX_LIST_TIMEOUT: Duration = Duration::from_secs(20);
const MAX_MODEL_NAME_LENGTH: usize = 80;

/// The efforts Claude Code's `--effort` accepts, lowest first.
pub const CLAUDE_EFFORTS: [&str; 5] = ["low", "medium", "high", "xhigh", "max"];
/// Every effort Skillflow passes on to Codex, lowest first.
const CODEX_EFFORTS: [&str; 8] = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Agent {
    Claude,
    Codex,
}

/// Who double-checks a finding, as the user chose it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Checker {
    pub agent: Agent,
    pub model: String,
    pub effort: String,
}

/// One agent and what it offers (`CheckerOption` in `src/lib/tauri/types.ts`).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckerOption {
    pub agent: Agent,
    pub name: String,
    pub installed: bool,
    /// Why it can't be used, or why its models couldn't be listed.
    pub problem: Option<String>,
    pub models: Vec<CheckerModel>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckerModel {
    /// What the agent is given: an alias for Claude Code, a slug for Codex.
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    /// Lowest first.
    pub efforts: Vec<String>,
    pub default_effort: Option<String>,
}

pub fn validate(checker: &Checker) -> Result<(), String> {
    if !valid_model_name(&checker.model) {
        return Err("Choose a model to double-check with.".into());
    }
    let efforts: &[&str] = match checker.agent {
        Agent::Claude => &CLAUDE_EFFORTS,
        Agent::Codex => &CODEX_EFFORTS,
    };
    if !efforts.contains(&checker.effort.as_str()) {
        return Err(format!("{} has no effort called \"{}\".", agent_name(checker.agent), checker.effort));
    }
    Ok(())
}

/// A model name that can go on a command line as one argument: never a flag.
pub fn valid_model_name(model: &str) -> bool {
    !model.is_empty()
        && model.len() <= MAX_MODEL_NAME_LENGTH
        && !model.starts_with('-')
        && model.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | ':' | '/' | '[' | ']'))
}

pub fn agent_name(agent: Agent) -> &'static str {
    match agent {
        Agent::Claude => "Claude Code",
        Agent::Codex => "Codex",
    }
}

/// Both agents, whether or not they are installed, with the reason when one can't be used.
pub async fn available() -> Vec<CheckerOption> {
    vec![claude_option().await, codex_option().await]
}

async fn claude_option() -> CheckerOption {
    let (installed, problem) = match environment::tools().await {
        Ok(_) => (true, None),
        Err(message) => (false, Some(message)),
    };
    CheckerOption { agent: Agent::Claude, name: agent_name(Agent::Claude).into(), installed, problem, models: claude_models() }
}

/// Claude Code's aliases, which follow each family's latest model.
pub fn claude_models() -> Vec<CheckerModel> {
    [
        ("opus", "Opus", "Claude Code's alias for the latest Opus."),
        ("fable", "Fable", "The most capable model; slower and pricier than Opus."),
        ("sonnet", "Sonnet", "Faster and cheaper than Opus, for everyday checks."),
        ("haiku", "Haiku", "The fastest and cheapest, for simple findings."),
    ]
    .into_iter()
    .map(|(id, name, description)| CheckerModel {
        id: id.into(),
        name: name.into(),
        description: Some(description.into()),
        efforts: CLAUDE_EFFORTS.iter().map(|effort| effort.to_string()).collect(),
        default_effort: Some("high".into()),
    })
    .collect()
}

async fn codex_option() -> CheckerOption {
    let option = |installed: bool, problem: Option<String>, models: Vec<CheckerModel>| CheckerOption {
        agent: Agent::Codex,
        name: agent_name(Agent::Codex).into(),
        installed,
        problem,
        models,
    };
    let Some(codex) = environment::find("codex").await else {
        return option(false, Some("Codex isn't installed: there's no codex on your login shell's PATH.".into()), Vec::new());
    };
    let listed = timeout(
        CODEX_LIST_TIMEOUT,
        Command::new(&codex)
            .args(["debug", "models"])
            .env("PATH", environment::search_path().await)
            .stdin(std::process::Stdio::null())
            .kill_on_drop(true)
            .output(),
    )
    .await;
    let output = match listed {
        Err(_) => return option(true, Some("Codex took too long to list its models.".into()), Vec::new()),
        Ok(Err(error)) => return option(true, Some(format!("Could not run Codex: {error}")), Vec::new()),
        Ok(Ok(output)) => output,
    };
    if !output.status.success() {
        let detail = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return option(true, Some(crate::github::with_detail("Codex couldn't list its models.".into(), "codex", Some(&detail))), Vec::new());
    }
    match codex_models_from(&String::from_utf8_lossy(&output.stdout)) {
        Ok(models) if models.is_empty() => option(true, Some("Codex listed no models.".into()), models),
        Ok(models) => option(true, None, models),
        Err(message) => option(true, Some(message), Vec::new()),
    }
}

/// The models `codex debug models` lists for choosing, in its order. Hidden
/// ones, and efforts Skillflow doesn't know, are left out.
pub fn codex_models_from(catalog: &str) -> Result<Vec<CheckerModel>, String> {
    let catalog: Value =
        serde_json::from_str(catalog).map_err(|_| "Codex's model list wasn't in the expected format.".to_string())?;
    let models = catalog
        .get("models")
        .and_then(Value::as_array)
        .ok_or("Codex's model list wasn't in the expected format.")?;
    Ok(models
        .iter()
        .filter(|model| model.get("visibility").and_then(Value::as_str).unwrap_or("list") == "list")
        .filter_map(|model| {
            let text = |key: &str| model.get(key).and_then(Value::as_str).map(str::to_string);
            let id = text("slug").filter(|slug| valid_model_name(slug))?;
            let efforts: Vec<String> = model
                .get("supported_reasoning_levels")
                .and_then(Value::as_array)
                .map(|levels| {
                    levels
                        .iter()
                        .filter_map(|level| level.get("effort").and_then(Value::as_str))
                        .filter(|effort| CODEX_EFFORTS.contains(effort))
                        .map(str::to_string)
                        .collect()
                })
                .unwrap_or_default();
            Some(CheckerModel {
                name: text("display_name").unwrap_or_else(|| id.clone()),
                description: text("description"),
                default_effort: text("default_reasoning_level").filter(|effort| efforts.contains(effort)),
                efforts,
                id,
            })
        })
        .collect())
}

#[cfg(test)]
mod tests;
