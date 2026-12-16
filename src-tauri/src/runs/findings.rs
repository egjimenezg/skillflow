//! The findings a review step reports, its verdict on the pull request, and
//! the schema Claude Code enforces on them with `--json-schema`.
//!
//! Severities are Skillflow's own, so findings from different skills sort
//! together; the word a skill used for one (`label`, such as "Required" or
//! "P1") is kept beside it. A step's verdict is the skill's own when it gave
//! one, and otherwise follows from its findings (`Verdict::from_findings`).

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::bug_diagram::{self, BugDiagram};

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Severity {
    Critical,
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

impl Severity {
    /// Critical and important findings should stop the pull request from merging.
    pub fn blocks_merging(self) -> bool {
        matches!(self, Severity::Critical | Severity::Important)
    }
}

/// The longest severity label kept from a skill, in characters.
const MAX_LABEL_LENGTH: usize = 40;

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
    /// The skill's own word for how serious it is, as the skill wrote it.
    pub label: Option<String>,
    pub category: String,
    pub title: String,
    pub explanation: String,
    pub file: String,
    pub line: u32,
    pub suggested_change: Option<SuggestedChange>,
    /// How the problem comes about, in the order the code runs, ending where
    /// it goes wrong. Empty for findings that aren't about behaviour.
    pub trace: Vec<TraceStep>,
    /// The bug explained as a diagram, for findings about behaviour.
    pub diagram: Option<BugDiagram>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Decision {
    Approve,
    Comment,
    RequestChanges,
}

/// A review step's call on the pull request (`StepVerdict` in `src/lib/tauri/types.ts`).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Verdict {
    pub decision: Decision,
    pub reason: String,
    /// Whether the skill gave it, rather than Skillflow working it out from the findings.
    pub from_skill: bool,
}

impl Verdict {
    /// The verdict the findings call for when the skill gave none: changes
    /// requested for a critical or important finding, a comment for minor
    /// ones and nits, approval for none.
    pub fn from_findings(findings: &[Finding]) -> Verdict {
        let blocking = findings.iter().filter(|finding| finding.severity.blocks_merging()).count();
        let (decision, reason) = if blocking > 0 {
            (Decision::RequestChanges, format!("{blocking} critical or important finding{}.", plural(blocking)))
        } else if !findings.is_empty() {
            let count = findings.len();
            (Decision::Comment, format!("{count} minor finding{} or nit{}, none blocking.", plural(count), plural(count)))
        } else {
            (Decision::Approve, "No findings.".to_string())
        };
        Verdict { decision, reason, from_skill: false }
    }
}

fn plural(count: usize) -> &'static str {
    if count == 1 { "" } else { "s" }
}

/// What a review step reported: its findings and its verdict.
#[derive(Debug, Clone, PartialEq)]
pub struct StepReport {
    pub findings: Vec<Finding>,
    pub verdict: Verdict,
}

/// A finding as Claude reports it, before the step's identity is attached.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReportedFinding {
    severity: Severity,
    #[serde(default)]
    label: Option<String>,
    category: String,
    title: String,
    explanation: String,
    file: String,
    line: u32,
    suggested_change: Option<SuggestedChange>,
    #[serde(default)]
    trace: Vec<TraceStep>,
    #[serde(default)]
    diagram: Option<BugDiagram>,
}

#[derive(Deserialize)]
struct ReportedVerdict {
    decision: Decision,
    reason: String,
}

#[derive(Deserialize)]
struct Report {
    findings: Vec<ReportedFinding>,
    #[serde(default)]
    verdict: Option<ReportedVerdict>,
}

/// The JSON Schema for a review step's structured output.
pub fn report_schema() -> String {
    json!({
        "type": "object",
        "additionalProperties": false,
        "required": ["verdict", "findings"],
        "properties": {
            "verdict": {
                "description": "The overall verdict the skill itself gave on the pull request, such as approve or \
                    request changes, with its reason in one sentence. null when the skill gave none: Skillflow then works \
                    one out from the findings.",
                "anyOf": [
                    { "type": "null" },
                    {
                        "type": "object",
                        "additionalProperties": false,
                        "required": ["decision", "reason"],
                        "properties": {
                            "decision": { "type": "string", "enum": ["approve", "comment", "requestChanges"] },
                            "reason": { "type": "string" }
                        }
                    }
                ]
            },
            "findings": {
                "type": "array",
                "items": {
                    "type": "object",
                    "additionalProperties": false,
                    "required": ["severity", "label", "category", "title", "explanation", "file", "line", "suggestedChange", "trace", "diagram"],
                    "properties": {
                        "severity": {
                            "type": "string",
                            "enum": ["critical", "important", "minor", "nit"],
                            "description": "critical: must be fixed before merging, such as a security hole, data loss or a \
                                crash in normal use, and anything the skill calls critical or a blocker; important: a bug or \
                                risk that should block merging, and anything else the skill says is required; minor: worth \
                                fixing; nit: style or polish"
                        },
                        "label": {
                            "anyOf": [{ "type": "null" }, { "type": "string" }],
                            "description": "The skill's own word for how serious this is, exactly as it wrote it, such as \
                                Required, Blocker, High or P1. null when it gave none."
                        },
                        "category": {
                            "type": "string",
                            "description": "One or two lowercase words, such as correctness, security, performance or naming"
                        },
                        "title": { "type": "string", "description": "One sentence naming the problem. Wrap code in backticks: names of functions, classes, variables and files, and expressions." },
                        "explanation": { "type": "string", "description": "Why it is a problem and what goes wrong. Wrap code in backticks: names of functions, classes, variables and files, and expressions, such as `average(totals)` or `order.total`." },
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
                                    "note": { "type": "string", "description": "One short sentence: what happens on this line. Wrap code in backticks: names of functions, classes, variables and files, and expressions." }
                                }
                            }
                        },
                        "diagram": bug_diagram::schema()
                    }
                }
            }
        }
    })
    .to_string()
}

/// Turns a review step's structured output into findings with stable ids,
/// and its verdict.
pub fn from_structured_output(
    output: &Value,
    run_id: &str,
    node_id: &str,
    skill_name: &str,
) -> Result<StepReport, String> {
    let report: Report = serde_json::from_value(output.clone())
        .map_err(|_| "The skill's findings didn't match the expected format.".to_string())?;
    let findings: Vec<Finding> = report
        .findings
        .into_iter()
        .enumerate()
        .map(|(index, reported)| Finding {
            id: format!("{run_id}:{node_id}:{index}"),
            node_id: node_id.to_string(),
            skill_name: skill_name.to_string(),
            severity: reported.severity,
            label: usable_label(reported.label),
            category: reported.category,
            title: reported.title,
            explanation: reported.explanation,
            file: reported.file,
            line: reported.line,
            suggested_change: reported.suggested_change,
            trace: usable_trace(reported.trace),
            diagram: bug_diagram::usable(reported.diagram),
        })
        .collect();
    let verdict = match report.verdict.filter(|verdict| !verdict.reason.trim().is_empty()) {
        Some(given) => Verdict { decision: given.decision, reason: given.reason.trim().to_string(), from_skill: true },
        None => Verdict::from_findings(&findings),
    };
    Ok(StepReport { findings, verdict })
}

/// A label worth showing: not blank, and short enough to be a label.
fn usable_label(label: Option<String>) -> Option<String> {
    let label = label?.trim().to_string();
    (!label.is_empty() && label.chars().count() <= MAX_LABEL_LENGTH).then_some(label)
}

/// Keeps the steps that name a line, up to the limit.
pub(super) fn usable_trace(trace: Vec<TraceStep>) -> Vec<TraceStep> {
    trace
        .into_iter()
        .filter(|step| !step.file.trim().is_empty() && step.line > 0)
        .take(MAX_TRACE_STEPS)
        .collect()
}

#[cfg(test)]
mod tests;
