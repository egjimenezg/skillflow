use std::collections::HashSet;

use serde_json::json;

use super::{
    approval_blocker, bug_flowchart, comment_body, commentable_lines, draft, published_finding_ids, review_payload, trace_diagram,
    validate_publish_request, DraftComment, DraftDiagram, DraftRequest, FindingToPublish, LineLinks, PublishRequest,
    ReviewDraft,
};
use crate::runs::bug_diagram::{BugDiagram, DiagramEdge, DiagramNode, NodeKind};
use crate::runs::findings::{Decision, Severity, SuggestedChange, TraceStep};

const HEAD: &str = "0123456789abcdef0123456789abcdef01234567";

/// `src/list.rs` changes lines 10–13 of its new side (an added line among
/// context); `old.rs` is deleted.
const DIFF: &str = "\
diff --git a/src/list.rs b/src/list.rs
index 1111111..2222222 100644
--- a/src/list.rs
+++ b/src/list.rs
@@ -10,3 +10,4 @@ fn first() {
     let items = load();
-    items[0]
+    let first = items[0];
+    first
 }
diff --git a/old.rs b/old.rs
deleted file mode 100644
--- a/old.rs
+++ /dev/null
@@ -1,2 +0,0 @@
-fn gone() {}
-
";

fn finding(id: &str, file: &str, line: u32) -> FindingToPublish {
    FindingToPublish {
        id: id.into(),
        severity: Severity::Important,
        category: "correctness".into(),
        title: "Indexes an empty list".into(),
        explanation: "load() can return no items.".into(),
        file: file.into(),
        line,
        suggested_change: None,
        trace: Vec::new(),
        diagram: None,
    }
}

fn request(findings: Vec<FindingToPublish>) -> DraftRequest {
    DraftRequest { repository: "octo/app".into(), base_ref: "main".into(), head_sha: HEAD.into(), findings }
}

#[test]
fn reads_the_new_side_lines_of_each_hunk() {
    let lines = commentable_lines(DIFF);

    assert_eq!(
        (lines.get("src/list.rs"), lines.contains_key("old.rs")),
        (Some(&HashSet::from([10, 11, 12, 13])), false)
    );
}

#[test]
fn pins_findings_on_diff_lines_and_summarises_the_rest() {
    let review = draft(
        &request(vec![finding("a", "src/list.rs", 11), finding("b", "src/list.rs", 40), finding("c", "README.md", 0)]),
        DIFF,
    );

    assert_eq!(
        (
            review.comments.iter().map(|comment| (comment.finding_id.as_str(), comment.line)).collect::<Vec<_>>(),
            review.summary_finding_ids.clone(),
            review.commit_sha.as_str(),
        ),
        (vec![("a", 11)], vec!["b".to_string(), "c".to_string()], HEAD)
    );
    assert!(review.body.starts_with("3 findings from a Claude Code review."));
    assert!(review.body.contains("`src/list.rs:40`") && review.body.contains("`README.md`"));
}

#[test]
fn writes_a_finding_as_markdown_with_its_suggested_change() {
    let mut with_change = finding("a", "src/list.rs", 11);
    with_change.suggested_change = Some(SuggestedChange {
        description: "Use first().".into(),
        diff: "-    items[0]\n+    items.first()\n".into(),
    });

    assert_eq!(
        comment_body(&with_change, &LineLinks { repository: "octo/app", commit: HEAD }),
        "**Indexes an empty list** · Important · correctness\n\nload() can return no items.\n\n\
         **Suggested change:** Use first().\n\n```diff\n-    items[0]\n+    items.first()\n```"
    );
}

#[test]
fn lists_the_trace_with_links_to_the_reviewed_commit() {
    let mut traced = finding("a", "src/list.rs", 11);
    traced.trace = vec![
        TraceStep { file: "src/api.rs".into(), line: 4, note: "Passes the request's items through.".into() },
        TraceStep { file: "src/list.rs".into(), line: 11, note: "Indexes them without a check.".into() },
        TraceStep { file: "src/list.rs".into(), line: 12, note: "Returns nothing.".into() },
    ];

    let body = comment_body(&traced, &LineLinks { repository: "octo/app", commit: HEAD });

    assert!(body.ends_with(&format!(
        "**How it happens**\n\n\
         In [`api.rs`](https://github.com/octo/app/blob/{HEAD}/src/api.rs \"src/api.rs\"):\n\n\
         1. [L4](https://github.com/octo/app/blob/{HEAD}/src/api.rs#L4) Passes the request's items through.\n\n\
         In [`list.rs`](https://github.com/octo/app/blob/{HEAD}/src/list.rs \"src/list.rs\"):\n\n\
         2. [L11](https://github.com/octo/app/blob/{HEAD}/src/list.rs#L11) Indexes them without a check.\n\
         3. [L12](https://github.com/octo/app/blob/{HEAD}/src/list.rs#L12) Returns nothing."
    )), "{body}");
}

#[test]
fn posts_a_comment_review_on_the_new_side() {
    let review = ReviewDraft {
        commit_sha: HEAD.into(),
        body: "1 finding.".into(),
        comments: vec![DraftComment { finding_id: "a".into(), path: "src/list.rs".into(), line: 11, body: "Hi".into() }],
        summary_finding_ids: vec!["b".into()],
        diagrams: Vec::new(),
    };

    assert_eq!(
        (review_payload(&review, Decision::Comment), published_finding_ids(&review)),
        (
            json!({
                "commit_id": HEAD,
                "event": "COMMENT",
                "body": "1 finding.",
                "comments": [{ "path": "src/list.rs", "line": 11, "side": "RIGHT", "body": "Hi" }],
            }),
            vec!["a".to_string(), "b".to_string()],
        )
    );
}

#[test]
fn refuses_a_review_github_would_reject() {
    let empty = PublishRequest {
        repository: "octo/app".into(),
        pull_number: 7,
        draft: ReviewDraft { commit_sha: HEAD.into(), body: " ".into(), comments: Vec::new(), summary_finding_ids: Vec::new(), diagrams: Vec::new() },
        decision: Decision::Comment,
    };

    let blank_comment = PublishRequest {
        draft: ReviewDraft {
            body: "1 finding.".into(),
            comments: vec![DraftComment { finding_id: "a".into(), path: "src/list.rs".into(), line: 11, body: "\n ".into() }],
            ..empty.draft.clone()
        },
        repository: empty.repository.clone(),
        pull_number: empty.pull_number,
        decision: Decision::Comment,
    };

    assert_eq!(validate_publish_request(&empty), Err("The review is empty.".to_string()));
    assert_eq!(
        validate_publish_request(&blank_comment),
        Err("The comment on src/list.rs:11 is empty. Write it, or publish without that finding.".to_string())
    );
}

#[test]
fn approves_with_no_summary_but_requests_changes_only_with_one() {
    let review = |decision| PublishRequest {
        repository: "octo/app".into(),
        pull_number: 7,
        draft: ReviewDraft { commit_sha: HEAD.into(), body: String::new(), comments: Vec::new(), summary_finding_ids: Vec::new(), diagrams: Vec::new() },
        decision,
    };

    assert_eq!(
        (validate_publish_request(&review(Decision::Approve)), validate_publish_request(&review(Decision::RequestChanges))),
        (Ok(()), Err("GitHub needs a summary to request changes. Write what the author should change.".to_string())),
    );
}

#[test]
fn sends_the_chosen_decision_as_the_review_event() {
    let review = ReviewDraft { commit_sha: HEAD.into(), body: "Fix it.".into(), comments: Vec::new(), summary_finding_ids: Vec::new(), diagrams: Vec::new() };
    let event = |decision| review_payload(&review, decision)["event"].clone();

    assert_eq!(
        [event(Decision::Approve), event(Decision::Comment), event(Decision::RequestChanges)],
        [json!("APPROVE"), json!("COMMENT"), json!("REQUEST_CHANGES")],
    );
}

#[test]
fn refuses_to_approve_commits_the_run_never_reviewed() {
    let newer = "fedcba9876543210fedcba9876543210fedcba98";

    assert_eq!(approval_blocker(HEAD, HEAD), None);
    assert_eq!(
        approval_blocker(HEAD, newer),
        Some(
            "The pull request has new commits since the reviewed one (0123456 is now fedcba9), so Skillflow won't approve it: \
             nobody reviewed them. Run the workflow again, then approve. Commenting and requesting changes still work."
                .to_string()
        )
    );
}

#[test]
fn draws_the_trace_as_a_small_flowchart_of_its_steps() {
    let trace = vec![
        TraceStep { file: "src/api.rs".into(), line: 4, note: "Passes the request's items through.".into() },
        TraceStep { file: "src/list.rs".into(), line: 9, note: "Reads `items[0]` as \"first\" <T> & #1.".into() },
        TraceStep { file: "src/api.rs".into(), line: 20, note: "Returns it.".into() },
    ];

    assert_eq!(
        trace_diagram(&trace),
        Some(
            "```mermaid\n\
             flowchart TD\n\
             \x20 step1[\"Passes the request's items through.<br/>api.rs:4\"]\n\
             \x20 step2[\"Reads items[0] as #34;first#34; #60;T#62; #38; #35;1.<br/>list.rs:9\"]\n\
             \x20 step3[\"Returns it.<br/>api.rs:20\"]\n\
             \x20 step1 --> step2 --> step3\n\
             \x20 classDef failing fill:#ffebe9,stroke:#cf222e,color:#82071e\n\
             \x20 class step3 failing\n\
             ```"
                .to_string()
        )
    );
}

#[test]
fn cuts_a_long_note_in_the_diagram_at_a_word() {
    let note = format!("{} overflowing words", "word ".repeat(11));
    let trace = vec![
        TraceStep { file: "a.rs".into(), line: 1, note },
        TraceStep { file: "a.rs".into(), line: 2, note: "Ends here.".into() },
    ];

    let diagram = trace_diagram(&trace).unwrap();

    assert!(diagram.contains(&format!("step1[\"{}…<br/>a.rs:1\"]", "word ".repeat(11).trim_end())), "{diagram}");
}

#[test]
fn a_one_step_trace_gets_no_diagram() {
    let one = vec![TraceStep { file: "a.rs".into(), line: 1, note: "Fails.".into() }];

    assert_eq!((trace_diagram(&one), trace_diagram(&[])), (None, None));
}

#[test]
fn offers_a_diagram_for_each_trace_without_putting_it_in_the_text() {
    let mut traced = finding("a", "src/list.rs", 11);
    traced.trace = vec![
        TraceStep { file: "src/api.rs".into(), line: 4, note: "Passes the items through.".into() },
        TraceStep { file: "src/list.rs".into(), line: 11, note: "Indexes them.".into() },
    ];

    let review = draft(&request(vec![traced.clone(), finding("b", "src/list.rs", 40)]), DIFF);

    assert_eq!(
        (
            review.diagrams.clone(),
            review.comments.iter().any(|comment| comment.body.contains("```mermaid")) || review.body.contains("```mermaid"),
        ),
        (
            vec![DraftDiagram { finding_id: "a".into(), location: "src/list.rs:11".into(), mermaid: trace_diagram(&traced.trace).unwrap() }],
            false,
        )
    );
}

#[test]
fn posts_each_kept_diagram_above_its_findings_steps() {
    let diagram = |finding_id: &str, location: &str| DraftDiagram {
        finding_id: finding_id.into(),
        location: location.into(),
        mermaid: "```mermaid\nflowchart TD\n```".into(),
    };
    let review = ReviewDraft {
        commit_sha: HEAD.into(),
        body: "2 findings.".into(),
        comments: vec![DraftComment {
            finding_id: "a".into(),
            path: "src/list.rs".into(),
            line: 11,
            body: "**Indexes**\n\n**How it happens**\n\n1. Step".into(),
        }],
        summary_finding_ids: vec!["b".into()],
        diagrams: vec![diagram("a", "src/list.rs:11"), diagram("b", "src/list.rs:40")],
    };

    let payload = review_payload(&review, Decision::Comment);

    assert_eq!(
        (payload["comments"][0]["body"].clone(), payload["body"].clone()),
        (
            json!("**Indexes**\n\n**How it happens**\n\n```mermaid\nflowchart TD\n```\n\n1. Step"),
            json!("2 findings.\n\n---\n\n**How `src/list.rs:40` happens**\n\n```mermaid\nflowchart TD\n```"),
        )
    );
}

#[test]
fn refuses_a_diagram_for_a_finding_not_in_the_review() {
    let review = PublishRequest {
        repository: "octo/app".into(),
        pull_number: 7,
        draft: ReviewDraft {
            commit_sha: HEAD.into(),
            body: "1 finding.".into(),
            comments: Vec::new(),
            summary_finding_ids: Vec::new(),
            diagrams: vec![DraftDiagram { finding_id: "gone".into(), location: "a.rs:1".into(), mermaid: "```mermaid\n```".into() }],
        },
        decision: Decision::Comment,
    };

    assert_eq!(validate_publish_request(&review), Err("A diagram in the review belongs to no finding in it.".to_string()));
}

fn explained_bug() -> BugDiagram {
    let node = |id: &str, kind, label: &str| DiagramNode { id: id.into(), kind, label: label.into(), detail: None, file: None, line: None };
    BugDiagram {
        nodes: vec![
            node("start", NodeKind::Input, "GET /stats"),
            node("any", NodeKind::Decision, "Any items?"),
            node("empty", NodeKind::State, "`items` is []"),
            DiagramNode { detail: Some("`total / len(items)` with no items.".into()), ..node("crash", NodeKind::Failure, "Divides by 0") },
            node("reply", NodeKind::Outcome, "500 to the client"),
        ],
        edges: vec![
            DiagramEdge { from: "start".into(), to: "any".into(), label: None },
            DiagramEdge { from: "any".into(), to: "empty".into(), label: Some("no".into()) },
            DiagramEdge { from: "empty".into(), to: "crash".into(), label: None },
            DiagramEdge { from: "crash".into(), to: "reply".into(), label: None },
        ],
    }
}

#[test]
fn draws_the_explained_bug_simply_with_a_shape_and_colour_per_kind_and_why_it_fails() {
    assert_eq!(
        bug_flowchart(&explained_bug()),
        "```mermaid\n\
         flowchart TD\n\
         \x20 n1[/\"GET /stats\"/]\n\
         \x20 n2{{\"Any items?\"}}\n\
         \x20 n3([\"items is []\"])\n\
         \x20 n4[\"Divides by 0<br/>total / len(items) with no items.\"]\n\
         \x20 n5[\"500 to the client\"]\n\
         \x20 n1 --> n2\n\
         \x20 n2 -->|\"no\"| n3\n\
         \x20 n3 --> n4\n\
         \x20 n4 --> n5\n\
         \x20 classDef starts fill:#ddf4ff,stroke:#0969da,color:#0a3069\n\
         \x20 class n1 starts\n\
         \x20 classDef checks fill:#fff8c5,stroke:#bf8700,color:#4d2d00\n\
         \x20 class n2 checks\n\
         \x20 classDef value fill:#fbefff,stroke:#8250df,color:#3e1f79\n\
         \x20 class n3 value\n\
         \x20 classDef failing fill:#ffebe9,stroke:#cf222e,color:#82071e\n\
         \x20 class n4 failing\n\
         \x20 classDef outcome fill:#f6f8fa,stroke:#57606a,color:#24292f\n\
         \x20 class n5 outcome\n\
         ```"
    );
}

#[test]
fn keeps_an_arrow_s_label_short() {
    let mut diagram = explained_bug();
    diagram.edges[1].label = Some("no, because the list came back empty from the API".into());

    assert!(bug_flowchart(&diagram).contains("n2 -->|\"no, because the list came…\"| n3"), "{}", bug_flowchart(&diagram));
}

#[test]
fn offers_the_explained_bug_over_the_trace_when_the_review_gave_one() {
    let mut explained = finding("a", "src/list.rs", 11);
    explained.trace = vec![
        TraceStep { file: "src/api.rs".into(), line: 4, note: "Passes the items through.".into() },
        TraceStep { file: "src/list.rs".into(), line: 11, note: "Indexes them.".into() },
    ];
    explained.diagram = Some(explained_bug());

    let review = draft(&request(vec![explained]), DIFF);

    assert_eq!(review.diagrams.iter().map(|diagram| diagram.mermaid.clone()).collect::<Vec<_>>(), vec![bug_flowchart(&explained_bug())]);
}
