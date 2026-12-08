use chrono::{TimeZone, Utc};

use super::{select, Selection};
use crate::runs::history::{CompletedRun, StartedBy, WatchFailures};
use crate::watches::query::Candidate;

fn waiting(number: u64, requested_on_day: u32) -> Candidate {
    Candidate {
        number,
        title: format!("PR {number}"),
        url: format!("https://github.com/octo/app/pull/{number}"),
        head_sha: "a".repeat(40),
        base_ref: "main".into(),
        requested_at: Utc.with_ymd_and_hms(2026, 12, requested_on_day, 9, 0, 0).unwrap(),
    }
}

fn finished() -> CompletedRun {
    CompletedRun { head_sha: "b".repeat(40), finished_at: Utc.with_ymd_and_hms(2026, 12, 1, 9, 0, 0).unwrap(), started_by: StartedBy::Watch }
}

fn numbers(started: &[(super::Candidate, u32)]) -> Vec<u64> {
    started.iter().map(|(candidate, _)| candidate.number).collect()
}

fn failed(head_sha: &str, failures: u32) -> WatchFailures {
    WatchFailures {
        head_sha: head_sha.into(),
        failures,
        last_failed_at: Utc.with_ymd_and_hms(2026, 12, 1, 9, 0, 0).unwrap(),
        last_error: "Stopped because code-review failed".into(),
    }
}

#[test]
fn starts_the_oldest_review_requests_first_up_to_the_batch_size() {
    let selection = select(vec![waiting(3, 4), waiting(1, 2), waiting(2, 2), waiting(4, 5)], 2, &[], |_| None, |_| None, |_| false);

    assert_eq!((numbers(&selection.start), selection.left_for_next_check), (vec![1, 2], 2));
}

#[test]
fn skips_pull_requests_that_already_finished_a_workflow_unless_picked_again() {
    let ran_before = |candidate: &super::Candidate| (candidate.number <= 2).then(finished);

    let skipped = select(vec![waiting(1, 1), waiting(2, 2), waiting(3, 3)], 5, &[], ran_before, |_| None, |_| false);
    let picked_again = select(vec![waiting(1, 1), waiting(2, 2), waiting(3, 3)], 5, &[2], ran_before, |_| None, |_| false);

    assert_eq!(
        (
            numbers(&skipped.start),
            skipped.already_ran.iter().map(|(candidate, _)| candidate.number).collect::<Vec<_>>(),
            numbers(&picked_again.start),
        ),
        (vec![3], vec![1, 2], vec![2, 3])
    );
}

#[test]
fn a_busy_pull_request_gives_its_place_to_the_next_one() {
    let selection = select(vec![waiting(1, 1), waiting(2, 2), waiting(3, 3)], 2, &[], |_| None, |_| None, |candidate| candidate.number == 1);

    assert_eq!(
        selection,
        Selection {
            start: vec![(waiting(2, 2), 1), (waiting(3, 3), 1)],
            already_ran: vec![],
            busy: vec![waiting(1, 1)],
            needs_attention: vec![],
            left_for_next_check: 0,
        }
    );
}

#[test]
fn retries_a_failed_run_once_then_waits_for_the_user_or_new_commits() {
    let same_commit = "a".repeat(40);
    let failures = |candidate: &super::Candidate| match candidate.number {
        1 => Some(failed(&same_commit, 1)),
        2 => Some(failed(&same_commit, 2)),
        3 => Some(failed("an older commit", 2)),
        _ => None,
    };

    let selection = select(vec![waiting(1, 1), waiting(2, 2), waiting(3, 3)], 5, &[], |_| None, failures, |_| false);
    let picked_again = select(vec![waiting(2, 2)], 5, &[2], |_| None, failures, |_| false);

    assert_eq!(
        (
            selection.start.iter().map(|(candidate, attempt)| (candidate.number, *attempt)).collect::<Vec<_>>(),
            selection.needs_attention.iter().map(|(candidate, failed)| (candidate.number, failed.failures)).collect::<Vec<_>>(),
            picked_again.start.iter().map(|(candidate, attempt)| (candidate.number, *attempt)).collect::<Vec<_>>(),
        ),
        // #1 is retried (its second attempt); #3 has new commits, so it starts over.
        (vec![(1, 2), (3, 1)], vec![(2, 2)], vec![(2, 3)])
    );
}
