use serde_json::{json, Value};

use super::{from_structured_output, report_schema, Decision, Finding, Severity, SuggestedChange, TraceStep, Verdict};

#[test]
fn attaches_the_step_identity_to_each_reported_finding() {
    let output = json!({
        "findings": [{
            "severity": "important",
            "category": "correctness",
            "title": "add subtracts",
            "explanation": "add(2, 3) returns -1.",
            "file": "calc.py",
            "line": 2,
            "suggestedChange": { "description": "Add instead.", "diff": "-    return a - b\n+    return a + b" },
            "trace": [
                { "file": "main.py", "line": 4, "note": "total = add(2, 3)" },
                { "file": "calc.py", "line": 2, "note": "returns a - b" }
            ]
        }]
    });

    let report = from_structured_output(&output, "run-1", "node-a", "code-review").unwrap();

    assert_eq!(
        report.findings,
        vec![Finding {
            id: "run-1:node-a:0".into(),
            node_id: "node-a".into(),
            skill_name: "code-review".into(),
            severity: Severity::Important,
            label: None,
            category: "correctness".into(),
            title: "add subtracts".into(),
            explanation: "add(2, 3) returns -1.".into(),
            file: "calc.py".into(),
            line: 2,
            suggested_change: Some(SuggestedChange {
                description: "Add instead.".into(),
                diff: "-    return a - b\n+    return a + b".into(),
            }),
            trace: vec![
                TraceStep { file: "main.py".into(), line: 4, note: "total = add(2, 3)".into() },
                TraceStep { file: "calc.py".into(), line: 2, note: "returns a - b".into() },
            ],
            diagram: None,
        }]
    );
}

#[test]
fn rejects_output_that_does_not_match_the_report_shape() {
    let output = json!({ "findings": [{ "severity": "blocker", "title": "?" }] });

    assert_eq!(
        from_structured_output(&output, "run-1", "node-a", "code-review"),
        Err("The skill's findings didn't match the expected format.".to_string())
    );
}

#[test]
fn serializes_findings_with_the_webview_field_names() {
    let finding = from_structured_output(
        &json!({ "findings": [{
            "severity": "nit", "category": "naming", "title": "t", "explanation": "e",
            "file": "a.ts", "line": 0, "suggestedChange": null
        }] }),
        "r",
        "n",
        "s",
    )
    .unwrap()
    .findings
    .remove(0);

    let keys: Vec<String> = serde_json::to_value(finding)
        .unwrap()
        .as_object()
        .unwrap()
        .keys()
        .cloned()
        .collect();

    assert_eq!(
        keys,
        ["category", "diagram", "explanation", "file", "id", "label", "line", "nodeId", "severity", "skillName", "suggestedChange", "title", "trace"]
    );
}

#[test]
fn schema_is_valid_json_requiring_every_finding_field() {
    let schema: Value = serde_json::from_str(&report_schema()).unwrap();

    assert_eq!(
        schema.pointer("/properties/findings/items/required"),
        Some(&json!(["severity", "label", "category", "title", "explanation", "file", "line", "suggestedChange", "trace", "diagram"]))
    );
    assert_eq!(schema.pointer("/required"), Some(&json!(["verdict", "findings"])));
}

#[test]
fn keeps_only_trace_steps_that_name_a_line() {
    let steps: Vec<_> = (1..=12).map(|line| json!({ "file": "a.rs", "line": line, "note": "step" })).collect();
    let mut trace = vec![json!({ "file": " ", "line": 3, "note": "no file" }), json!({ "file": "a.rs", "line": 0, "note": "no line" })];
    trace.extend(steps);
    let output = json!({ "findings": [{
        "severity": "minor", "category": "correctness", "title": "t", "explanation": "e",
        "file": "a.rs", "line": 9, "suggestedChange": null, "trace": trace
    }] });

    let finding = from_structured_output(&output, "r", "n", "s").unwrap().findings.remove(0);

    assert_eq!(finding.trace.iter().map(|step| step.line).collect::<Vec<_>>(), (1..=8).collect::<Vec<_>>());
}

#[test]
fn accepts_a_finding_reported_without_a_trace() {
    let output = json!({ "findings": [{
        "severity": "nit", "category": "naming", "title": "t", "explanation": "e",
        "file": "a.ts", "line": 1, "suggestedChange": null
    }] });

    assert_eq!(from_structured_output(&output, "r", "n", "s").unwrap().findings[0].trace, Vec::new());
}

fn finding_of(severity: &str, label: serde_json::Value) -> Value {
    json!({
        "severity": severity, "label": label, "category": "correctness", "title": "t", "explanation": "e",
        "file": "a.rs", "line": 1, "suggestedChange": null, "trace": []
    })
}

#[test]
fn keeps_the_skills_own_label_for_a_finding() {
    let output = json!({ "verdict": null, "findings": [
        finding_of("critical", json!("  Required ")),
        finding_of("minor", json!(" ")),
        finding_of("minor", json!("x".repeat(41))),
        finding_of("nit", Value::Null),
    ] });

    let report = from_structured_output(&output, "r", "n", "s").unwrap();

    assert_eq!(
        report.findings.iter().map(|finding| (finding.severity, finding.label.clone())).collect::<Vec<_>>(),
        vec![
            (Severity::Critical, Some("Required".to_string())),
            (Severity::Minor, None),
            (Severity::Minor, None),
            (Severity::Nit, None),
        ]
    );
}

#[test]
fn keeps_the_verdict_the_skill_gave() {
    let output = json!({
        "verdict": { "decision": "approve", "reason": " Looks good once the nit is fixed. " },
        "findings": [finding_of("nit", Value::Null)]
    });

    assert_eq!(
        from_structured_output(&output, "r", "n", "s").unwrap().verdict,
        Verdict { decision: Decision::Approve, reason: "Looks good once the nit is fixed.".into(), from_skill: true }
    );
}

#[test]
fn works_out_a_verdict_from_the_findings_when_the_skill_gave_none() {
    let verdict_for = |findings: Vec<Value>| {
        from_structured_output(&json!({ "verdict": null, "findings": findings }), "r", "n", "s").unwrap().verdict
    };

    assert_eq!(
        [
            verdict_for(vec![finding_of("critical", Value::Null), finding_of("important", Value::Null), finding_of("nit", Value::Null)]),
            verdict_for(vec![finding_of("minor", Value::Null)]),
            verdict_for(vec![]),
        ],
        [
            Verdict { decision: Decision::RequestChanges, reason: "2 critical or important findings.".into(), from_skill: false },
            Verdict { decision: Decision::Comment, reason: "1 minor finding or nit, none blocking.".into(), from_skill: false },
            Verdict { decision: Decision::Approve, reason: "No findings.".into(), from_skill: false },
        ]
    );
}

#[test]
fn a_verdict_without_a_reason_is_worked_out_instead() {
    let output = json!({ "verdict": { "decision": "approve", "reason": "  " }, "findings": [finding_of("important", Value::Null)] });

    assert_eq!(from_structured_output(&output, "r", "n", "s").unwrap().verdict.decision, Decision::RequestChanges);
}

#[test]
fn keeps_the_diagram_explaining_the_bug_once_it_holds_together() {
    let reported = |edges: Value| json!({ "findings": [{
        "severity": "important", "category": "correctness", "title": "t", "explanation": "e",
        "file": "a.rs", "line": 3, "suggestedChange": null, "trace": [],
        "diagram": {
            "nodes": [
                { "id": "n1", "kind": "input", "label": "Call", "detail": null, "file": null, "line": null },
                { "id": "n2", "kind": "failure", "label": "Panics", "detail": null, "file": "a.rs", "line": 3 }
            ],
            "edges": edges
        }
    }] });
    let diagram_of = |output: Value| from_structured_output(&output, "r", "n", "s").unwrap().findings.remove(0).diagram;

    let joined = diagram_of(reported(json!([{ "from": "n1", "to": "n2", "label": null }])));
    let unjoined = diagram_of(reported(json!([{ "from": "n1", "to": "elsewhere", "label": null }])));

    assert_eq!((joined.map(|diagram| diagram.nodes.len()), unjoined), (Some(2), None));
}
