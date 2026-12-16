use std::path::Path;

use super::{exec_arguments, interpret_line, CodexUpdate};

#[test]
fn runs_codex_read_only_with_the_chosen_model_and_effort_and_the_prompt_last() {
    let arguments = exec_arguments(
        "--check this",
        Path::new("/data/check-1"),
        "gpt-sol",
        "high",
        Path::new("/data/schema.json"),
        Path::new("/data/answer.json"),
    );

    assert_eq!(
        arguments.iter().map(|argument| argument.to_string_lossy().into_owned()).collect::<Vec<_>>(),
        [
            "exec", "--json", "--sandbox", "read-only", "--ephemeral", "--ignore-rules", "--skip-git-repo-check", "--model", "gpt-sol",
            "--config", "model_reasoning_effort=\"high\"", "--config", "approval_policy=\"never\"",
            "--output-schema", "/data/schema.json", "--output-last-message", "/data/answer.json",
            "--cd", "/data/check-1", "--", "--check this",
        ]
    );
}

#[test]
fn shows_what_codex_does_from_its_events() {
    let lines = [
        r#"{"type":"thread.started","thread_id":"t-1"}"#,
        r#"{"type":"item.started","item":{"id":"i1","type":"command_execution","command":"/bin/zsh -lc 'nl -ba stats.py'","status":"in_progress"}}"#,
        r#"{"type":"item.completed","item":{"id":"i0","type":"agent_message","text":"I'll read stats.py.\nThen decide."}}"#,
        r#"{"type":"item.completed","item":{"id":"i3","type":"agent_message","text":"{\"verdict\": \"confirmed\"}"}}"#,
        r#"{"type":"turn.completed","usage":{"input_tokens":74166,"cached_input_tokens":49152,"output_tokens":174}}"#,
        r#"{"type":"turn.failed","error":{"message":"The model is not supported."}}"#,
        "not json",
    ];

    assert_eq!(
        lines.iter().map(|line| interpret_line(line)).collect::<Vec<_>>(),
        vec![
            None,
            Some(CodexUpdate::Activity("Ran nl -ba stats.py".into())),
            Some(CodexUpdate::Activity("I'll read stats.py.".into())),
            None,
            Some(CodexUpdate::Tokens(74_340)),
            Some(CodexUpdate::Failed("The model is not supported.".into())),
            None,
        ]
    );
}
