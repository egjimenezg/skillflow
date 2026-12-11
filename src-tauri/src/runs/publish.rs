//! Publishes findings for the pull request's author, as one GitHub review.
//!
//! First a draft: each finding becomes a comment pinned to its file and line
//! when that line is part of the pull request's diff (GitHub refuses inline
//! comments anywhere else), and goes in the review's summary otherwise. The
//! user sees that draft, can edit the summary and every comment, and
//! publishes exactly it as a "Comment" review, through the GitHub CLI's
//! login. Nothing in it says which skill reported a finding.

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::findings::{Severity, SuggestedChange, TraceStep};
use super::{valid_branch_name, valid_commit};
use crate::valid_repository;

const MAX_FINDINGS: usize = 100;
const MAX_BODY_LENGTH: usize = 60_000;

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
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishedReview {
    pub url: String,
    pub finding_ids: Vec<String>,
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
    if draft.comments.is_empty() && draft.body.trim().is_empty() {
        return Err("The review is empty.".into());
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
    Ok(())
}

/// Places each finding inline when GitHub allows it, in the summary otherwise.
pub fn draft(request: &DraftRequest, pull_request_diff: &str) -> ReviewDraft {
    let commentable = commentable_lines(pull_request_diff);
    let links = LineLinks { repository: &request.repository, commit: &request.head_sha };
    let mut comments = Vec::new();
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
    }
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
        format!("https://github.com/{}/blob/{}/{file}#L{line}", self.repository, self.commit)
    }
}

/// The trace as a numbered list, each step linked to its line.
fn trace_markdown(trace: &[TraceStep], links: &LineLinks) -> String {
    let steps: Vec<String> = trace
        .iter()
        .enumerate()
        .map(|(index, step)| {
            format!("{}. [`{}:{}`]({}) {}", index + 1, step.file, step.line, links.to(&step.file, step.line), step.note.trim())
        })
        .collect();
    format!("**How it happens**\n\n{}", steps.join("\n"))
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
            let location = if finding.line > 0 { format!("{}:{}", finding.file, finding.line) } else { finding.file.clone() };
            body.push_str(&format!("\n\n---\n\n`{location}`\n\n{}", comment_body(finding, links)));
        }
    }
    body
}

/// The body of `POST repos/{repository}/pulls/{number}/reviews`.
pub fn review_payload(draft: &ReviewDraft) -> Value {
    json!({
        "commit_id": draft.commit_sha,
        "event": "COMMENT",
        "body": draft.body,
        "comments": draft.comments.iter().map(|comment| json!({
            "path": comment.path,
            "line": comment.line,
            "side": "RIGHT",
            "body": comment.body,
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
