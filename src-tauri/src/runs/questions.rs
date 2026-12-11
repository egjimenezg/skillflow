//! Steps that need the user's answer to go on.
//!
//! A step runs as `claude -p`, where `AskUserQuestion` is disabled, and a
//! model that looks for it finds nothing and gives up. So the step's
//! instructions ask it to end its reply with its questions in a fenced
//! `skillflow-questions` block of JSON (`from_reply`); a call to
//! `AskUserQuestion`, which fails but still holds the questions, counts too
//! (`from_tool_input`). The runner then pauses the run on that step and waits
//! here (`Answers::wait`) until the user answers in the workspace
//! (`answer_step`). The step's session resumes with the answers as its next
//! message.

use std::collections::HashMap;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::sync::{oneshot, watch};

/// One question a step asked (`StepQuestion` in `src/lib/tauri/types.ts`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StepQuestion {
    pub question: String,
    /// A short label for it, such as "Scope".
    pub header: Option<String>,
    pub options: Vec<QuestionOption>,
    pub multi_select: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct QuestionOption {
    pub label: String,
    pub description: Option<String>,
}

/// The fence that opens a reply's questions.
pub const QUESTIONS_FENCE: &str = "```skillflow-questions";

/// The questions a reply ends with, and what it said before them. `None`
/// when it has no questions block, or the block holds no question.
pub fn from_reply(text: &str) -> Option<(String, Vec<StepQuestion>)> {
    let start = text.rfind(QUESTIONS_FENCE)?;
    let body = &text[start + QUESTIONS_FENCE.len()..];
    let body = body.find("```").map_or(body, |end| &body[..end]);
    let questions = from_tool_input(&serde_json::from_str(body.trim()).ok()?);
    (!questions.is_empty()).then(|| (text[..start].trim().to_string(), questions))
}

/// The questions of an `AskUserQuestion` call, or of a reply's questions block. Claude Code may send them as
/// a list or as that list written as a JSON string. Questions without text
/// are dropped, so an empty list means there was nothing to answer.
pub fn from_tool_input(input: &Value) -> Vec<StepQuestion> {
    let questions = match input.get("questions") {
        Some(Value::String(text)) => serde_json::from_str::<Value>(text).unwrap_or(Value::Null),
        Some(questions) => questions.clone(),
        None => Value::Null,
    };
    let text = |value: &Value, key: &str| value.get(key).and_then(Value::as_str).map(str::trim).filter(|text| !text.is_empty()).map(str::to_string);
    questions
        .as_array()
        .map(|questions| {
            questions
                .iter()
                .filter_map(|question| {
                    Some(StepQuestion {
                        question: text(question, "question")?,
                        header: text(question, "header"),
                        options: question
                            .get("options")
                            .and_then(Value::as_array)
                            .map(|options| {
                                options
                                    .iter()
                                    .filter_map(|option| {
                                        Some(QuestionOption { label: text(option, "label")?, description: text(option, "description") })
                                    })
                                    .collect()
                            })
                            .unwrap_or_default(),
                        multi_select: question.get("multiSelect").and_then(Value::as_bool).unwrap_or(false),
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

/// Steps waiting for the user's answer, by run.
#[derive(Default)]
pub struct Answers(Mutex<HashMap<String, Waiting>>);

struct Waiting {
    node_id: String,
    answer: oneshot::Sender<String>,
}

impl Answers {
    /// Waits until the user answers the run's step, or the run is cancelled
    /// (`Err` with why).
    pub async fn wait(&self, run_id: &str, node_id: &str, cancel: &mut watch::Receiver<bool>) -> Result<String, String> {
        let (answer, answered) = oneshot::channel();
        self.0
            .lock()
            .map_err(|_| "The list of steps waiting for an answer is unavailable.".to_string())?
            .insert(run_id.to_string(), Waiting { node_id: node_id.to_string(), answer });
        let outcome = tokio::select! {
            answer = answered => answer.map_err(|_| "The step stopped waiting for an answer.".to_string()),
            () = cancelled(cancel) => Err("The run was cancelled.".to_string()),
        };
        if let Ok(mut waiting) = self.0.lock() {
            waiting.remove(run_id);
        }
        outcome
    }

    /// Hands the user's answer to the step waiting for it.
    pub fn answer(&self, run_id: &str, node_id: &str, answer: String) -> Result<(), String> {
        let mut waiting = self.0.lock().map_err(|_| "The list of steps waiting for an answer is unavailable.".to_string())?;
        match waiting.remove(run_id) {
            Some(step) if step.node_id == node_id => step
                .answer
                .send(answer)
                .map_err(|_| "This step stopped waiting for an answer, so it can't take this one.".to_string()),
            Some(other) => {
                waiting.insert(run_id.to_string(), other);
                Err("Another step of this run is the one waiting for an answer.".into())
            }
            None => Err("This step isn't waiting for an answer anymore.".into()),
        }
    }
}

async fn cancelled(cancel: &mut watch::Receiver<bool>) {
    while !*cancel.borrow() {
        if cancel.changed().await.is_err() {
            // Nothing can cancel the run anymore, so wait for the answer only.
            std::future::pending::<()>().await;
        }
    }
}

#[cfg(test)]
mod tests;
