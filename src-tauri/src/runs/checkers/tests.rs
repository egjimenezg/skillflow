use serde_json::json;

use super::{claude_models, codex_models_from, valid_model_name, validate, Agent, Checker, CheckerModel};

#[test]
fn lists_the_models_codex_offers_for_choosing_with_their_efforts() {
    let catalog = json!({ "models": [
        {
            "slug": "gpt-sol", "display_name": "GPT-Sol", "description": "Fast.", "visibility": "list",
            "default_reasoning_level": "low",
            "supported_reasoning_levels": [{ "effort": "low" }, { "effort": "high" }, { "effort": "warp" }]
        },
        { "slug": "gpt-hidden", "display_name": "Hidden", "visibility": "hide", "supported_reasoning_levels": [] },
        { "slug": "--yolo", "display_name": "Flag", "visibility": "list", "supported_reasoning_levels": [] },
        { "slug": "gpt-luna", "visibility": "list", "default_reasoning_level": "max", "supported_reasoning_levels": [{ "effort": "medium" }] }
    ]});

    assert_eq!(
        codex_models_from(&catalog.to_string()),
        Ok(vec![
            CheckerModel {
                id: "gpt-sol".into(),
                name: "GPT-Sol".into(),
                description: Some("Fast.".into()),
                efforts: vec!["low".into(), "high".into()],
                default_effort: Some("low".into()),
            },
            CheckerModel {
                id: "gpt-luna".into(),
                name: "gpt-luna".into(),
                description: None,
                efforts: vec!["medium".into()],
                default_effort: None,
            },
        ])
    );
}

#[test]
fn says_when_codex_lists_its_models_in_another_format() {
    assert_eq!(
        [codex_models_from("not json"), codex_models_from("{\"items\": []}")],
        [
            Err("Codex's model list wasn't in the expected format.".to_string()),
            Err("Codex's model list wasn't in the expected format.".to_string()),
        ]
    );
}

#[test]
fn offers_claude_codes_aliases_with_every_effort() {
    let models = claude_models();

    assert_eq!(
        (
            models.iter().map(|model| model.id.as_str()).collect::<Vec<_>>(),
            models[0].efforts.clone(),
            models[0].default_effort.clone(),
        ),
        (
            vec!["opus", "fable", "sonnet", "haiku"],
            vec!["low".to_string(), "medium".into(), "high".into(), "xhigh".into(), "max".into()],
            Some("high".to_string()),
        )
    );
}

#[test]
fn refuses_a_checker_that_cannot_be_passed_on() {
    let checker = |agent: Agent, model: &str, effort: &str| Checker { agent, model: model.into(), effort: effort.into() };

    assert_eq!(
        [
            validate(&checker(Agent::Claude, "opus", "xhigh")),
            validate(&checker(Agent::Codex, "gpt-sol", "ultra")),
            validate(&checker(Agent::Claude, "opus", "ultra")),
            validate(&checker(Agent::Codex, "--dangerously-bypass-approvals-and-sandbox", "low")),
            validate(&checker(Agent::Codex, "gpt sol", "low")),
        ],
        [
            Ok(()),
            Ok(()),
            Err("Claude Code has no effort called \"ultra\".".to_string()),
            Err("Choose a model to double-check with.".to_string()),
            Err("Choose a model to double-check with.".to_string()),
        ]
    );
    assert!(valid_model_name("claude-opus-5-5[1m]"));
}
