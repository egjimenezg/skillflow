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
            schedule: Schedule { time: "09:00".into(), days: vec![] },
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
                waiting_on_review: Some(3),
                started: vec![run(1, RunState::Succeeded), run(2, RunState::Running), run(3, RunState::Queued)],
                already_ran: vec![],
                not_started: vec![],
                left_for_next_check: 0,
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
            ]
        )
    );
}
