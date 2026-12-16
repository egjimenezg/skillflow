use serde_json::{json, Value};

use super::{schema, usable, BugDiagram, DiagramEdge, DiagramNode, NodeKind};

fn node(id: &str, kind: NodeKind, label: &str) -> DiagramNode {
    DiagramNode { id: id.into(), kind, label: label.into(), detail: None, file: None, line: None }
}

fn edge(from: &str, to: &str, label: Option<&str>) -> DiagramEdge {
    DiagramEdge { from: from.into(), to: to.into(), label: label.map(str::to_string) }
}

#[test]
fn keeps_a_diagram_that_holds_together() {
    let diagram = BugDiagram {
        nodes: vec![
            node("n1", NodeKind::Input, "GET /stats"),
            node("n2", NodeKind::Decision, "Any items?"),
            node("n3", NodeKind::Failure, "Divides by zero"),
        ],
        edges: vec![edge("n1", "n2", None), edge("n2", "n3", Some("no"))],
    };

    assert_eq!(usable(Some(diagram.clone())), Some(diagram));
}

#[test]
fn tidies_texts_and_keeps_a_place_only_with_both_file_and_line() {
    let diagram = BugDiagram {
        nodes: vec![
            DiagramNode { id: " n1 ".into(), kind: NodeKind::State, label: " `items` is [] ".into(), detail: Some("  ".into()), file: Some("a.rs".into()), line: None },
            DiagramNode { id: "n2".into(), kind: NodeKind::Failure, label: "Panics".into(), detail: Some(" On index 0. ".into()), file: Some(" a.rs ".into()), line: Some(4) },
        ],
        edges: vec![edge("n1", "n2", Some(" "))],
    };

    assert_eq!(
        usable(Some(diagram)),
        Some(BugDiagram {
            nodes: vec![
                DiagramNode { id: "n1".into(), kind: NodeKind::State, label: "`items` is []".into(), detail: None, file: None, line: None },
                DiagramNode { id: "n2".into(), kind: NodeKind::Failure, label: "Panics".into(), detail: Some("On index 0.".into()), file: Some("a.rs".into()), line: Some(4) },
            ],
            edges: vec![edge("n1", "n2", None)],
        })
    );
}

#[test]
fn drops_edges_that_join_nothing_and_nodes_without_a_label_or_with_a_taken_id() {
    let diagram = BugDiagram {
        nodes: vec![
            node("n1", NodeKind::Input, "Call"),
            node("n1", NodeKind::Step, "Again"),
            node("n2", NodeKind::Step, " "),
            node("n3", NodeKind::Failure, "Fails"),
        ],
        edges: vec![edge("n1", "n2", None), edge("n1", "n1", None), edge("n1", "gone", None), edge("n1", "n3", None), edge("n1", "n3", Some("again"))],
    };

    assert_eq!(
        usable(Some(diagram)),
        Some(BugDiagram { nodes: vec![node("n1", NodeKind::Input, "Call"), node("n3", NodeKind::Failure, "Fails")], edges: vec![edge("n1", "n3", None)] })
    );
}

#[test]
fn drops_a_diagram_with_nothing_joined() {
    let lonely = BugDiagram { nodes: vec![node("n1", NodeKind::Failure, "Fails"), node("n2", NodeKind::Step, "Runs")], edges: Vec::new() };

    assert_eq!((usable(Some(lonely)), usable(None)), (None, None));
}

#[test]
fn schema_allows_null_and_requires_every_field() {
    let schema = schema();
    let object: &Value = &schema["anyOf"][1];

    assert_eq!(
        (
            &schema["anyOf"][0],
            &object["required"],
            &object["properties"]["nodes"]["items"]["required"],
            &object["properties"]["edges"]["items"]["required"],
        ),
        (
            &json!({ "type": "null" }),
            &json!(["nodes", "edges"]),
            &json!(["id", "kind", "label", "detail", "file", "line"]),
            &json!(["from", "to", "label"]),
        )
    );
}
