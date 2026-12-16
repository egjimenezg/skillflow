use std::collections::HashSet;

use serde_json::json;

use super::{
    approval_blocker, comment_body, commentable_lines, draft, published_finding_ids, review_payload, trace_diagram,
    validate_publish_request, DraftComment, DraftRequest, FindingToPublish, LineLinks, PublishRequest, ReviewDraft,
};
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
    ];

    let body = comment_body(&traced, &LineLinks { repository: "octo/app", commit: HEAD });

    assert!(body.contains(&format!(
        "1. [`src/api.rs:4`](https://github.com/octo/app/blob/{HEAD}/src/api.rs#L4) Passes the request's items through.\n\
         2. [`src/list.rs:11`](https://github.com/octo/app/blob/{HEAD}/src/list.rs#L11) Indexes them without a check."
    )), "{body}");
}

#[test]
fn posts_a_comment_review_on_the_new_side() {
    let review = ReviewDraft {
        commit_sha: HEAD.into(),
        body: "1 finding.".into(),
        comments: vec![DraftComment { finding_id: "a".into(), path: "src/list.rs".into(), line: 11, body: "Hi".into() }],
        summary_finding_ids: vec!["b".into()],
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
        draft: ReviewDraft { commit_sha: HEAD.into(), body: " ".into(), comments: Vec::new(), summary_finding_ids: Vec::new() },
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
        draft: ReviewDraft { commit_sha: HEAD.into(), body: String::new(), comments: Vec::new(), summary_finding_ids: Vec::new() },
        decision,
    };

    assert_eq!(
        (validate_publish_request(&review(Decision::Approve)), validate_publish_request(&review(Decision::RequestChanges))),
        (Ok(()), Err("GitHub needs a summary to request changes. Write what the author should change.".to_string())),
    );
}

#[test]
fn sends_the_chosen_decision_as_the_review_event() {
    let review = ReviewDraft { commit_sha: HEAD.into(), body: "Fix it.".into(), comments: Vec::new(), summary_finding_ids: Vec::new() };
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
fn draws_the_trace_as_a_mermaid_flowchart_with_a_box_per_file() {
    let trace = vec![
        TraceStep { file: "src/api.rs".into(), line: 4, note: "Passes the request's items through.".into() },
        TraceStep { file: "src/list.rs".into(), line: 9, note: "Reads `items[0]` as \"first\" <T> & #1.".into() },
        TraceStep { file: "src/api.rs".into(), line: 20, note: "Returns it.".into() },
    ];

    assert_eq!(
        trace_diagram(&trace),
        Some(
            "```mermaid\n\
             flowchart TB\n\
             \x20 subgraph file1[\"src/api.rs\"]\n\
             \x20   step1[\"1 · line 4<br/>Passes the request's items through.\"]\n\
             \x20   step3[\"3 · line 20<br/>Returns it.\"]\n\
             \x20 end\n\
             \x20 subgraph file2[\"src/list.rs\"]\n\
             \x20   step2[\"2 · line 9<br/>Reads items[0] as #34;first#34; #60;T#62; #38; #35;1.\"]\n\
             \x20 end\n\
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
    let note = format!("{} overflowing words", "word ".repeat(19));
    let trace = vec![
        TraceStep { file: "a.rs".into(), line: 1, note },
        TraceStep { file: "a.rs".into(), line: 2, note: "Ends here.".into() },
    ];

    let diagram = trace_diagram(&trace).unwrap();

    assert!(diagram.contains(&format!("step1[\"1 · line 1<br/>{}…\"]", "word ".repeat(19).trim_end())), "{diagram}");
}

#[test]
fn a_one_step_trace_gets_no_diagram() {
    let one = vec![TraceStep { file: "a.rs".into(), line: 1, note: "Fails.".into() }];

    assert_eq!((trace_diagram(&one), trace_diagram(&[])), (None, None));
}

#[test]
fn puts_the_diagram_above_the_linked_steps_in_a_comment() {
    let mut traced = finding("a", "src/list.rs", 11);
    traced.trace = vec![
        TraceStep { file: "src/api.rs".into(), line: 4, note: "Passes the items through.".into() },
        TraceStep { file: "src/list.rs".into(), line: 11, note: "Indexes them.".into() },
    ];

    let body = comment_body(&traced, &LineLinks { repository: "octo/app", commit: HEAD });

    let diagram_at = body.find("```mermaid").unwrap();
    let list_at = body.find("1. [`src/api.rs:4`]").unwrap();
    assert!(body.find("**How it happens**").unwrap() < diagram_at && diagram_at < list_at, "{body}");
}
