use chrono::{TimeZone, Utc};

use super::{interrupt_unfinished, Check, RunState, Schedule, StartedRun, Trigger, Watch, WatchesFile};

fn run(number: u64, state: RunState) -> StartedRun {
    StartedRun {
        number,
        title: format!("PR {number}"),
        url: String::new(),
        run_id: format!("run-{number}"),
        state,
        started_at: None,
        error: None,
        attempt: 1,
        review_since: None,
    }
}

#[test]
fn a_check_left_running_when_skillflow_closed_is_closed_at_the_next_launch() {
    let folder = std::env::temp_dir().join(format!("skillflow-watches-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&folder);
    let file = WatchesFile::load(folder.join("watches.json"));
    let started_at = Utc.with_ymd_and_hms(2026, 12, 4, 15, 0, 0).unwrap();
    let launch = Utc.with_ymd_and_hms(2026, 12, 5, 9, 0, 0).unwrap();
    file.update(|stored| {
        stored.watches.push(Watch {
            id: "w".into(),
            account_id: 1,
            account_login: "you".into(),
            repository: "octo/app".into(),
            enabled: true,
            schedule: Schedule::Manual,
            template_id: "t".into(),
            batch_size: 3,
            pick_again: vec![],
            last_handled_slot: None,
            checks: vec![Check {
                id: "c".into(),
                trigger: Trigger::Scheduled,
                started_at,
                finished_at: None,
                error: None,
                waiting_on_review: Some(4),
                started: vec![
                    run(1, RunState::Succeeded),
                    run(2, RunState::Running),
                    run(3, RunState::Queued),
                    run(4, RunState::NeedsInput),
                ],
                already_ran: vec![],
                not_started: vec![],
                needs_attention: vec![],
                left_for_next_check: 0,
                template_reviews: true,
            }],
        });
        Ok(())
    })
    .unwrap();

    interrupt_unfinished(&file, launch);

    let check = file.read().unwrap().watches[0].checks[0].clone();
    let closed = Some("Skillflow closed before this run finished.".to_string());
    assert_eq!(
        (check.finished_at, check.started),
        (
            Some(launch),
            vec![
                run(1, RunState::Succeeded),
                StartedRun { state: RunState::Failed, error: closed.clone(), ..run(2, RunState::Running) },
                StartedRun { state: RunState::Failed, error: closed, ..run(3, RunState::Queued) },
                StartedRun {
                    state: RunState::Failed,
                    error: Some("Skillflow closed while this run was waiting for your answer.".into()),
                    ..run(4, RunState::NeedsInput)
                },
            ]
        )
    );
}

#[test]
fn reads_a_watches_file_from_before_schedule_kinds_and_saves_it_in_the_current_format() {
    let folder = std::env::temp_dir().join(format!("skillflow-watches-v1-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&folder);
    std::fs::create_dir_all(&folder).unwrap();
    let path = folder.join("watches.json");
    std::fs::write(
        &path,
        r#"{ "version": 1, "maxParallelRuns": 3, "watches": [{
            "id": "w", "accountId": 1, "accountLogin": "you", "repository": "octo/app", "enabled": true,
            "schedule": { "time": "09:00", "days": ["mon"] }, "templateId": "t", "batchSize": 3, "pickAgain": [5],
            "checks": [{ "id": "c", "trigger": "manual", "startedAt": "2026-12-04T15:00:00Z", "finishedAt": "2026-12-04T15:10:00Z",
                         "error": null, "waitingOnReview": 2, "notStarted": [], "leftForNextCheck": 0,
                         "alreadyRan": [{ "number": 5, "title": "t", "url": "", "finishedAt": "2026-12-03T15:00:00Z", "startedBy": "you" }],
                         "started": [{ "number": 7, "title": "t", "url": "", "runId": "r", "state": "succeeded", "startedAt": null, "error": null }] }]
        }] }"#,
    )
    .unwrap();

    let file = WatchesFile::load(path.clone());
    let watch = file.read().unwrap().watches[0].clone();
    file.update(|_| Ok(())).unwrap();
    let saved: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();

    let already_ran = &watch.checks[0].already_ran[0];
    assert_eq!(
        (
            watch.schedule,
            watch.checks[0].started[0].attempt,
            (already_ran.ran_at_sha.clone(), already_ran.head_sha.clone(), watch.checks[0].template_reviews),
            watch.pick_again,
            saved["version"].clone(),
            saved["watches"][0]["schedule"]["kind"].clone(),
        ),
        (
            Schedule::Daily { time: "09:00".into(), days: vec![super::schedule::Day::Mon] },
            1,
            (None, None, false),
            vec![super::PickAgain { number: 5, review_since: None }],
            serde_json::json!(4),
            serde_json::json!("daily"),
        )
    );
}
