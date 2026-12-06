//! Which of the pull requests waiting on review a check starts runs for.

use super::query::Candidate;
use crate::runs::history::CompletedRun;

#[derive(Debug, PartialEq)]
pub struct Selection {
    /// Oldest review request first, at most the batch size.
    pub start: Vec<Candidate>,
    /// Pull requests that already finished a workflow, which aren't picked
    /// again unless the user asked for it.
    pub already_ran: Vec<(Candidate, CompletedRun)>,
    /// Pull requests Claude Code is already working on.
    pub busy: Vec<Candidate>,
    /// Waiting on review, but past the batch size: the next check gets them.
    pub left_for_next_check: usize,
}

/// Takes pull requests in the order their review was requested, oldest first.
/// One that already finished a workflow is skipped unless it is in
/// `pick_again`, and a busy one gives its place to the next.
pub fn select(
    mut candidates: Vec<Candidate>,
    batch_size: usize,
    pick_again: &[u64],
    completed: impl Fn(&Candidate) -> Option<CompletedRun>,
    busy: impl Fn(&Candidate) -> bool,
) -> Selection {
    candidates.sort_by(|left, right| left.requested_at.cmp(&right.requested_at).then(left.number.cmp(&right.number)));
    let mut selection = Selection { start: Vec::new(), already_ran: Vec::new(), busy: Vec::new(), left_for_next_check: 0 };
    for candidate in candidates {
        if let Some(run) = completed(&candidate).filter(|_| !pick_again.contains(&candidate.number)) {
            selection.already_ran.push((candidate, run));
        } else if busy(&candidate) {
            selection.busy.push(candidate);
        } else if selection.start.len() < batch_size {
            selection.start.push(candidate);
        } else {
            selection.left_for_next_check += 1;
        }
    }
    selection
}

#[cfg(test)]
mod tests;
