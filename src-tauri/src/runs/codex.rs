//! Runs one `codex exec` session, for a double-check.
//!
//! Codex runs in its read-only sandbox, with approval requests refused rather
//! than asked (nobody can answer them), the project's `.rules` files ignored,
//! and nothing saved to its session history. Its final answer is written to a
//! file in the shape `--output-schema` asks for; its `--json` events only show
//! what it is doing. Codex reports tokens, not a cost.

use std::ffi::OsString;
use std::path::Path;
use std::process::Stdio;

use serde_json::Value;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, BufReader};
use tokio::process::Command;
use tokio::sync::watch;

const ACTIVITY_LENGTH: usize = 140;
const STDERR_TAIL_LENGTH: usize = 2000;

/// Everything `codex exec` is given, the prompt last, after `--`, so it is
/// never read as an option.
pub fn exec_arguments(prompt: &str, worktree: &Path, model: &str, effort: &str, schema: &Path, answer: &Path) -> Vec<OsString> {
    let mut arguments: Vec<OsString> = [
        "exec",
        "--json",
        "--sandbox",
        "read-only",
        "--ephemeral",
        "--ignore-rules",
        // A diagram is drawn in an empty folder; a double-check's worktree is a
        // repository anyway. Neither can write, so the check adds nothing.
        "--skip-git-repo-check",
        "--model",
        model,
        "--config",
        &format!("model_reasoning_effort=\"{effort}\""),
        "--config",
        "approval_policy=\"never\"",
    ]
    .into_iter()
    .map(OsString::from)
    .collect();
    arguments.extend([
        "--output-schema".into(),
        schema.as_os_str().to_owned(),
        "--output-last-message".into(),
        answer.as_os_str().to_owned(),
        "--cd".into(),
        worktree.as_os_str().to_owned(),
        "--".into(),
        prompt.into(),
    ]);
    arguments
}

#[derive(Debug, PartialEq)]
pub enum CodexUpdate {
    Activity(String),
    /// The turn failed, with Codex's reason.
    Failed(String),
    /// Tokens the turn used, input and output together.
    Tokens(u64),
}

/// Reads one `--json` event. Events with nothing to show yield `None`.
pub fn interpret_line(line: &str) -> Option<CodexUpdate> {
    let event: Value = serde_json::from_str(line).ok()?;
    let text = |pointer: &str| event.pointer(pointer).and_then(Value::as_str);
    match text("/type")? {
        "item.started" => match text("/item/type")? {
            "command_execution" => Some(CodexUpdate::Activity(format!("Ran {}", shown_command(text("/item/command")?)))),
            "mcp_tool_call" => Some(CodexUpdate::Activity(format!(
                "Used {} from {}",
                text("/item/tool").unwrap_or("a tool"),
                text("/item/server").unwrap_or("an MCP server")
            ))),
            "web_search" => Some(CodexUpdate::Activity(format!("Searched the web for {}", text("/item/query").unwrap_or("something")))),
            _ => None,
        },
        "item.completed" if text("/item/type") == Some("agent_message") => {
            let message = text("/item/text")?.trim();
            // The final answer is the JSON the schema asked for; it is read from its file.
            if message.starts_with('{') || message.is_empty() {
                return None;
            }
            Some(CodexUpdate::Activity(shortened(message.lines().next().unwrap_or(message))))
        }
        "turn.failed" => Some(CodexUpdate::Failed(text("/error/message").unwrap_or("Codex reported no reason.").to_string())),
        "error" => Some(CodexUpdate::Activity(shortened(text("/message")?))),
        "turn.completed" => {
            let count = |key: &str| event.pointer(&format!("/usage/{key}")).and_then(Value::as_u64).unwrap_or(0);
            Some(CodexUpdate::Tokens(count("input_tokens") + count("output_tokens")))
        }
        _ => None,
    }
}

/// The command Codex ran, without the shell it wrapped it in
/// (`/bin/zsh -lc 'nl -ba stats.py'` shows as `nl -ba stats.py`).
fn shown_command(command: &str) -> String {
    let inner = command
        .split_once(" -lc ")
        .map(|(_, rest)| rest.trim().trim_matches(|c| c == '\'' || c == '"'))
        .unwrap_or(command);
    shortened(inner)
}

fn shortened(text: &str) -> String {
    let text = text.trim();
    if text.chars().count() <= ACTIVITY_LENGTH {
        return text.to_string();
    }
    let cut: String = text.chars().take(ACTIVITY_LENGTH - 1).collect();
    format!("{cut}…")
}

/// How a `codex exec` session ended. Its answer, if any, is in the file it was given.
#[derive(Debug, Default)]
pub struct CodexSession {
    pub cancelled: bool,
    pub failure: Option<String>,
    pub tokens: Option<u64>,
    pub stderr: String,
}

/// Runs `codex exec` in `worktree` until it ends or `cancel` turns true, which
/// stops it; what it does goes to `activity`.
pub async fn run_exec(
    codex: &Path,
    search_path: &OsString,
    worktree: &Path,
    arguments: Vec<OsString>,
    cancel: &mut watch::Receiver<bool>,
    activity: &(dyn Fn(String) + Sync),
) -> Result<CodexSession, String> {
    let mut child = Command::new(codex)
        .args(arguments)
        .current_dir(worktree)
        .env("PATH", search_path)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|error| format!("Could not start Codex: {error}"))?;
    let stdout = child.stdout.take().expect("stdout is piped");
    let mut stderr = child.stderr.take().expect("stderr is piped");
    let stderr_tail = tokio::spawn(async move {
        let mut text = String::new();
        let _ = stderr.read_to_string(&mut text).await;
        let start = text.len().saturating_sub(STDERR_TAIL_LENGTH);
        let start = (start..=text.len()).find(|index| text.is_char_boundary(*index)).unwrap_or(text.len());
        text[start..].to_string()
    });

    let mut session = CodexSession::default();
    let mut lines = BufReader::new(stdout).lines();
    let mut watching_cancel = true;
    if *cancel.borrow() {
        session.cancelled = true;
        let _ = child.start_kill();
    }
    loop {
        tokio::select! {
            line = lines.next_line() => match line {
                Ok(Some(line)) => match interpret_line(&line) {
                    Some(CodexUpdate::Activity(text)) => activity(text),
                    Some(CodexUpdate::Failed(reason)) => session.failure = Some(reason),
                    Some(CodexUpdate::Tokens(count)) => session.tokens = Some(session.tokens.unwrap_or(0) + count),
                    None => {}
                },
                _ => break,
            },
            changed = cancel.changed(), if watching_cancel => match changed {
                Ok(()) if *cancel.borrow() => {
                    session.cancelled = true;
                    watching_cancel = false;
                    let _ = child.start_kill();
                }
                Ok(()) => {}
                Err(_) => watching_cancel = false,
            },
        }
    }
    let _ = child.wait().await;
    session.stderr = stderr_tail.await.unwrap_or_default();
    Ok(session)
}

#[cfg(test)]
mod tests;
