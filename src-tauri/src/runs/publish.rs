//! Publishes findings for the pull request's author, as one GitHub review.
//!
//! First a draft: each finding becomes a comment pinned to its file and line
//! when that line is part of the pull request's diff (GitHub refuses inline
//! comments anywhere else), and goes in the review's summary otherwise. The
//! user sees that draft, can edit the summary and every comment, and
//! publishes exactly it through the GitHub CLI's login, as a comment, an
//! approval or a change request, as the user chooses. Nothing in it says
//! which skill reported a finding.
//!
//! An approval is refused when the pull request has commits the run never
//! reviewed ([`approval_blocker`]).
//!
//! A finding's trace goes in as numbered steps linked to their lines, each
//! file named once. The draft also offers a Mermaid flowchart for each
//! finding, which GitHub draws in comments: the diagram that explains the bug
//! when the review gave one, otherwise its trace. Only the ones the user picks
//! stay in the draft, and [`review_payload`] puts each above its finding's
//! steps.

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::bug_diagram::{BugDiagram, NodeKind};
use super::findings::{Decision, Severity, SuggestedChange, TraceStep};
use super::{valid_branch_name, valid_commit};
use crate::valid_repository;

const MAX_FINDINGS: usize = 100;
const MAX_BODY_LENGTH: usize = 60_000;
/// The most of a step's note the diagram shows, in characters.
const DIAGRAM_NOTE_LENGTH: usize = 60;
/// An arrow's label names a branch, such as "no" or "next draft".
const EDGE_LABEL_LENGTH: usize = 28;
/// What a finding's steps start with in a comment; a diagram goes under it.
const TRACE_HEADING: &str = "**How it happens**\n\n";

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DraftRequest {
    pub repository: String,
    pub base_ref: String,
    /// The commit the findings were reported on; the review is attached to it.
    pub head_sha: String,
    pub findings: Vec<FindingToPublish>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FindingToPublish {
    pub id: String,
    pub severity: Severity,
    pub category: String,
    pub title: String,
    pub explanation: String,
    pub file: String,
    pub line: u32,
    pub suggested_change: Option<SuggestedChange>,
    #[serde(default)]
    pub trace: Vec<TraceStep>,
    #[serde(default)]
    pub diagram: Option<BugDiagram>,
}

/// What will be posted (`ReviewDraft` in `src/lib/tauri/types.ts`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewDraft {
    pub commit_sha: String,
    /// The review's summary. The user may edit it, and each comment's body,
    /// before publishing.
    pub body: String,
    pub comments: Vec<DraftComment>,
    /// Findings whose line isn't in the diff; they are written into `body`.
    pub summary_finding_ids: Vec<String>,
    /// The diagrams to post, one per finding at most. A draft offers one for
    /// every trace of two steps or more, and the user keeps the ones they want.
    #[serde(default)]
    pub diagrams: Vec<DraftDiagram>,
}

/// A trace drawn as a Mermaid flowchart, for the finding it belongs to.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DraftDiagram {
    pub finding_id: String,
    /// `file:line`, which names the finding beside a diagram in the summary.
    pub location: String,
    pub mermaid: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DraftComment {
    pub finding_id: String,
    pub path: String,
    pub line: u32,
    pub body: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishRequest {
    pub repository: String,
    pub pull_number: u64,
    pub draft: ReviewDraft,
    /// What the review tells GitHub: a comment, an approval or a change request.
    pub decision: Decision,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishedReview {
    pub url: String,
    pub finding_ids: Vec<String>,
    pub decision: Decision,
}

pub fn validate_draft_request(request: &DraftRequest) -> Result<(), String> {
    if !valid_repository(&request.repository) || !valid_branch_name(&request.base_ref) {
        return Err("This pull request's repository or base branch name is not supported.".into());
    }
    if !valid_commit(&request.head_sha) {
        return Err("The run's checkout commit is unknown. Run the workflow again.".into());
    }
    if request.findings.is_empty() {
        return Err("Choose at least one accepted finding to comment on.".into());
    }
    if request.findings.len() > MAX_FINDINGS {
        return Err(format!("At most {MAX_FINDINGS} findings can be published at once."));
    }
    Ok(())
}

pub fn validate_publish_request(request: &PublishRequest) -> Result<(), String> {
    let draft = &request.draft;
    if !valid_repository(&request.repository) || !valid_commit(&draft.commit_sha) {
        return Err("This review can't be published: its repository or commit is invalid.".into());
    }
    let no_summary = draft.body.trim().is_empty();
    match request.decision {
        Decision::Comment if no_summary && draft.comments.is_empty() => return Err("The review is empty.".into()),
        Decision::RequestChanges if no_summary => {
            return Err("GitHub needs a summary to request changes. Write what the author should change.".into())
        }
        _ => {}
    }
    let too_long = draft.body.len() > MAX_BODY_LENGTH
        || draft.comments.iter().any(|comment| comment.body.len() > MAX_BODY_LENGTH);
    if too_long || draft.comments.len() > MAX_FINDINGS {
        return Err("The review is too long for GitHub. Publish fewer findings at once.".into());
    }
    if draft.comments.iter().any(|comment| comment.path.is_empty() || comment.path.starts_with('/') || comment.line == 0) {
        return Err("A comment in the review has no file or line.".into());
    }
    if let Some(comment) = draft.comments.iter().find(|comment| comment.body.trim().is_empty()) {
        return Err(format!("The comment on {}:{} is empty. Write it, or publish without that finding.", comment.path, comment.line));
    }
    let in_review = |finding_id: &str| {
        draft.comments.iter().any(|comment| comment.finding_id == finding_id)
            || draft.summary_finding_ids.iter().any(|id| id == finding_id)
    };
    if draft.diagrams.iter().any(|diagram| !in_review(&diagram.finding_id)) {
        return Err("A diagram in the review belongs to no finding in it.".into());
    }
    if draft.diagrams.iter().any(|diagram| diagram.mermaid.len() > MAX_BODY_LENGTH) {
        return Err("A diagram is too long for GitHub. Publish without it.".into());
    }
    Ok(())
}

/// Places each finding inline when GitHub allows it, in the summary otherwise.
pub fn draft(request: &DraftRequest, pull_request_diff: &str) -> ReviewDraft {
    let commentable = commentable_lines(pull_request_diff);
    let links = LineLinks { repository: &request.repository, commit: &request.head_sha };
    let mut comments = Vec::new();
    let diagrams = request
        .findings
        .iter()
        .filter_map(|finding| {
            Some(DraftDiagram {
                finding_id: finding.id.clone(),
                location: location_of(finding),
                mermaid: finding.diagram.as_ref().map(bug_flowchart).or_else(|| trace_diagram(&finding.trace))?,
            })
        })
        .collect();
    let mut in_summary = Vec::new();
    for finding in &request.findings {
        let placed = finding.line > 0
            && commentable.get(finding.file.as_str()).is_some_and(|lines| lines.contains(&finding.line));
        if placed {
            comments.push(DraftComment {
                finding_id: finding.id.clone(),
                path: finding.file.clone(),
                line: finding.line,
                body: comment_body(finding, &links),
            });
        } else {
            in_summary.push(finding);
        }
    }
    ReviewDraft {
        commit_sha: request.head_sha.clone(),
        body: summary_body(request.findings.len(), &in_summary, &links),
        comments,
        summary_finding_ids: in_summary.iter().map(|finding| finding.id.clone()).collect(),
        diagrams,
    }
}

fn location_of(finding: &FindingToPublish) -> String {
    if finding.line > 0 { format!("{}:{}", finding.file, finding.line) } else { finding.file.clone() }
}

/// The new-side lines of each file that appear in the diff, which are the
/// lines GitHub accepts inline comments on: added lines and their context.
pub fn commentable_lines(diff: &str) -> HashMap<String, HashSet<u32>> {
    let mut lines: HashMap<String, HashSet<u32>> = HashMap::new();
    let mut file: Option<String> = None;
    let mut next_line = 0u32;
    for text in diff.lines() {
        if text.starts_with("diff --git ") {
            file = None;
        } else if let Some(path) = text.strip_prefix("+++ ") {
            // A deleted file has no new side to comment on.
            file = path.strip_prefix("b/").map(str::to_string);
        } else if let Some(range) = text.strip_prefix("@@ ") {
            next_line = new_side_start(range).unwrap_or(0);
        } else if let Some(path) = &file {
            if next_line == 0 || text.starts_with('\\') {
                continue;
            }
            match text.chars().next() {
                Some('+') | Some(' ') | None => {
                    lines.entry(path.clone()).or_default().insert(next_line);
                    next_line += 1;
                }
                _ => {} // a removed line exists only on the old side
            }
        }
    }
    lines
}

/// `-12,5 +14,7 @@ …` gives 14.
fn new_side_start(range: &str) -> Option<u32> {
    let new_side = range.split_whitespace().find(|part| part.starts_with('+'))?;
    new_side[1..].split(',').next()?.parse().ok()
}

fn severity_label(severity: Severity) -> &'static str {
    match severity {
        Severity::Critical => "Critical",
        Severity::Important => "Important",
        Severity::Minor => "Minor",
        Severity::Nit => "Nit",
    }
}

/// Builds links to lines of the reviewed commit, which stay valid after pushes.
pub struct LineLinks<'a> {
    pub repository: &'a str,
    pub commit: &'a str,
}

impl LineLinks<'_> {
    fn to(&self, file: &str, line: u32) -> String {
        format!("{}#L{line}", self.file(file))
    }

    fn file(&self, file: &str) -> String {
        format!("https://github.com/{}/blob/{}/{file}", self.repository, self.commit)
    }
}

/// The diagram explaining the bug as a Mermaid flowchart that GitHub draws,
/// kept simple: each box holds only its short label, except the failure,
/// which adds its one-sentence detail, the "why". Shapes and colours follow
/// the kinds as the app draws them: where it starts, a condition (a compact
/// hexagon, since a diamond grows with its text), a value, where it goes
/// wrong in red, and how it ends. Arrows carry the branch taken. It runs top
/// to bottom, so GitHub's zoom buttons don't cover its end. Ids are
/// Skillflow's own, so the model's can't break the syntax.
pub fn bug_flowchart(diagram: &BugDiagram) -> String {
    let id_of = |node_id: &str| diagram.nodes.iter().position(|node| node.id == node_id).map(|index| format!("n{}", index + 1));
    let mut lines = vec!["flowchart TD".to_string()];
    for (index, node) in diagram.nodes.iter().enumerate() {
        let mut label = short_note(&node.label);
        if let (NodeKind::Failure, Some(detail)) = (node.kind, &node.detail) {
            label = format!("{label}<br/>{}", short_note(detail));
        }
        let shape = match node.kind {
            NodeKind::Input => format!("[/\"{label}\"/]"),
            NodeKind::Decision => format!("{{{{\"{label}\"}}}}"),
            NodeKind::State => format!("([\"{label}\"])"),
            NodeKind::Step | NodeKind::Failure | NodeKind::Outcome => format!("[\"{label}\"]"),
        };
        lines.push(format!("  n{}{shape}", index + 1));
    }
    for edge in &diagram.edges {
        let (Some(from), Some(to)) = (id_of(&edge.from), id_of(&edge.to)) else { continue };
        match &edge.label {
            Some(label) => lines.push(format!("  {from} -->|\"{}\"| {to}", cut_text(label, EDGE_LABEL_LENGTH))),
            None => lines.push(format!("  {from} --> {to}")),
        }
    }
    let of_kind = |kind: NodeKind| -> Vec<String> {
        diagram.nodes.iter().enumerate().filter(|(_, node)| node.kind == kind).map(|(index, _)| format!("n{}", index + 1)).collect()
    };
    for (kind, class, style) in [
        (NodeKind::Input, "starts", "fill:#ddf4ff,stroke:#0969da,color:#0a3069"),
        (NodeKind::Decision, "checks", "fill:#fff8c5,stroke:#bf8700,color:#4d2d00"),
        (NodeKind::State, "value", "fill:#fbefff,stroke:#8250df,color:#3e1f79"),
        (NodeKind::Failure, "failing", "fill:#ffebe9,stroke:#cf222e,color:#82071e"),
        (NodeKind::Outcome, "outcome", "fill:#f6f8fa,stroke:#57606a,color:#24292f"),
    ] {
        let ids = of_kind(kind);
        if !ids.is_empty() {
            lines.push(format!("  classDef {class} {style}"));
            lines.push(format!("  class {} {class}", ids.join(",")));
        }
    }
    format!("```mermaid\n{}\n```", lines.join("\n"))
}

/// The trace as a small Mermaid flowchart, for a trace of two steps or more:
/// a box per step, top to bottom in the order the code runs, each with a
/// short note and its file's name and line, the last one marked as failing.
/// Top to bottom keeps it narrow, so the zoom buttons GitHub lays over a
/// diagram's right side don't cover its end.
pub fn trace_diagram(trace: &[TraceStep]) -> Option<String> {
    if trace.len() < 2 {
        return None;
    }
    let mut lines = vec!["flowchart TD".to_string()];
    for (index, step) in trace.iter().enumerate() {
        let file_name = step.file.rsplit('/').next().unwrap_or(&step.file);
        lines.push(format!(
            "  step{}[\"{}<br/>{}:{}\"]",
            index + 1,
            short_note(&step.note),
            mermaid_text(file_name),
            step.line
        ));
    }
    let path: Vec<String> = (1..=trace.len()).map(|number| format!("step{number}")).collect();
    lines.push(format!("  {}", path.join(" --> ")));
    lines.push("  classDef failing fill:#ffebe9,stroke:#cf222e,color:#82071e".to_string());
    lines.push(format!("  class step{} failing", trace.len()));
    Some(format!("```mermaid\n{}\n```", lines.join("\n")))
}

/// Text safe inside a quoted Mermaid label: characters Mermaid or HTML would
/// read as syntax become numeric entity codes, and line breaks become spaces.
fn mermaid_text(text: &str) -> String {
    let mut safe = String::with_capacity(text.len());
    for character in text.chars() {
        match character {
            '#' => safe.push_str("#35;"),
            '"' => safe.push_str("#34;"),
            '&' => safe.push_str("#38;"),
            '<' => safe.push_str("#60;"),
            '>' => safe.push_str("#62;"),
            // Backticks only mark code, which a label can't set apart.
            '`' => {}
            '\n' | '\r' | '\t' => safe.push(' '),
            other => safe.push(other),
        }
    }
    safe
}

/// The note, cut at a word with "…" when it is long; Mermaid wraps it, and
/// the list under the diagram has it whole.
fn short_note(note: &str) -> String {
    cut_text(note, DIAGRAM_NOTE_LENGTH)
}

/// The text cut at a word with "…" past `limit` characters, made safe for a
/// Mermaid label.
fn cut_text(note: &str, limit: usize) -> String {
    let mut kept = String::new();
    for word in note.split_whitespace() {
        let length = kept.chars().count() + word.chars().count() + usize::from(!kept.is_empty());
        if length > limit {
            kept.push('…');
            break;
        }
        if !kept.is_empty() {
            kept.push(' ');
        }
        kept.push_str(word);
    }
    mermaid_text(&kept)
}

/// The trace as a numbered list of notes, each led by a short link to its
/// line. A file is named once, by its name linked to it (its whole path shows
/// on hover), and again only when the trace moves to another one.
fn trace_markdown(trace: &[TraceStep], links: &LineLinks) -> String {
    let mut text = TRACE_HEADING.trim_end().to_string();
    let mut current_file: Option<&str> = None;
    for (index, step) in trace.iter().enumerate() {
        if current_file != Some(step.file.as_str()) {
            let name = step.file.rsplit('/').next().unwrap_or(&step.file);
            text.push_str(&format!("\n\nIn [`{name}`]({} \"{}\"):\n", links.file(&step.file), step.file.replace('"', "")));
            current_file = Some(&step.file);
        }
        text.push_str(&format!("\n{}. [L{}]({}) {}", index + 1, step.line, links.to(&step.file, step.line), step.note.trim()));
    }
    text
}

pub fn comment_body(finding: &FindingToPublish, links: &LineLinks) -> String {
    let mut body = format!(
        "**{}** · {} · {}\n\n{}",
        finding.title.trim(),
        severity_label(finding.severity),
        finding.category.trim(),
        finding.explanation.trim()
    );
    if !finding.trace.is_empty() {
        body.push_str(&format!("\n\n{}", trace_markdown(&finding.trace, links)));
    }
    if let Some(change) = &finding.suggested_change {
        body.push_str(&format!("\n\n**Suggested change:** {}", change.description.trim()));
        if !change.diff.trim().is_empty() {
            body.push_str(&format!("\n\n```diff\n{}\n```", change.diff.trim_end()));
        }
    }
    body
}

fn summary_body(total: usize, in_summary: &[&FindingToPublish], links: &LineLinks) -> String {
    let mut body = format!(
        "{total} finding{} from a Claude Code review.",
        if total == 1 { "" } else { "s" }
    );
    if !in_summary.is_empty() {
        body.push_str(" These are on lines this pull request doesn't change, so they can't be inline comments:");
        for finding in in_summary {
            body.push_str(&format!("\n\n---\n\n`{}`\n\n{}", location_of(finding), comment_body(finding, links)));
        }
    }
    body
}

/// Why an approval can't go out, when the pull request's head is no longer
/// the commit the run reviewed: approving would let through commits nobody
/// reviewed, including any pushed from Skillflow after applying findings.
pub fn approval_blocker(reviewed_sha: &str, current_head_sha: &str) -> Option<String> {
    (reviewed_sha != current_head_sha).then(|| {
        format!(
            "The pull request has new commits since the reviewed one ({} is now {}), so Skillflow won't approve it: \
             nobody reviewed them. Run the workflow again, then approve. Commenting and requesting changes still work.",
            short_sha(reviewed_sha),
            short_sha(current_head_sha),
        )
    })
}

fn short_sha(sha: &str) -> &str {
    sha.get(..7).unwrap_or(sha)
}

/// A comment with its finding's diagram above the steps it draws, or at its
/// end when the user's edits took out the steps' heading.
fn with_diagram(body: &str, diagram: Option<&DraftDiagram>) -> String {
    let Some(diagram) = diagram else { return body.to_string() };
    match body.split_once(TRACE_HEADING) {
        Some((before, steps)) => format!("{before}{TRACE_HEADING}{}\n\n{steps}", diagram.mermaid),
        None => format!("{body}\n\n{}", diagram.mermaid),
    }
}

/// The summary, followed by the diagram of each finding written into it,
/// named by its location: the summary may hold several findings' steps.
fn summary_with_diagrams(draft: &ReviewDraft) -> String {
    let mut body = draft.body.clone();
    for diagram in draft.diagrams.iter().filter(|diagram| draft.summary_finding_ids.contains(&diagram.finding_id)) {
        body.push_str(&format!("\n\n---\n\n**How `{}` happens**\n\n{}", diagram.location, diagram.mermaid));
    }
    body
}

/// The body of `POST repos/{repository}/pulls/{number}/reviews`, with the
/// diagrams the user kept.
pub fn review_payload(draft: &ReviewDraft, decision: Decision) -> Value {
    let diagram_of = |finding_id: &str| draft.diagrams.iter().find(|diagram| diagram.finding_id == finding_id);
    let event = match decision {
        Decision::Approve => "APPROVE",
        Decision::Comment => "COMMENT",
        Decision::RequestChanges => "REQUEST_CHANGES",
    };
    json!({
        "commit_id": draft.commit_sha,
        "event": event,
        "body": summary_with_diagrams(draft),
        "comments": draft.comments.iter().map(|comment| json!({
            "path": comment.path,
            "line": comment.line,
            "side": "RIGHT",
            "body": with_diagram(&comment.body, diagram_of(&comment.finding_id)),
        })).collect::<Vec<_>>(),
    })
}

/// Every finding in the draft, inline or in the summary.
pub fn published_finding_ids(draft: &ReviewDraft) -> Vec<String> {
    draft
        .comments
        .iter()
        .map(|comment| comment.finding_id.clone())
        .chain(draft.summary_finding_ids.iter().cloned())
        .collect()
}

#[cfg(test)]
mod tests;
