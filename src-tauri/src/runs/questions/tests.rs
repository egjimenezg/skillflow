use serde_json::json;
use tokio::sync::watch;

use super::{from_reply, from_tool_input, Answers, QuestionOption, StepQuestion};

#[test]
fn reads_questions_sent_as_a_list_or_as_a_json_string() {
    let questions = json!([
        { "question": "Which release?", "header": "Release", "multiSelect": false,
          "options": [{ "label": "v2", "description": "The current one" }, { "label": "v3" }, { "label": " " }] },
        { "question": "  ", "options": [] }
    ]);
    let expected = vec![StepQuestion {
        question: "Which release?".into(),
        header: Some("Release".into()),
        options: vec![
            QuestionOption { label: "v2".into(), description: Some("The current one".into()) },
            QuestionOption { label: "v3".into(), description: None },
        ],
        multi_select: false,
    }];

    assert_eq!(from_tool_input(&json!({ "questions": questions })), expected);
    assert_eq!(from_tool_input(&json!({ "questions": questions.to_string() })), expected);
    assert_eq!(from_tool_input(&json!({ "questions": "not json" })), vec![]);
}

#[test]
fn hands_the_answer_to_the_step_that_waits_for_it() {
  tauri::async_runtime::block_on(async {
    let answers = Answers::default();
    let (_cancel, mut cancelled) = watch::channel(false);

    let (waited, refused) = tokio::join!(answers.wait("run-1", "node-a", &mut cancelled), async {
        tokio::task::yield_now().await;
        let refused = (answers.answer("run-1", "node-b", "no".into()), answers.answer("run-2", "node-a", "no".into()));
        answers.answer("run-1", "node-a", "v3".into()).unwrap();
        refused
    });

    assert_eq!(
        (waited, refused),
        (
            Ok("v3".to_string()),
            (
                Err("Another step of this run is the one waiting for an answer.".to_string()),
                Err("This step isn't waiting for an answer anymore.".to_string())
            )
        )
    );
    assert_eq!(answers.answer("run-1", "node-a", "late".into()), Err("This step isn't waiting for an answer anymore.".to_string()));
  });
}

#[test]
fn stops_waiting_when_the_run_is_cancelled() {
  tauri::async_runtime::block_on(async {
    let answers = Answers::default();
    let (cancel, mut cancelled) = watch::channel(false);

    let (waited, ()) = tokio::join!(answers.wait("run-1", "node-a", &mut cancelled), async {
        tokio::task::yield_now().await;
        cancel.send(true).unwrap();
    });

    assert_eq!(waited, Err("The run was cancelled.".to_string()));
  });
}

#[test]
fn reads_the_questions_a_reply_ends_with() {
    let reply = "I need one thing first.\n\n```skillflow-questions\n{\"questions\": [{\"question\": \"Which release?\"}]}\n```\n";
    let question = StepQuestion { question: "Which release?".into(), header: None, options: vec![], multi_select: false };

    assert_eq!(from_reply(reply), Some(("I need one thing first.".to_string(), vec![question])));
    assert_eq!(from_reply("All done."), None);
    assert_eq!(from_reply("```skillflow-questions\n{\"questions\": []}\n```"), None);
    assert_eq!(from_reply("```skillflow-questions\nnot json\n```"), None);
}
