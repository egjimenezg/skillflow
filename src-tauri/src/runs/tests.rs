use serde_json::json;

use super::findings::{Decision, Verdict};
use super::{validate, valid_branch_name, valid_skill_name, ActiveRuns, RunEvent, RunRequest, StepOutcome};

fn request(overrides: serde_json::Value) -> RunRequest {
    let mut value = json!({
        "runId": "3f2b8c1e-0d4a-4c55-9a1e-6b2f0f7d9e10",
        "accountId": 1,
        "repository": "octo/app",
        "pullNumber": 7,
        "baseRef": "main",
        "steps": [{ "nodeId": "a1b2", "skillName": "code-review", "kind": "review" }]
    });
    value.as_object_mut().unwrap().extend(overrides.as_object().unwrap().clone());
    serde_json::from_value(value).unwrap()
}

#[test]
fn accepts_a_well_formed_request() {
    assert_eq!(validate(&request(json!({}))), Ok(()));
}

#[test]
fn rejects_requests_that_could_escape_their_command_or_refspec() {
    let cases = [
        json!({ "repository": "../../etc" }),
        json!({ "baseRef": "main:refs/heads/other" }),
        json!({ "runId": "a b" }),
        json!({ "steps": [] }),
        json!({ "steps": [{ "nodeId": "a1", "skillName": "review --dangerously-skip-permissions", "kind": "review" }] }),
    ];
    for case in cases {
        assert!(validate(&request(case.clone())).is_err(), "accepted {case}");
    }
}

#[test]
fn branch_names_follow_a_safe_subset_of_git_rules() {
    for accepted in ["main", "release/2026.12", "feat/pr-skill_workflows"] {
        assert!(valid_branch_name(accepted), "{accepted}");
    }
    for refused in ["", "-x", "/main", "a..b", "a//b", "a@{1}", "main.lock", "a b", "a:b", "main/"] {
        assert!(!valid_branch_name(refused), "{refused}");
    }
}

#[test]
fn skill_names_stay_a_single_command_word() {
    for accepted in ["code-review", "anthropic-skills:pdf", "my_skill.v2"] {
        assert!(valid_skill_name(accepted), "{accepted}");
    }
    for refused in ["", "-p", ":x", "a b", "a/b", "a\nb"] {
        assert!(!valid_skill_name(refused), "{refused:?}");
    }
}

#[test]
fn allows_one_run_per_pull_request_at_a_time() {
    let runs = ActiveRuns::default();
    runs.register("run-1", "octo/app#7").unwrap();

    assert_eq!(
        runs.register("run-2", "octo/app#7").err(),
        Some("Claude Code is already working on this pull request. Wait for it to finish, or cancel it.".to_string())
    );
    assert!(runs.register("run-3", "octo/app#8").is_ok());

    runs.finish("run-1");
    assert!(runs.register("run-4", "octo/app#7").is_ok());
}

#[test]
fn cancelling_flips_the_run_switch() {
    let runs = ActiveRuns::default();
    let cancelled = runs.register("run-1", "octo/app#7").unwrap();

    runs.cancel("run-1");

    assert!(*cancelled.borrow());
}

#[test]
fn events_serialize_with_the_webview_tag_and_field_names() {
    let event = RunEvent::StepFinished {
        node_id: "a1".into(),
        status: StepOutcome::Succeeded,
        summary: "Done.".into(),
        findings: Vec::new(),
        verdict: Some(Verdict { decision: Decision::RequestChanges, reason: "One blocker.".into(), from_skill: true }),
        cost_usd: Some(0.25),
    };

    assert_eq!(
        serde_json::to_value(event).unwrap(),
        json!({
            "type": "stepFinished", "nodeId": "a1", "status": "succeeded", "summary": "Done.", "findings": [],
            "verdict": { "decision": "requestChanges", "reason": "One blocker.", "fromSkill": true },
            "costUsd": 0.25
        })
    );
}

#[test]
fn a_second_review_needs_a_full_commit_to_start_from() {
    assert_eq!(validate(&request(json!({ "reviewSince": "b".repeat(40) }))), Ok(()));
    assert_eq!(
        validate(&request(json!({ "reviewSince": "HEAD~1" }))),
        Err("The commit to review the changes since is invalid.".into())
    );
}

#[test]
fn refuses_step_input_that_cannot_be_sent() {
    let step_with = |input: String| json!({ "steps": [{ "nodeId": "a1b2", "skillName": "notes", "kind": "transform", "input": input }] });

    assert_eq!(validate(&request(step_with("in Spanish\nfor v2".into()))), Ok(()));
    assert_eq!(
        validate(&request(step_with("x".repeat(4001)))),
        Err("The input for notes is longer than 4000 characters.".into())
    );
    assert_eq!(
        validate(&request(step_with("bell\u{7}".into()))),
        Err("The input for notes has characters that can't be sent to it.".into())
    );
}
