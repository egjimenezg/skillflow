use serde_json::json;

use super::{answer_schema, interpret, prompt, FindingToExplain};
use crate::runs::claude::{ResultMessage, Turn};
use crate::runs::excerpts::Excerpt;
use crate::runs::findings::TraceStep;

fn finding() -> FindingToExplain {
    FindingToExplain {
        title: "Divides by zero".into(),
        explanation: "`average` divides by `len(values)`.".into(),
        file: "stats.py".into(),
        line: 2,
        trace: vec![TraceStep { file: "stats.py".into(), line: 2, note: "Divides.".into() }],
    }
}

fn turn(structured_output: serde_json::Value) -> Turn {
    Turn {
        result: Some(ResultMessage { succeeded: true, subtype: "success".into(), text: String::new(), cost_usd: Some(0.1), structured_output: Some(structured_output) }),
        session_id: None,
        cancelled: false,
        stderr: String::new(),
        questions: Vec::new(),
    }
}

#[test]
fn shows_the_code_with_the_line_each_step_points_at_marked() {
    let excerpt = Excerpt {
        file: "stats.py".into(),
        line: 2,
        found: true,
        unavailable: None,
        start_line: 1,
        lines: vec!["def average(values):".into(), "    return sum(values) / len(values)".into()],
    };

    let asked = prompt(&finding(), &[excerpt]);

    assert!(asked.contains("stats.py (line 2):\n```\n     1| def average(values):\n→    2|     return sum(values) / len(values)\n```"), "{asked}");
}

#[test]
fn returns_a_diagram_that_holds_together_and_explains_one_that_doesnt() {
    let node = |id: &str, kind: &str| json!({ "id": id, "kind": kind, "label": id, "detail": null, "file": null, "line": null });
    let joined = json!({ "diagram": { "nodes": [node("a", "input"), node("b", "failure")], "edges": [{ "from": "a", "to": "b", "label": null }] } });
    let unjoined = json!({ "diagram": { "nodes": [node("a", "input"), node("b", "failure")], "edges": [] } });

    assert_eq!(
        (interpret(turn(joined)).map(|explained| (explained.diagram.nodes.len(), explained.cost_usd)), interpret(turn(unjoined)).map(|_| ())),
        (Ok((2, Some(0.1))), Err("Claude Code's diagram didn't hold together: its boxes weren't joined. Try again.".to_string()))
    );
}

#[test]
fn requires_a_diagram_in_the_answer() {
    let schema: serde_json::Value = serde_json::from_str(&answer_schema()).unwrap();

    assert_eq!((&schema["required"], &schema["properties"]["diagram"]["type"]), (&json!(["diagram"]), &json!("object")));
}

#[test]
fn reads_codex_s_answer_with_the_tokens_it_used_and_says_why_none_came() {
    use crate::runs::codex::CodexSession;
    let session = |failure: Option<&str>| CodexSession { cancelled: false, failure: failure.map(String::from), tokens: Some(900), stderr: String::new() };
    let answer = r#"{"diagram":{"nodes":[{"id":"a","kind":"input","label":"a","detail":null,"file":null,"line":null},{"id":"b","kind":"failure","label":"b","detail":null,"file":null,"line":null}],"edges":[{"from":"a","to":"b","label":null}]}}"#;

    assert_eq!(
        (
            super::interpret_codex(session(None), Some(answer.into())).map(|explained| (explained.diagram.nodes.len(), explained.tokens)),
            super::interpret_codex(session(Some("model not found")), None).map(|_| ()),
        ),
        (Ok((2, Some(900))), Err("Codex stopped without a diagram: model not found".to_string()))
    );
}
