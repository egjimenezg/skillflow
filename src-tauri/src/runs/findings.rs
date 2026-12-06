//! The findings a review step reports, and the schema Claude Code enforces
//! on them with `--json-schema`.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Severity {
    Important,
    Minor,
    Nit,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SuggestedChange {
    pub description: String,
    pub diff: String,
}

/// The most steps a finding's trace keeps.
const MAX_TRACE_STEPS: usize = 8;

/// One step on the way to a bug: a line of the pull request's version of a
/// file, and what happens there.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceStep {
    pub file: String,
    pub line: u32,
    pub note: String,
}

/// A finding as the webview receives it (`Finding` in `src/lib/tauri/types.ts`).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Finding {
    pub id: String,
    pub node_id: String,
    pub skill_name: String,
    pub severity: Severity,
    pub category: String,
    pub title: String,
    pub explanation: String,
    pub file: String,
    pub line: u32,
    pub suggested_change: Option<SuggestedChange>,
    /// How the problem comes about, in the order the code runs, ending where
    /// it goes wrong. Empty for findings that aren't about behaviour.
    pub trace: Vec<TraceStep>,
}

/// A finding as Claude reports it, before the step's identity is attached.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReportedFinding {
    severity: Severity,
    category: String,
    title: String,
    explanation: String,
    file: String,
    line: u32,
    suggested_change: Option<SuggestedChange>,
    #[serde(default)]
    trace: Vec<TraceStep>,
}

#[derive(Deserialize)]
struct Report {
    findings: Vec<ReportedFinding>,
}

/// The JSON Schema for a review step's structured output.
pub fn report_schema() -> String {
    json!({
        "type": "object",
        "additionalProperties": false,
        "required": ["findings"],
        "properties": {
            "findings": {
                "type": "array",
                "items": {
                    "type": "object",
                    "additionalProperties": false,
                    "required": ["severity", "category", "title", "explanation", "file", "line", "suggestedChange", "trace"],
                    "properties": {
                        "severity": {
                            "type": "string",
                            "enum": ["important", "minor", "nit"],
                            "description": "important: a bug or risk that should block merging; minor: worth fixing; nit: style or polish"
                        },
                        "category": {
                            "type": "string",
                            "description": "One or two lowercase words, such as correctness, security, performance or naming"
                        },
                        "title": { "type": "string", "description": "One sentence naming the problem" },
                        "explanation": { "type": "string", "description": "Why it is a problem and what goes wrong" },
                        "file": { "type": "string", "description": "Path relative to the repository root" },
                        "line": { "type": "integer", "minimum": 0, "description": "Line in the pull request's version of the file, or 0 when it applies to the whole file" },
                        "suggestedChange": {
                            "anyOf": [
                                { "type": "null" },
                                {
                                    "type": "object",
                                    "additionalProperties": false,
                                    "required": ["description", "diff"],
                                    "properties": {
                                        "description": { "type": "string" },
                                        "diff": { "type": "string", "description": "Unified diff lines, each starting with +, - or a space" }
                                    }
                                }
                            ]
                        },
                        "trace": {
                            "type": "array",
                            "maxItems": MAX_TRACE_STEPS,
                            "description": "How the problem comes about: the few steps that lead to it, in the order the code runs, \
                                ending at the line where it goes wrong. Empty when the finding isn't about how the code behaves, \
                                such as naming or style.",
                            "items": {
                                "type": "object",
                                "additionalProperties": false,
                                "required": ["file", "line", "note"],
                                "properties": {
                                    "file": { "type": "string", "description": "Path relative to the repository root" },
                                    "line": { "type": "integer", "minimum": 1, "description": "Line in the pull request's version of the file" },
                                    "note": { "type": "string", "description": "One short sentence: what happens on this line" }
                                }
                            }
                        }
                    }
                }
            }
        }
    })
    .to_string()
}

/// Turns a review step's structured output into findings with stable ids.
pub fn from_structured_output(
    output: &Value,
    run_id: &str,
    node_id: &str,
    skill_name: &str,
) -> Result<Vec<Finding>, String> {
    let report: Report = serde_json::from_value(output.clone())
        .map_err(|_| "The skill's findings didn't match the expected format.".to_string())?;
    Ok(report
        .findings
        .into_iter()
        .enumerate()
        .map(|(index, reported)| Finding {
            id: format!("{run_id}:{node_id}:{index}"),
            node_id: node_id.to_string(),
            skill_name: skill_name.to_string(),
            severity: reported.severity,
            category: reported.category,
            title: reported.title,
            explanation: reported.explanation,
            file: reported.file,
            line: reported.line,
            suggested_change: reported.suggested_change,
            trace: usable_trace(reported.trace),
        })
        .collect())
}

/// Keeps the steps that name a line, up to the limit.
fn usable_trace(trace: Vec<TraceStep>) -> Vec<TraceStep> {
    trace
        .into_iter()
        .filter(|step| !step.file.trim().is_empty() && step.line > 0)
        .take(MAX_TRACE_STEPS)
        .collect()
}

#[cfg(test)]
mod tests;
