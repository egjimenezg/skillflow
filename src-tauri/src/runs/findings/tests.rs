use serde_json::{json, Value};

use super::{from_structured_output, report_schema, Finding, Severity, SuggestedChange, TraceStep};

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

    let findings = from_structured_output(&output, "run-1", "node-a", "code-review").unwrap();

    assert_eq!(
        findings,
        vec![Finding {
            id: "run-1:node-a:0".into(),
            node_id: "node-a".into(),
            skill_name: "code-review".into(),
            severity: Severity::Important,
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
        ["category", "explanation", "file", "id", "line", "nodeId", "severity", "skillName", "suggestedChange", "title", "trace"]
    );
}

#[test]
fn schema_is_valid_json_requiring_every_finding_field() {
    let schema: Value = serde_json::from_str(&report_schema()).unwrap();

    assert_eq!(
        schema.pointer("/properties/findings/items/required"),
        Some(&json!(["severity", "category", "title", "explanation", "file", "line", "suggestedChange", "trace"]))
    );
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

    let finding = from_structured_output(&output, "r", "n", "s").unwrap().remove(0);

    assert_eq!(finding.trace.iter().map(|step| step.line).collect::<Vec<_>>(), (1..=8).collect::<Vec<_>>());
}

#[test]
fn accepts_a_finding_reported_without_a_trace() {
    let output = json!({ "findings": [{
        "severity": "nit", "category": "naming", "title": "t", "explanation": "e",
        "file": "a.ts", "line": 1, "suggestedChange": null
    }] });

    assert_eq!(from_structured_output(&output, "r", "n", "s").unwrap()[0].trace, Vec::new());
}
