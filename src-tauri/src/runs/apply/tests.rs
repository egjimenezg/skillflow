use serde_json::json;

use super::{interpret, prompt, results_from, validate, ApplyRequest, FindingResult, FindingToApply, Outcome};
use crate::runs::claude::{ResultMessage, Turn};
use crate::runs::findings::Severity;
use crate::runs::StepOutcome;

fn finding(id: &str) -> FindingToApply {
    FindingToApply {
        id: id.into(),
        severity: Severity::Minor,
        title: "Unchecked index".into(),
        explanation: "Panics on an empty list.".into(),
        file: "src/list.rs".into(),
        line: 12,
        suggested_change: None,
        trace: Vec::new(),
    }
}

fn request(findings: Vec<FindingToApply>) -> ApplyRequest {
    ApplyRequest {
        application_id: "apply-1".into(),
        repository: "octo/app".into(),
        pull_number: 7,
        base_ref: "main".into(),
        head_sha: "a".repeat(40),
        findings,
    }
}

fn turn(result: Option<ResultMessage>, cancelled: bool) -> Turn {
    Turn { result, session_id: Some("s-1".into()), cancelled, stderr: String::new(), questions: Vec::new() }
}

fn succeeded_with(structured_output: serde_json::Value) -> Option<ResultMessage> {
    Some(ResultMessage {
        succeeded: true,
        subtype: "success".into(),
        text: "Done.".into(),
        cost_usd: Some(0.3),
        structured_output: Some(structured_output),
    })
}

#[test]
fn keeps_one_result_per_requested_finding_in_order() {
    let reported = json!({ "results": [
        { "findingId": "made-up", "addressed": true, "note": "?" },
        { "findingId": "f-2", "addressed": false, "note": " The suggestion would break callers. " },
        { "findingId": "f-1", "addressed": true, "note": "Checked the length first." },
    ]});

    assert_eq!(
        results_from(&reported, &[finding("f-1"), finding("f-2"), finding("f-3")]),
        Ok(vec![
            FindingResult { finding_id: "f-1".into(), addressed: true, note: "Checked the length first.".into() },
            FindingResult { finding_id: "f-2".into(), addressed: false, note: "The suggestion would break callers.".into() },
            FindingResult {
                finding_id: "f-3".into(),
                addressed: false,
                note: "Claude Code didn't report on this finding.".into(),
            },
        ])
    );
}

#[test]
fn counts_what_was_addressed() {
    let reported = json!({ "results": [
        { "findingId": "f-1", "addressed": true, "note": "Fixed." },
        { "findingId": "f-2", "addressed": false, "note": "Not a bug." },
    ]});

    let outcome = interpret(turn(succeeded_with(reported), false), &[finding("f-1"), finding("f-2")]);

    assert_eq!(
        (outcome.status, outcome.summary.as_str(), outcome.results.len(), outcome.cost_usd),
        (StepOutcome::Succeeded, "Addressed 1 of 2 findings.", 2, Some(0.3))
    );
}

#[test]
fn a_cancelled_application_says_its_edits_stay() {
    let outcome = interpret(turn(None, true), &[finding("f-1")]);

    assert_eq!(
        outcome,
        Outcome {
            status: StepOutcome::Cancelled,
            summary: "Cancelled. Any edits made before that stay in the checkout.".into(),
            results: Vec::new(),
            cost_usd: None,
        }
    );
}

#[test]
fn fails_without_a_report() {
    let mut result = succeeded_with(json!({})).unwrap();
    result.structured_output = None;

    let outcome = interpret(turn(Some(result), false), &[finding("f-1")]);

    assert_eq!(
        (outcome.status, outcome.summary.as_str()),
        (StepOutcome::Failed, "Claude Code finished without reporting on the findings.")
    );
}

#[test]
fn lists_every_finding_in_the_prompt() {
    let text = prompt(&[finding("f-1"), finding("f-2")]);

    assert!(text.contains("\"id\": \"f-1\"") && text.contains("\"id\": \"f-2\"") && text.contains("\"line\": 12"));
}

#[test]
fn refuses_requests_it_cannot_apply() {
    let mut unknown_commit = request(vec![finding("f-1")]);
    unknown_commit.head_sha = "main".into();

    assert_eq!(
        (
            validate(&request(vec![finding("f-1")])),
            validate(&request(Vec::new())),
            validate(&unknown_commit),
        ),
        (
            Ok(()),
            Err("Queue at least one accepted finding for the next update.".to_string()),
            Err("The run's checkout commit is unknown. Run the workflow again.".to_string()),
        )
    );
}

/// Applies two real findings with your installed `claude` (costs money):
/// `cargo test applies_real_findings -- --ignored --nocapture`
#[test]
#[ignore]
fn applies_real_findings_in_a_scratch_checkout() {
    use std::process::Command;

    let data_dir = std::env::temp_dir().join(format!("skillflow-apply-{}", std::process::id()));
    let worktree = crate::runs::checkout::layout(&data_dir, "octo/app", 7).worktree;
    std::fs::create_dir_all(&worktree).unwrap();
    let git = |args: &[&str]| {
        let output = Command::new("git").arg("-C").arg(&worktree).args(args).output().unwrap();
        assert!(output.status.success(), "git {args:?}");
        String::from_utf8_lossy(&output.stdout).trim().to_string()
    };
    git(&["init", "--quiet"]);
    git(&["config", "user.email", "test@example.com"]);
    git(&["config", "user.name", "Test"]);
    std::fs::write(
        worktree.join("calc.py"),
        "def average(values):\n    return sum(values) / len(values)\n\n\ndef first(values):\n    return values[0]\n",
    )
    .unwrap();
    git(&["add", "."]);
    git(&["commit", "--quiet", "-m", "pull request head"]);
    git(&["update-ref", "refs/remotes/origin/main", "HEAD"]);

    let mut request = request(vec![
        FindingToApply {
            id: "run-1:review:0".into(),
            title: "average() divides by zero on an empty list".into(),
            explanation: "len(values) is 0 for an empty list, so this raises ZeroDivisionError.".into(),
            file: "calc.py".into(),
            line: 2,
            ..finding("")
        },
        FindingToApply {
            id: "run-1:review:1".into(),
            title: "first() raises IndexError on an empty list".into(),
            explanation: "Return None for an empty list instead.".into(),
            file: "calc.py".into(),
            line: 6,
            ..finding("")
        },
    ]);
    request.head_sha = git(&["rev-parse", "HEAD"]);

    let (_cancel, cancelled) = tokio::sync::watch::channel(false);
    let send = |event: super::ApplicationEvent| println!("  {event:?}");
    let finished = tauri::async_runtime::block_on(super::apply(&request, &data_dir, cancelled, &send));
    println!("{finished:#?}");

    let super::ApplicationEvent::Finished { status, results, changes, .. } = finished else {
        panic!("apply returns its finished event");
    };
    assert_eq!(status, StepOutcome::Succeeded);
    assert_eq!(results.iter().map(|result| result.finding_id.as_str()).collect::<Vec<_>>(), ["run-1:review:0", "run-1:review:1"]);
    assert!(changes.is_some_and(|diff| diff.contains("calc.py")));
    assert_eq!(git(&["rev-parse", "HEAD"]), request.head_sha, "nothing is committed");
    std::fs::remove_dir_all(&data_dir).unwrap();
}
