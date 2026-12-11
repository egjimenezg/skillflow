use std::path::PathBuf;

use serde_json::{json, Value};

use super::{
    add_worktree, check, from_output, interpret, interpret_codex, prompt, validate, verdict_schema, worktree_path, CheckVerdict,
    DoubleCheck, DoubleCheckRequest, FindingToCheck,
};
use crate::runs::checkers::{Agent, Checker};
use crate::runs::codex::CodexSession;
use crate::runs::checkout;
use crate::runs::claude::{ResultMessage, Turn};
use crate::runs::findings::{Severity, TraceStep};
use crate::runs::ActiveRuns;

fn finding() -> FindingToCheck {
    FindingToCheck {
        severity: Severity::Critical,
        title: "The total ignores discounts".into(),
        explanation: "total() adds prices before discounts are applied.".into(),
        file: "src/cart.ts".into(),
        line: 12,
        trace: vec![TraceStep { file: "src/cart.ts".into(), line: 12, note: "sums the prices".into() }],
    }
}

fn request() -> DoubleCheckRequest {
    DoubleCheckRequest {
        check_id: "check-1".into(),
        repository: "octo/app".into(),
        pull_number: 7,
        base_ref: "main".into(),
        commit: "a".repeat(40),
        finding: finding(),
        checker: Checker { agent: Agent::Claude, model: "opus".into(), effort: "high".into() },
    }
}

fn turn(result: Option<ResultMessage>, cancelled: bool) -> Turn {
    Turn { result, session_id: Some("s-1".into()), cancelled, stderr: String::new(), questions: Vec::new() }
}

fn succeeded_with(structured_output: Value) -> Option<ResultMessage> {
    Some(ResultMessage {
        succeeded: true,
        subtype: "success".into(),
        text: "Done.".into(),
        cost_usd: Some(0.4),
        structured_output: Some(structured_output),
    })
}

#[test]
fn reports_the_verdict_reasoning_and_the_lines_that_decide_it() {
    let output = json!({
        "verdict": "refuted",
        "reasoning": "  applyDiscounts runs first, in checkout(). ",
        "evidence": [
            { "file": "src/checkout.ts", "line": 30, "note": "discounts are applied before total()" },
            { "file": " ", "line": 4, "note": "no file" }
        ]
    });

    assert_eq!(
        interpret(turn(succeeded_with(output), false)),
        Ok(DoubleCheck {
            verdict: CheckVerdict::Refuted,
            reasoning: "applyDiscounts runs first, in checkout().".into(),
            evidence: vec![TraceStep {
                file: "src/checkout.ts".into(),
                line: 30,
                note: "discounts are applied before total()".into(),
            }],
            cost_usd: Some(0.4),
            tokens: None,
        })
    );
}

#[test]
fn reads_codexs_answer_from_its_file_and_keeps_the_tokens_it_used() {
    let answer = r#"{ "verdict": "confirmed", "reasoning": "len([]) is 0.", "evidence": [] }"#;
    let session = CodexSession { tokens: Some(1200), ..CodexSession::default() };

    assert_eq!(
        interpret_codex(session, Some(answer.into())),
        Ok(DoubleCheck {
            verdict: CheckVerdict::Confirmed,
            reasoning: "len([]) is 0.".into(),
            evidence: Vec::new(),
            cost_usd: None,
            tokens: Some(1200),
        })
    );
}

#[test]
fn says_why_codex_gave_no_answer() {
    let failed = CodexSession { failure: Some("The model is not supported.".into()), ..CodexSession::default() };
    let crashed = CodexSession { stderr: "Reading prompt\nError: not logged in\n".into(), ..CodexSession::default() };
    let cancelled = CodexSession { cancelled: true, ..CodexSession::default() };

    assert_eq!(
        [
            interpret_codex(failed, None),
            interpret_codex(crashed, Some("  ".into())),
            interpret_codex(cancelled, None),
            interpret_codex(CodexSession::default(), Some("I think it's fine.".into())),
        ],
        [
            Err("Codex stopped without saying whether the finding holds: The model is not supported.".to_string()),
            Err("Codex stopped without saying whether the finding holds: Error: not logged in".to_string()),
            Err("The double-check was cancelled.".to_string()),
            Err("Codex's double-check didn't match the expected format.".to_string()),
        ]
    );
}

#[test]
fn says_why_a_check_gave_no_verdict() {
    let failed = ResultMessage {
        succeeded: false,
        subtype: "error_max_budget_usd".into(),
        text: String::new(),
        cost_usd: Some(2.0),
        structured_output: None,
    };

    assert_eq!(
        [
            interpret(turn(None, true)),
            interpret(turn(Some(failed), false)),
            interpret(turn(Some(ResultMessage { structured_output: None, ..succeeded_with(json!({})).unwrap() }), false)),
            from_output(&json!({ "verdict": "maybe", "reasoning": "?" })),
        ],
        [
            Err("The double-check was cancelled.".to_string()),
            Err("Stopped at the double-check's $2 budget.".to_string()),
            Err("Claude Code finished without saying whether the finding holds.".to_string()),
            Err("Claude Code's double-check didn't match the expected format.".to_string()),
        ]
    );
}

#[test]
fn tells_claude_the_finding_and_asks_for_an_independent_look() {
    let text = prompt(&finding());

    assert!(text.contains("\"title\": \"The total ignores discounts\""), "{text}");
    assert!(text.contains("Don't take the finding's word for anything"), "{text}");
}

#[test]
fn schema_requires_a_verdict_its_reasoning_and_evidence() {
    let schema: Value = serde_json::from_str(&verdict_schema()).unwrap();

    assert_eq!(
        (schema.pointer("/required"), schema.pointer("/properties/verdict/enum")),
        (Some(&json!(["verdict", "reasoning", "evidence"])), Some(&json!(["confirmed", "refuted", "unsure"])))
    );
}

#[test]
fn refuses_a_check_that_cannot_run() {
    let with = |change: fn(&mut DoubleCheckRequest)| {
        let mut changed = request();
        change(&mut changed);
        validate(&changed)
    };

    assert_eq!(
        [
            validate(&request()),
            with(|request| request.commit = "HEAD".into()),
            with(|request| request.check_id = "../x".into()),
            with(|request| request.finding.title = " ".into()),
            with(|request| request.finding.explanation = "x".repeat(60_000)),
            with(|request| request.checker.effort = "ultra".into()),
        ],
        [
            Ok(()),
            Err("The commit this finding was reported on is unknown. Run the workflow again.".to_string()),
            Err("The double-check's id is invalid.".to_string()),
            Err("This finding has no title to check.".to_string()),
            Err("This finding is too long to double-check.".to_string()),
            Err("Claude Code has no effort called \"ultra\".".to_string()),
        ]
    );
}

#[test]
fn a_double_check_does_not_hold_its_pull_request() {
    let runs = ActiveRuns::default();
    runs.register_apart("check-1").unwrap();

    assert_eq!(
        (runs.is_busy("octo/app#7"), runs.register("run-1", "octo/app#7").is_ok(), runs.register_apart("check-1").is_err()),
        (false, true, true)
    );
}

fn tools() -> crate::environment::Tools {
    crate::environment::Tools {
        claude: PathBuf::from("claude"),
        git: PathBuf::from("git"),
        path: std::env::var_os("PATH").unwrap_or_default(),
        plugin_dirs: Vec::new(),
    }
}

fn git(directory: &std::path::Path, args: &[&str]) -> String {
    let output = std::process::Command::new("git").arg("-C").arg(directory).args(args).output().unwrap();
    assert!(output.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&output.stderr));
    String::from_utf8_lossy(&output.stdout).trim().to_string()
}

#[test]
fn checks_in_a_worktree_of_its_own_at_the_reviewed_commit_and_removes_it() {
    let root = std::env::temp_dir().join(format!("skillflow-double-check-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let source = root.join("source");
    std::fs::create_dir_all(&source).unwrap();
    git(&source, &["init", "--quiet"]);
    std::fs::write(source.join("cart.ts"), "reviewed\n").unwrap();
    git(&source, &["add", "."]);
    git(&source, &["-c", "user.name=Ada", "-c", "user.email=test@example.com", "commit", "--quiet", "-m", "Reviewed"]);
    let reviewed = git(&source, &["rev-parse", "HEAD"]);
    std::fs::write(source.join("cart.ts"), "pushed later\n").unwrap();
    git(&source, &["-c", "user.name=Ada", "-c", "user.email=test@example.com", "commit", "--quiet", "-am", "Later"]);
    let bare = root.join("app.git");
    git(&root, &["clone", "--quiet", "--bare", &source.to_string_lossy(), &bare.to_string_lossy()]);
    let worktree = worktree_path(&root, "check-1");

    tauri::async_runtime::block_on(add_worktree(&tools(), &bare, &worktree, &reviewed)).unwrap();
    let seen = std::fs::read_to_string(worktree.join("cart.ts")).unwrap();
    tauri::async_runtime::block_on(checkout::remove_detached_worktree(&tools(), &bare, &worktree)).unwrap();
    let missing = tauri::async_runtime::block_on(add_worktree(&tools(), &bare, &worktree, &"b".repeat(40)));

    assert_eq!(
        (seen.as_str(), worktree.exists(), missing),
        (
            "reviewed\n",
            false,
            Err("Skillflow's copy of the repository no longer has the reviewed commit (bbbbbbb). Run the workflow again.".into())
        )
    );
    let _ = std::fs::remove_dir_all(&root);
}

/// Double-checks a real finding and a wrong one with your installed `claude`
/// (it costs money): `cargo test double_checks_real_findings -- --ignored --nocapture`.
/// With Codex: `SKILLFLOW_CHECK_AGENT=codex SKILLFLOW_CHECK_MODEL=<slug> cargo test …`;
/// `SKILLFLOW_CHECK_EFFORT` picks the effort (default `low`).
#[test]
#[ignore]
fn double_checks_real_findings() {
    let root = std::env::temp_dir().join(format!("skillflow-real-check-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let source = root.join("source");
    std::fs::create_dir_all(&source).unwrap();
    let commit_all = |message: &str| {
        git(&source, &["add", "."]);
        git(&source, &["-c", "user.name=Ada", "-c", "user.email=test@example.com", "commit", "--quiet", "-m", message]);
    };
    git(&source, &["init", "--quiet", "--initial-branch=main"]);
    std::fs::write(source.join("stats.py"), "def average(values):\n    return sum(values) / len(values)\n").unwrap();
    commit_all("base");
    std::fs::write(
        source.join("report.py"),
        "from stats import average\n\n\ndef summary(orders):\n    paid = [order.total for order in orders if order.paid]\n    \
         return f\"Average paid order: {average(paid):.2f}\"\n",
    )
    .unwrap();
    commit_all("add an order summary");
    let reviewed = git(&source, &["rev-parse", "HEAD"]);
    let bare = crate::runs::checkout::layout(&root, "octo/app", 1).repository;
    std::fs::create_dir_all(bare.parent().unwrap()).unwrap();
    git(&root, &["clone", "--quiet", "--bare", &source.to_string_lossy(), &bare.to_string_lossy()]);
    git(&bare, &["update-ref", "refs/remotes/origin/main", &git(&source, &["rev-parse", "HEAD~1"])]);

    let real = FindingToCheck {
        severity: Severity::Important,
        title: "summary() divides by zero when no order is paid".into(),
        explanation: "With no paid orders, average() gets an empty list and divides by len([]) == 0.".into(),
        file: "report.py".into(),
        line: 6,
        trace: Vec::new(),
    };
    let wrong = FindingToCheck {
        title: "summary() crashes when an order has no total".into(),
        explanation: "summary() reads order.total from orders that may be unpaid drafts without a total.".into(),
        line: 5,
        ..real.clone()
    };
    let model = std::env::var("SKILLFLOW_CHECK_MODEL").unwrap_or_else(|_| "sonnet".into());
    let agent = if std::env::var("SKILLFLOW_CHECK_AGENT").as_deref() == Ok("codex") { Agent::Codex } else { Agent::Claude };
    let checker = Checker { agent, model, effort: std::env::var("SKILLFLOW_CHECK_EFFORT").unwrap_or_else(|_| "low".into()) };
    for (name, finding) in [("real", real), ("wrong", wrong)] {
        let request = DoubleCheckRequest {
            check_id: format!("check-{name}"),
            repository: "octo/app".into(),
            pull_number: 1,
            base_ref: "main".into(),
            commit: reviewed.clone(),
            finding,
            checker: checker.clone(),
        };
        let (_cancel, cancelled) = tokio::sync::watch::channel(false);
        let checked = tauri::async_runtime::block_on(check(&request, &root, cancelled, &|text| println!("  · {text}")));
        println!("{name} => {checked:#?}");
        assert!(checked.is_ok(), "{checked:?}");
        assert!(!worktree_path(&root, &request.check_id).exists());
    }
    let _ = std::fs::remove_dir_all(&root);
}
