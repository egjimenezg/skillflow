use std::collections::BTreeMap;

use chrono::{TimeZone, Utc};

use super::{execution_order, save, validate, Position, TemplateDraft, TemplateView, TemplatesFile, Workflow, WorkflowEdge, WorkflowNode};
use crate::runs::SkillKind;

fn node(id: &str, kind: SkillKind, x: f64, y: f64) -> WorkflowNode {
    WorkflowNode {
        id: id.into(),
        skill_id: format!("/skills/{id}/SKILL.md"),
        skill_name: format!("skill-{id}"),
        kind,
        position: Position { x, y },
        input: None,
    }
}

fn edge(from: &str, to: &str) -> WorkflowEdge {
    WorkflowEdge { id: format!("{from}->{to}"), from: from.into(), to: to.into() }
}

fn workflow(nodes: Vec<WorkflowNode>, edges: Vec<WorkflowEdge>) -> Workflow {
    Workflow { nodes: nodes.into_iter().map(|node| (node.id.clone(), node)).collect::<BTreeMap<_, _>>(), edges }
}

fn ids(order: Vec<&WorkflowNode>) -> Vec<&str> {
    order.into_iter().map(|node| node.id.as_str()).collect()
}

#[test]
fn orders_steps_by_stage_then_by_canvas_position() {
    // fmt → (lint above review) → summary, the same order graph.ts gives.
    let graph = workflow(
        vec![
            node("fmt", SkillKind::Transform, 0.0, 0.0),
            node("review", SkillKind::Review, 200.0, 100.0),
            node("lint", SkillKind::Review, 200.0, -100.0),
            node("summary", SkillKind::Review, 400.0, 0.0),
        ],
        vec![edge("fmt", "review"), edge("fmt", "lint"), edge("review", "summary"), edge("lint", "summary")],
    );

    assert_eq!(ids(execution_order(&graph).unwrap()), ["fmt", "lint", "review", "summary"]);
}

#[test]
fn refuses_a_loop() {
    let graph = workflow(
        vec![node("a", SkillKind::Review, 0.0, 0.0), node("b", SkillKind::Review, 1.0, 0.0)],
        vec![edge("a", "b"), edge("b", "a")],
    );

    assert_eq!(
        execution_order(&graph).map(ids),
        Err("The workflow's connections form a loop, so its steps have no order.".to_string())
    );
}

#[test]
fn refuses_workflows_a_run_could_not_take() {
    let one = |node: WorkflowNode| workflow(vec![node], vec![]);
    let mut renamed = node("a", SkillKind::Review, 0.0, 0.0);
    renamed.skill_name = "review --dangerously-skip-permissions".into();
    let mut unplaced = node("a", SkillKind::Review, 0.0, 0.0);
    unplaced.position.x = f64::NAN;

    let cases = [
        ("", one(node("a", SkillKind::Review, 0.0, 0.0))),
        ("Empty", workflow(vec![], vec![])),
        ("Flag", one(renamed)),
        ("Unplaced", one(unplaced)),
        ("Dangling", workflow(vec![node("a", SkillKind::Review, 0.0, 0.0)], vec![edge("a", "gone")])),
        ("Self", workflow(vec![node("a", SkillKind::Review, 0.0, 0.0)], vec![edge("a", "a")])),
    ];

    for (name, graph) in cases {
        assert!(validate(name, &graph).is_err(), "{name} should be refused");
    }
}

#[test]
fn prices_a_run_at_every_step_budget_cap() {
    // A review step may need a second, resumed turn to report its findings.
    let graph = workflow(
        vec![node("fmt", SkillKind::Transform, 0.0, 0.0), node("review", SkillKind::Review, 1.0, 0.0)],
        vec![edge("fmt", "review")],
    );
    let template = super::Template { id: "t".into(), name: "T".into(), updated_at: Utc::now(), workflow: graph };

    let view = TemplateView::of(template);

    assert_eq!((view.step_count, view.worst_case_cost_usd), (2, 15.0));
}

#[test]
fn saves_overwrites_by_id_and_refuses_a_second_template_with_the_same_name() {
    let folder = std::env::temp_dir().join(format!("skillflow-templates-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&folder);
    let file = TemplatesFile::load(folder.join("templates.json"));
    let now = Utc.with_ymd_and_hms(2026, 12, 7, 9, 0, 0).unwrap();
    let graph = || workflow(vec![node("a", SkillKind::Review, 0.0, 0.0)], vec![]);

    let saved = save(&file, TemplateDraft { id: None, name: " Review ".into(), workflow: graph() }, now).unwrap();
    let duplicate = save(&file, TemplateDraft { id: None, name: "review".into(), workflow: graph() }, now);
    let overwritten = save(&file, TemplateDraft { id: Some(saved.id.clone()), name: "Review".into(), workflow: graph() }, now);

    assert_eq!(
        (
            saved.name.as_str(),
            duplicate,
            overwritten.map(|template| template.id == saved.id),
            file.read().unwrap().templates.len(),
        ),
        (
            "Review",
            Err("A template named \"Review\" already exists. Overwrite it, or choose another name.".to_string()),
            Ok(true),
            1,
        )
    );
}

#[test]
fn reads_a_version_1_step_without_input_and_keeps_an_input_it_is_given() {
    let old: WorkflowNode = serde_json::from_value(serde_json::json!({
        "id": "a", "skillId": "/skills/a/SKILL.md", "skillName": "notes", "kind": "transform", "position": { "x": 0, "y": 0 }
    }))
    .unwrap();
    let with_input = WorkflowNode { input: Some("in Spanish".into()), ..old.clone() };

    assert_eq!(old.input, None);
    assert_eq!(validate("Notes", &workflow(vec![with_input], vec![])), Ok(()));
    assert_eq!(
        validate("Notes", &workflow(vec![WorkflowNode { input: Some("x".repeat(4001)), ..old }], vec![])),
        Err("The input for notes is longer than 4000 characters.".to_string())
    );
}
