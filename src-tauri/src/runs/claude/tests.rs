use serde_json::json;

use super::{
    add_costs, application_arguments, describe_tool_use, finish_step, interpret_line, report_arguments, resolve_command,
    answer_arguments, input_request, slash_commands_in_init, step_arguments, InputRequest, ResultMessage, StepContext,
    StepEnd, StepResult, StepTurn, StreamUpdate, Turn,
};
use crate::runs::questions::{QuestionOption, StepQuestion};
use crate::runs::{RunStepRequest, SkillKind, StepOutcome};

const WORKTREE: &str = "/data/worktrees/octo/app/7";

fn context() -> StepContext<'static> {
    StepContext { run_id: "run-1", repository: "octo/app", pull_number: 7, base_ref: "main", review_since: None }
}

fn step(kind: SkillKind) -> RunStepRequest {
    RunStepRequest { node_id: "node-a".into(), skill_name: "code-review".into(), kind, input: None }
}

/// A real step's result, which these tests expect without questions.
fn finished(end: StepEnd) -> StepResult {
    match end {
        StepEnd::Finished(result) => result,
        StepEnd::NeedsInput(asked) => panic!("The step asked: {:?}", asked.questions),
    }
}

fn result(subtype: &str, text: &str, structured_output: Option<serde_json::Value>) -> ResultMessage {
    ResultMessage {
        succeeded: subtype == "success",
        subtype: subtype.into(),
        text: text.into(),
        cost_usd: Some(0.19),
        structured_output,
    }
}

#[test]
fn reads_the_command_list_from_the_init_event() {
    let line = json!({ "type": "system", "subtype": "init", "slash_commands": ["clear", "code-review"] }).to_string();

    assert_eq!(slash_commands_in_init(&line), Some(vec!["clear".to_string(), "code-review".to_string()]));
    assert_eq!(slash_commands_in_init(r#"{"type":"assistant"}"#), None);
}

#[test]
fn resolves_skills_by_exact_or_unique_plugin_prefixed_name() {
    let commands: Vec<String> = ["code-review", "anthropic-skills:pdf", "a:dup", "b:dup"].map(String::from).to_vec();

    assert_eq!(resolve_command(&commands, "code-review"), Some("code-review"));
    assert_eq!(resolve_command(&commands, "pdf"), Some("anthropic-skills:pdf"));
    assert_eq!(resolve_command(&commands, "dup"), None);
    assert_eq!(resolve_command(&commands, "missing"), None);
}

#[test]
fn review_steps_are_read_only_and_report_through_the_schema() {
    let arguments = step_arguments("code-review", None, SkillKind::Review, &context());
    let value_after = |flag: &str| {
        arguments.iter().position(|argument| argument == flag).map(|index| arguments[index + 1].as_str())
    };

    assert_eq!(&arguments[..2], ["-p", "/code-review"]);
    assert_eq!(
        (value_after("--permission-mode"), value_after("--setting-sources"), value_after("--permission-prompts")),
        (Some("dontAsk"), Some("user"), Some("none"))
    );
    assert!(!value_after("--allowedTools").unwrap().contains("Edit"));
    assert!(value_after("--json-schema").is_some());
    assert!(arguments.contains(&"--strict-mcp-config".to_string()));
}

#[test]
fn transform_steps_may_edit_and_have_no_schema() {
    let arguments = step_arguments("refactor", None, SkillKind::Transform, &context());

    assert!(arguments.windows(2).any(|pair| pair == ["--permission-mode", "acceptEdits"]));
    assert!(arguments.iter().any(|argument| argument.contains("Edit,Write")));
    assert!(!arguments.contains(&"--json-schema".to_string()));
}

#[test]
fn an_application_may_edit_stays_isolated_and_reports_through_its_schema() {
    let arguments = application_arguments("Address these findings", &context(), "{\"type\":\"object\"}".into());
    let value_after = |flag: &str| {
        arguments.iter().position(|argument| argument == flag).map(|index| arguments[index + 1].as_str())
    };

    assert_eq!(
        (
            &arguments[..2],
            value_after("--permission-mode"),
            value_after("--setting-sources"),
            value_after("--json-schema"),
        ),
        (
            &["-p".to_string(), "Address these findings".to_string()][..],
            Some("acceptEdits"),
            Some("user"),
            Some("{\"type\":\"object\"}"),
        )
    );
    assert!(value_after("--append-system-prompt").unwrap().contains("Don't commit, push or open pull requests."));
}

#[test]
fn the_report_turn_resumes_the_review_session_with_the_schema() {
    let arguments = report_arguments("s-1", &context());

    assert!(arguments[1].starts_with("Report every finding"));
    assert!(arguments.windows(2).any(|pair| pair == ["--resume", "s-1"]));
    assert!(arguments.windows(2).any(|pair| pair == ["--permission-mode", "dontAsk"]));
    assert!(arguments.contains(&"--json-schema".to_string()));
}

#[test]
fn a_step_costs_what_all_its_turns_cost() {
    let skill_turn = Some(result("success", "prose findings", None));
    let report_turn = Some(result("success", "", Some(json!({ "findings": [] }))));

    let combined = add_costs(&skill_turn, report_turn).unwrap();

    assert_eq!(
        (combined.cost_usd, combined.structured_output),
        (Some(0.38), Some(json!({ "findings": [] })))
    );
}

#[test]
fn turns_stream_events_into_session_activity_and_result_updates() {
    let init = json!({ "type": "system", "subtype": "init", "session_id": "s-1" }).to_string();
    let assistant = json!({ "type": "assistant", "message": { "content": [
        { "type": "text", "text": "\nLooking at the diff first.\nMore detail." },
        { "type": "tool_use", "name": "Read", "input": { "file_path": format!("{WORKTREE}/src/App.tsx") } }
    ] } })
    .to_string();
    let finished = json!({
        "type": "result", "subtype": "success", "is_error": false, "result": "ok",
        "total_cost_usd": 0.19, "structured_output": { "findings": [] }
    })
    .to_string();

    let updates: Vec<StreamUpdate> =
        [init, assistant, finished, "not json".to_string()].iter().flat_map(|line| interpret_line(line, WORKTREE)).collect();

    assert_eq!(
        updates,
        vec![
            StreamUpdate::Session("s-1".into()),
            StreamUpdate::Activity("Looking at the diff first.".into()),
            StreamUpdate::ToolCall("Read src/App.tsx".into()),
            StreamUpdate::Finished(result("success", "ok", Some(json!({ "findings": [] })))),
        ]
    );
}

#[test]
fn treats_an_error_result_as_unsuccessful() {
    let line = json!({ "type": "result", "subtype": "success", "is_error": true, "result": "Not logged in" }).to_string();

    let updates = interpret_line(&line, WORKTREE);

    assert!(matches!(&updates[..], [StreamUpdate::Finished(message)] if !message.succeeded));
}

#[test]
fn describes_tool_calls_briefly() {
    let cases = [
        ("Bash", json!({ "command": "git diff origin/main...HEAD" }), "Run git diff origin/main...HEAD"),
        ("Grep", json!({ "pattern": "TODO" }), "Search for TODO"),
        ("StructuredOutput", json!({ "findings": [] }), "Report findings"),
        ("WebSearch", json!({ "query": "x" }), "WebSearch"),
    ];
    for (name, input, expected) in cases {
        assert_eq!(describe_tool_use(name, &input, WORKTREE), expected);
    }
}

#[test]
fn a_review_step_succeeds_with_its_findings() {
    let output = json!({ "findings": [{
        "severity": "minor", "category": "naming", "title": "t", "explanation": "e",
        "file": "a.ts", "line": 3, "suggestedChange": null
    }] });

    let finished = finish_step(&step(SkillKind::Review), &context(), Some(result("success", "", Some(output))), false, "");

    assert_eq!(
        (finished.outcome, finished.summary.as_str(), finished.findings.len(), finished.findings[0].id.as_str()),
        (StepOutcome::Succeeded, "Reported 1 finding.", 1, "run-1:node-a:0")
    );
}

#[test]
fn a_review_step_without_structured_output_fails() {
    let finished = finish_step(&step(SkillKind::Review), &context(), Some(result("success", "Looks fine", None)), false, "");

    assert_eq!(finished, StepResult::failed("The skill finished without reporting findings.", Some(0.19)));
}

#[test]
fn a_transform_step_reports_claudes_summary() {
    let finished = finish_step(
        &step(SkillKind::Transform),
        &context(),
        Some(result("success", "  Renamed three helpers.  ", None)),
        false,
        "",
    );

    assert_eq!(
        finished,
        StepResult {
            outcome: StepOutcome::Succeeded,
            summary: "Renamed three helpers.".into(),
            findings: vec![],
            verdict: None,
            cost_usd: Some(0.19),
        }
    );
}

#[test]
fn explains_how_a_step_failed() {
    let over_budget = finish_step(&step(SkillKind::Transform), &context(), Some(result("error_max_budget_usd", "", None)), false, "");
    let no_result = finish_step(&step(SkillKind::Transform), &context(), None, false, "warning\nError: not logged in\n");

    assert_eq!(
        (over_budget.summary.as_str(), no_result.summary.as_str()),
        ("Stopped at the step's $5 budget.", "Claude Code exited without a result: Error: not logged in")
    );
}

#[test]
fn cancellation_wins_over_whatever_the_step_reported() {
    let finished = finish_step(&step(SkillKind::Review), &context(), Some(result("success", "", None)), true, "");

    assert_eq!((finished.outcome, finished.summary.as_str()), (StepOutcome::Cancelled, "Cancelled."));
}

/// Runs a real transform step and a real review step with the installed
/// Claude Code, against a scratch repository with a small diff. It costs
/// money and needs a logged-in `claude`, so it only runs on request:
/// `cargo test runs_real_steps -- --ignored --nocapture`
#[test]
#[ignore]
fn runs_real_steps_against_a_scratch_repository() {
    use std::process::Command;

    let repository = std::env::temp_dir().join(format!("skillflow-steps-{}", std::process::id()));
    std::fs::create_dir_all(&repository).unwrap();
    let git = |args: &[&str]| {
        let status = Command::new("git").arg("-C").arg(&repository).args(args).status().unwrap();
        assert!(status.success(), "git {args:?}");
    };
    git(&["init", "--quiet"]);
    git(&["config", "user.email", "test@example.com"]);
    git(&["config", "user.name", "Test"]);
    std::fs::write(repository.join("calc.py"), "def add(a, b):\n    return a + b\n").unwrap();
    git(&["add", "."]);
    git(&["commit", "--quiet", "-m", "base"]);
    git(&["update-ref", "refs/remotes/origin/main", "HEAD"]);
    std::fs::write(
        repository.join("calc.py"),
        "def add(a, b):\n    return a + b\n\n\ndef average(values):\n    total = 0\n    for value in values:\n        total = total + value\n    result = total / len(values)\n    return result\n",
    )
    .unwrap();
    git(&["commit", "--quiet", "-am", "add average"]);

    let context = StepContext { run_id: "e2e", repository: "octo/app", pull_number: 1, base_ref: "main", review_since: None };
    let report = |progress: super::StepProgress| match progress {
        super::StepProgress::Session(id) => println!("  session {id}"),
        super::StepProgress::Activity(text) => println!("  · {text}"),
    };

    tauri::async_runtime::block_on(async {
        let tools = &crate::environment::tools().await.unwrap();
        let commands = super::available_commands(tools, &repository).await.unwrap();
        let (_cancel, mut cancelled) = tokio::sync::watch::channel(false);

        for (skill, kind) in [("simplify", SkillKind::Transform), ("code-review", SkillKind::Review)] {
            let command = resolve_command(&commands, skill).unwrap();
            let step = RunStepRequest { node_id: skill.into(), skill_name: skill.into(), kind, input: None };
            println!("{skill}:");
            let turn = StepTurn::Begin { command: command.into() };
            let result = finished(super::run_step(tools, &repository, turn, &step, &context, &mut cancelled, &report).await);
            println!("  => {:?} ${:?}: {}", result.outcome, result.cost_usd, result.summary);
            for finding in &result.findings {
                println!("  [{:?}] {}:{} {}", finding.severity, finding.file, finding.line, finding.title);
            }
            assert_eq!(result.outcome, StepOutcome::Succeeded, "{skill}");
        }
    });

    let diff = Command::new("git").arg("-C").arg(&repository).args(["diff", "--stat"]).output().unwrap();
    println!("worktree changes after the transform step:\n{}", String::from_utf8_lossy(&diff.stdout));
    std::fs::remove_dir_all(&repository).unwrap();
}

/// Runs a real review of a bug that spans two files and prints each finding's
/// trace, with your installed `claude` (it costs money):
/// `cargo test traces_a_real_cross_file_bug -- --ignored --nocapture`
#[test]
#[ignore]
fn traces_a_real_cross_file_bug() {
    use std::process::Command;

    let repository = std::env::temp_dir().join(format!("skillflow-trace-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&repository);
    std::fs::create_dir_all(&repository).unwrap();
    let git = |args: &[&str]| {
        let status = Command::new("git").arg("-C").arg(&repository).args(args).status().unwrap();
        assert!(status.success(), "git {args:?}");
    };
    git(&["init", "--quiet"]);
    git(&["config", "user.email", "test@example.com"]);
    git(&["config", "user.name", "Test"]);
    std::fs::write(repository.join("stats.py"), "def average(values):\n    return sum(values) / len(values)\n").unwrap();
    git(&["add", "."]);
    git(&["commit", "--quiet", "-m", "base"]);
    git(&["update-ref", "refs/remotes/origin/main", "HEAD"]);
    std::fs::write(
        repository.join("report.py"),
        "from stats import average\n\n\ndef summary(orders):\n    paid = [order.total for order in orders if order.paid]\n    return f\"Average paid order: {average(paid):.2f}\"\n",
    )
    .unwrap();
    git(&["add", "."]);
    git(&["commit", "--quiet", "-m", "add an order summary"]);

    let context = StepContext { run_id: "trace", repository: "octo/app", pull_number: 1, base_ref: "main", review_since: None };
    let report = |progress: super::StepProgress| {
        if let super::StepProgress::Activity(text) = progress {
            println!("  · {text}");
        }
    };
    tauri::async_runtime::block_on(async {
        let tools = &crate::environment::tools().await.unwrap();
        let commands = super::available_commands(tools, &repository).await.unwrap();
        let (_cancel, mut cancelled) = tokio::sync::watch::channel(false);
        let command = resolve_command(&commands, "code-review").unwrap();
        let step = RunStepRequest { node_id: "review".into(), skill_name: "code-review".into(), kind: SkillKind::Review, input: None };
        let turn = StepTurn::Begin { command: command.into() };
        let result = finished(super::run_step(tools, &repository, turn, &step, &context, &mut cancelled, &report).await);
        println!("=> {:?} ${:?}: {}", result.outcome, result.cost_usd, result.summary);
        println!("verdict: {:?}", result.verdict);
        for finding in &result.findings {
            println!("[{:?} / {:?}] {}:{} {}", finding.severity, finding.label, finding.file, finding.line, finding.title);
            for (index, step) in finding.trace.iter().enumerate() {
                println!("    {}. {}:{} {}", index + 1, step.file, step.line, step.note);
            }
        }
        assert_eq!(result.outcome, StepOutcome::Succeeded);
        assert!(result.verdict.is_some(), "a review step always ends with a verdict");
    });
    std::fs::remove_dir_all(&repository).unwrap();
}

/// Free: `/clear` needs no model turn. Checks that the plugin Skillflow writes
/// for an added skill folder makes its skills available to a step.
#[test]
#[ignore]
fn loads_the_skills_of_an_added_folder() {
    use crate::skills::folders::{plugin_directories, SkillFolder};

    let scratch = std::env::temp_dir().join(format!("skillflow-folder-plugin-{}", std::process::id()));
    let folder = scratch.join("team-skills");
    std::fs::create_dir_all(folder.join("folder-probe")).unwrap();
    std::fs::write(folder.join("folder-probe").join("SKILL.md"), "---\nname: folder-probe\ndescription: Says hello.\n---\nSay hello.\n").unwrap();
    let added = SkillFolder { path: folder.to_string_lossy().into_owned(), name: "team-skills".into() };

    let commands = tauri::async_runtime::block_on(async {
        let plugin_dirs = plugin_directories(&[added], &scratch.join("data")).unwrap();
        let tools = crate::environment::Tools { plugin_dirs, ..crate::environment::tools().await.unwrap() };
        super::available_commands(&tools, &scratch).await.unwrap()
    });
    std::fs::remove_dir_all(&scratch).unwrap();

    assert_eq!(resolve_command(&commands, "team-skills:folder-probe"), Some("team-skills:folder-probe"));
}

#[test]
fn a_second_review_looks_only_at_the_changes_since_the_previous_one() {
    let since = "a".repeat(40);
    let second = StepContext { review_since: Some(&since), ..context() };
    let instructions = |kind: SkillKind, context: &StepContext| {
        let arguments = step_arguments("code-review", None, kind, context);
        let index = arguments.iter().position(|argument| argument == "--append-system-prompt").unwrap();
        arguments[index + 1].clone()
    };

    assert!(instructions(SkillKind::Review, &second).contains(&format!("`git diff {since}..HEAD`")));
    assert!(!instructions(SkillKind::Review, &context()).contains("second review"));
    assert!(!instructions(SkillKind::Transform, &second).contains("second review"));
}

#[test]
fn a_step_gives_its_skill_the_input_as_arguments() {
    let with_input = step_arguments("release-notes", Some("  since v2.3, in Spanish \n"), SkillKind::Transform, &context());
    let blank = step_arguments("release-notes", Some("   "), SkillKind::Transform, &context());

    assert_eq!((with_input[1].as_str(), blank[1].as_str()), ("/release-notes since v2.3, in Spanish", "/release-notes"));
}

#[test]
fn reads_a_question_the_skill_asked() {
    let line = json!({ "type": "assistant", "message": { "content": [{
        "type": "tool_use", "name": "AskUserQuestion",
        "input": { "questions": [{ "question": "Which release?", "options": [{ "label": "v3" }] }] }
    }] } })
    .to_string();

    assert_eq!(
        interpret_line(&line, WORKTREE),
        vec![StreamUpdate::Question(vec![StepQuestion {
            question: "Which release?".into(),
            header: None,
            options: vec![QuestionOption { label: "v3".into(), description: None }],
            multi_select: false,
        }])]
    );
}

#[test]
fn a_turn_that_ended_with_a_question_waits_for_the_answer() {
    let question = StepQuestion { question: "Which release?".into(), header: None, options: vec![], multi_select: false };
    let turn = |questions: Vec<StepQuestion>, cancelled: bool, session_id: Option<&str>| Turn {
        result: Some(result("success", "I need to know which release.", None)),
        session_id: session_id.map(str::to_string),
        cancelled,
        stderr: String::new(),
        questions,
    };

    assert_eq!(
        input_request(&turn(vec![question.clone()], false, Some("s-1"))),
        Some(InputRequest {
            session_id: "s-1".into(),
            questions: vec![question.clone()],
            message: "I need to know which release.".into(),
            cost_usd: Some(0.19),
        })
    );
    assert_eq!(input_request(&turn(vec![], false, Some("s-1"))), None);
    assert_eq!(input_request(&turn(vec![question.clone()], true, Some("s-1"))), None);
    assert_eq!(input_request(&turn(vec![question], false, None)), None);
}

#[test]
fn an_answer_resumes_the_step_session() {
    let arguments = answer_arguments("s-1", "v3, please", SkillKind::Review, &context());

    assert_eq!(
        (arguments[1].as_str(), &arguments[arguments.len() - 2..]),
        ("v3, please", &["--resume".to_string(), "s-1".to_string()][..])
    );
    assert!(arguments.contains(&"--json-schema".to_string()));
}

/// Costs money: a real step that asks, then goes on with the answer.
#[test]
#[ignore]
fn pauses_a_real_step_for_an_answer() {
    use crate::skills::folders::{plugin_directories, SkillFolder};

    let scratch = std::env::temp_dir().join(format!("skillflow-question-{}", std::process::id()));
    let folder = scratch.join("team-skills");
    std::fs::create_dir_all(folder.join("pick-colour")).unwrap();
    std::fs::write(
        folder.join("pick-colour").join("SKILL.md"),
        "---\nname: pick-colour\ndescription: Writes the user's favourite colour to colour.txt.\n---\n\
         Ask the user whether their favourite colour is red or blue, then write only that word to colour.txt.\n",
    )
    .unwrap();
    let added = SkillFolder { path: folder.to_string_lossy().into_owned(), name: "team-skills".into() };
    let worktree = scratch.join("worktree");
    std::fs::create_dir_all(&worktree).unwrap();
    let step = RunStepRequest { node_id: "pick".into(), skill_name: "team-skills:pick-colour".into(), kind: SkillKind::Transform, input: None };
    let report = |progress| println!("  {progress:?}");

    let (asked, answered) = tauri::async_runtime::block_on(async {
        let plugin_dirs = plugin_directories(&[added], &scratch.join("data")).unwrap();
        let tools = crate::environment::Tools { plugin_dirs, ..crate::environment::tools().await.unwrap() };
        let (_cancel, mut cancelled) = tokio::sync::watch::channel(false);
        let begin = StepTurn::Begin { command: "team-skills:pick-colour".into() };
        let StepEnd::NeedsInput(asked) = super::run_step(&tools, &worktree, begin, &step, &context(), &mut cancelled, &report).await else {
            panic!("The step finished without asking.");
        };
        println!("asked: {:?}\n{}", asked.questions, asked.message);
        let answer = StepTurn::Answer { session_id: asked.session_id.clone(), answer: "Blue".into() };
        let answered = finished(super::run_step(&tools, &worktree, answer, &step, &context(), &mut cancelled, &report).await);
        (asked, answered)
    });
    let written = std::fs::read_to_string(worktree.join("colour.txt")).unwrap_or_default();
    std::fs::remove_dir_all(&scratch).unwrap();

    println!("=> {:?} ${:?}: {}", answered.outcome, answered.cost_usd, answered.summary);
    assert!(!asked.questions.is_empty());
    assert_eq!((answered.outcome, written.trim().to_lowercase()), (StepOutcome::Succeeded, "blue".to_string()));
}
