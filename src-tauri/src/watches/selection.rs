//! Which of the pull requests waiting on review a check starts runs for.

use super::query::Candidate;
use crate::runs::history::{CompletedRun, WatchFailures};

/// A failed run is retried once at the same commit; after that, the pull
/// request waits for the user to pick it again, or for new commits.
pub const ATTEMPTS_PER_COMMIT: u32 = 2;

#[derive(Debug, PartialEq)]
pub struct Selection {
    /// Oldest review request first, at most the batch size, each with its
    /// attempt at this commit (2 for a retry).
    pub start: Vec<(Candidate, u32)>,
    /// Pull requests that already finished a workflow, which aren't picked
    /// again unless the user asked for it.
    pub already_ran: Vec<(Candidate, CompletedRun)>,
    /// Pull requests Claude Code is already working on.
    pub busy: Vec<Candidate>,
    /// Pull requests whose watch runs failed at this commit as often as a
    /// watch tries, which wait for the user.
    pub needs_attention: Vec<(Candidate, WatchFailures)>,
    /// Waiting on review, but past the batch size: the next check gets them.
    pub left_for_next_check: usize,
}

/// Takes pull requests in the order their review was requested, oldest first.
/// One that already finished a workflow is skipped, and so is one that failed
/// `ATTEMPTS_PER_COMMIT` times at its current commit, unless it is in
/// `pick_again`. A busy one gives its place to the next.
pub fn select(
    mut candidates: Vec<Candidate>,
    batch_size: usize,
    pick_again: &[u64],
    completed: impl Fn(&Candidate) -> Option<CompletedRun>,
    failed: impl Fn(&Candidate) -> Option<WatchFailures>,
    busy: impl Fn(&Candidate) -> bool,
) -> Selection {
    candidates.sort_by(|left, right| left.requested_at.cmp(&right.requested_at).then(left.number.cmp(&right.number)));
    let mut selection = Selection {
        start: Vec::new(),
        already_ran: Vec::new(),
        busy: Vec::new(),
        needs_attention: Vec::new(),
        left_for_next_check: 0,
    };
    for candidate in candidates {
        let picked_again = pick_again.contains(&candidate.number);
        let failures = failed(&candidate).filter(|failures| failures.head_sha == candidate.head_sha);
        let failed_times = failures.as_ref().map_or(0, |failures| failures.failures);
        if let Some(run) = completed(&candidate).filter(|_| !picked_again) {
            selection.already_ran.push((candidate, run));
        } else if let Some(failures) = failures.filter(|failures| failures.failures >= ATTEMPTS_PER_COMMIT && !picked_again) {
            selection.needs_attention.push((candidate, failures));
        } else if busy(&candidate) {
            selection.busy.push(candidate);
        } else if selection.start.len() < batch_size {
            selection.start.push((candidate, failed_times + 1));
        } else {
            selection.left_for_next_check += 1;
        }
    }
    selection
}

#[cfg(test)]
mod tests;
