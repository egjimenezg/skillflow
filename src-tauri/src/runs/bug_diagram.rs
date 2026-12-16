//! A diagram that explains a bug to someone who hasn't read the code: where
//! it starts, the conditions it passes and the branch it takes, the values
//! that matter, where it goes wrong and what comes of it.
//!
//! Like a trace, it is structured data the review reports through the schema
//! (`BugDiagram` in `src/lib/tauri/types.ts`), and Skillflow draws it: in the
//! finding view with React Flow, and in published comments as Mermaid. A
//! diagram that doesn't hold together is dropped, and the trace stands alone.

use std::collections::HashSet;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// The most boxes a diagram keeps; more stops explaining at a glance.
pub const MAX_NODES: usize = 12;
const MAX_EDGES: usize = 20;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum NodeKind {
    /// Where it starts: a request, an input, a call.
    Input,
    /// Something the code does.
    Step,
    /// A condition, whose outgoing arrows name the branches.
    Decision,
    /// A value that matters at that point, such as an empty list.
    State,
    /// Where it goes wrong.
    Failure,
    /// What the user or the system ends up with.
    Outcome,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagramNode {
    pub id: String,
    pub kind: NodeKind,
    /// A few words.
    pub label: String,
    /// One more short sentence, when the label can't say it all.
    pub detail: Option<String>,
    /// Where in the code it happens, when one place does.
    pub file: Option<String>,
    pub line: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagramEdge {
    pub from: String,
    pub to: String,
    /// The branch taken or what passes along, such as "yes" or "empty list".
    pub label: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BugDiagram {
    pub nodes: Vec<DiagramNode>,
    pub edges: Vec<DiagramEdge>,
}

/// What the diagram should show, for the model drawing it.
const GUIDANCE: &str = "A small diagram that explains how the bug happens to someone who hasn't read the code, so they get \
            it at a glance. Boxes by kind: input (where it starts, such as a request or a call), decision (a condition; \
            label its outgoing edges with the branch taken, such as yes or no), state (a value that matters at that \
            point, such as `items` is empty), step (what the code does), failure (where it goes wrong) and outcome (what \
            the user or system ends up with, such as a 500 response). Show the path that leads to the bug, plus the \
            branch that would have avoided it when that helps. 3 to 10 nodes. Labels are a few words; put anything \
            longer in detail, one short sentence. Interpret the code rather than quote it: say what a line does and why it \
    matters, in plain words. Wrap code in backticks. Give file and line when one place in the code does it, else null.";

/// The schema of a finding's `diagram` in a review's report, which is null
/// for findings that aren't about how the code behaves.
pub fn schema() -> Value {
    json!({
        "description": format!("{GUIDANCE} null when the finding isn't about how the code behaves, such as naming or style."),
        "anyOf": [{ "type": "null" }, object_schema()]
    })
}

/// The schema of a diagram that must be given.
pub fn object_schema() -> Value {
    let nullable_string = json!({ "anyOf": [{ "type": "null" }, { "type": "string" }] });
    json!(
            {
                "description": GUIDANCE,
                "type": "object",
                "additionalProperties": false,
                "required": ["nodes", "edges"],
                "properties": {
                    "nodes": {
                        "type": "array",
                        "maxItems": MAX_NODES,
                        "items": {
                            "type": "object",
                            "additionalProperties": false,
                            "required": ["id", "kind", "label", "detail", "file", "line"],
                            "properties": {
                                "id": { "type": "string", "description": "Short and unique, such as n1" },
                                "kind": { "type": "string", "enum": ["input", "step", "decision", "state", "failure", "outcome"] },
                                "label": { "type": "string" },
                                "detail": nullable_string,
                                "file": { "anyOf": [{ "type": "null" }, { "type": "string", "description": "Path relative to the repository root" }] },
                                "line": { "anyOf": [{ "type": "null" }, { "type": "integer", "minimum": 1 }] }
                            }
                        }
                    },
                    "edges": {
                        "type": "array",
                        "maxItems": MAX_EDGES,
                        "items": {
                            "type": "object",
                            "additionalProperties": false,
                            "required": ["from", "to", "label"],
                            "properties": {
                                "from": { "type": "string", "description": "A node's id" },
                                "to": { "type": "string", "description": "A node's id" },
                                "label": nullable_string
                            }
                        }
                    }
                }
            }
    )
}

/// The diagram as Skillflow can draw it, or `None` when too little of it
/// holds together. Blank texts become null, a place needs both a file and a
/// line, and edges to unknown or repeated nodes, loops onto the same node and
/// repeated edges are dropped; at least two nodes joined by an edge must
/// remain.
pub fn usable(diagram: Option<BugDiagram>) -> Option<BugDiagram> {
    let diagram = diagram?;
    let mut ids = HashSet::new();
    let nodes: Vec<DiagramNode> = diagram
        .nodes
        .into_iter()
        .filter_map(|node| {
            let id = node.id.trim().to_string();
            let label = node.label.trim().to_string();
            if id.is_empty() || label.is_empty() || !ids.insert(id.clone()) {
                return None;
            }
            let file = non_blank(node.file);
            let line = node.line.filter(|line| *line > 0);
            let (file, line) = match (file, line) {
                (Some(file), Some(line)) => (Some(file), Some(line)),
                _ => (None, None),
            };
            Some(DiagramNode { id, kind: node.kind, label, detail: non_blank(node.detail), file, line })
        })
        .take(MAX_NODES)
        .collect();
    let kept: HashSet<&str> = nodes.iter().map(|node| node.id.as_str()).collect();
    let mut joined = HashSet::new();
    let edges: Vec<DiagramEdge> = diagram
        .edges
        .into_iter()
        .filter_map(|edge| {
            let (from, to) = (edge.from.trim().to_string(), edge.to.trim().to_string());
            let usable = from != to && kept.contains(from.as_str()) && kept.contains(to.as_str());
            (usable && joined.insert((from.clone(), to.clone()))).then(|| DiagramEdge { from, to, label: non_blank(edge.label) })
        })
        .take(MAX_EDGES)
        .collect();
    (nodes.len() >= 2 && !edges.is_empty()).then_some(BugDiagram { nodes, edges })
}

fn non_blank(text: Option<String>) -> Option<String> {
    text.map(|text| text.trim().to_string()).filter(|text| !text.is_empty())
}

#[cfg(test)]
mod tests;
