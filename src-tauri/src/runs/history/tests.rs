use chrono::{TimeZone, Utc};

use super::{record, record_watch_failure, CompletedRun, RunHistoryFile, StartedBy};

fn scratch(label: &str) -> RunHistoryFile {
    let folder = std::env::temp_dir().join(format!("skillflow-history-{label}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&folder);
    RunHistoryFile::load(folder.join("run-history.json"))
}

#[test]
fn counts_failures_per_head_commit_and_forgets_them_once_a_run_finishes() {
    let file = scratch("failures");
    let now = Utc.with_ymd_and_hms(2026, 12, 7, 9, 0, 0).unwrap();
    let failures = |file: &RunHistoryFile| file.read().unwrap().watch_failures.get("octo/app#7").map(|failed| failed.failures);

    record_watch_failure(&file, "octo/app#7", "aaa", "first", now).unwrap();
    record_watch_failure(&file, "octo/app#7", "aaa", "second", now).unwrap();
    let after_two = failures(&file);
    record_watch_failure(&file, "octo/app#7", "bbb", "new commit", now).unwrap();
    let after_new_commit = failures(&file);
    record(&file, "octo/app#7", CompletedRun { head_sha: "bbb".into(), finished_at: now, started_by: StartedBy::Watch }).unwrap();

    assert_eq!((after_two, after_new_commit, failures(&file)), (Some(2), Some(1), None));
}
