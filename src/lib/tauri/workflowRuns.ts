import { Channel, invoke } from "@tauri-apps/api/core";

import type {
  ApplicationEvent, ApplyRequest, BugDiagram, Checker, ChangesSinceRun, CheckerOption, CodeExcerpt, CompletedRun, DoubleCheck, DoubleCheckRequest, DraftRequest, PublishedReview,
  Finding, PushedCommit, PushRequest, ReviewDraft, RunEvent, RunRequest, VerdictDecision,
} from "./types";

/**
 * Starts a workflow run in Rust. Resolves once the run is under way; its
 * progress arrives through `onEvent`, ending with a `runFinished` event.
 * Rejects only when the run can't start (invalid request, a run already in
 * progress for the pull request, a disconnected account).
 */
export async function startWorkflowRun(request: RunRequest, onEvent: (event: RunEvent) => void): Promise<void> {
  const channel = new Channel<RunEvent>();
  channel.onmessage = onEvent;
  return invoke("start_workflow_run", { request, onEvent: channel });
}

/** The latest finished run of each pull request, by `owner/name#number`. */
export function listCompletedRuns(): Promise<Record<string, CompletedRun>> {
  return invoke("list_completed_runs");
}

/**
 * What was pushed to the pull request since its workflow last finished.
 * Fetches its head with the GitHub CLI's login, so it takes a moment.
 * @throws When it never finished a run, the fetch is refused, or git can't run.
 */
export function readChangesSinceRun(repository: string, pullNumber: number): Promise<ChangesSinceRun> {
  return invoke("changes_since_run", { repository, pullNumber });
}

/**
 * Sends the user's answer to the step of a run that asked, which goes on in
 * the same Claude Code session.
 * @throws When the step stopped waiting, such as after a cancel, or the answer is empty or too long.
 */
export function answerStep(runId: string, nodeId: string, answer: string): Promise<void> {
  return invoke("answer_step", { runId, nodeId, answer });
}

/**
 * Has Claude Code address accepted findings in the run's checkout. The edits
 * stay local. Resolves once it is under way; progress arrives through
 * `onEvent`, ending with a `finished` event. Rejects only when it can't start
 * (invalid request, or Claude Code already working on the pull request).
 */
export async function startFindingApplication(
  request: ApplyRequest,
  onEvent: (event: ApplicationEvent) => void,
): Promise<void> {
  const channel = new Channel<ApplicationEvent>();
  channel.onmessage = onEvent;
  return invoke("start_finding_application", { request, onEvent: channel });
}

/**
 * Has a fresh, read-only Claude Code session check whether one finding is
 * real, at the commit the review saw. Resolves when it has concluded, which
 * takes a while; what it does meanwhile arrives through `onActivity`. It
 * doesn't keep runs or applications of the pull request waiting.
 * @throws When it can't start, is cancelled (`cancelWorkflowRun` with its
 * `checkId`), stops at its budget or reports nothing.
 */
export async function doubleCheckFinding(request: DoubleCheckRequest, onActivity: (text: string) => void): Promise<DoubleCheck> {
  const channel = new Channel<string>();
  channel.onmessage = onActivity;
  return invoke("double_check_finding", { request, onActivity: channel });
}

/** Mirrors `explain::ExplainRequest`. */
export type ExplainRequest = {
  /** Identifies the session, so `cancelWorkflowRun` can stop it. */
  explanationId: string;
  repository: string;
  /** The commit the review saw. */
  commit: string;
  finding: Pick<Finding, "title" | "explanation" | "file" | "line" | "trace">;
  /** Which agent, model and effort draw it. */
  checker: Checker;
};

/** A drawn diagram and what drawing it took (`explain::Explained`). */
export type ExplainedFinding = {
  diagram: BugDiagram;
  /** What Claude Code reports it cost; Codex reports none. */
  costUsd: number | null;
  /** The tokens Codex reports it used. */
  tokens: number | null;
};

/**
 * Has a short session of the chosen agent draw the diagram that explains a
 * finding, from the finding and its code at the reviewed commit, which are
 * all it reads.
 * @throws When it can't start, is cancelled (`cancelWorkflowRun` with its
 * `explanationId`), stops at its budget, or its diagram doesn't hold together.
 */
export async function explainFinding(request: ExplainRequest): Promise<ExplainedFinding> {
  return invoke("explain_finding", { request });
}

/**
 * The agents that can double-check a finding (Claude Code and Codex), whether
 * each is installed, and the models and efforts it offers. Asks Codex for its
 * models, so it takes a moment.
 */
export function listDoubleCheckAgents(): Promise<CheckerOption[]> {
  return invoke("list_double_check_agents");
}

/**
 * The lines around each location, as they are in `commit` (the commit the
 * review saw), one excerpt per location in order. A location that can't be
 * shown comes back with `unavailable` set rather than failing the call.
 * @throws When the pull request was never checked out, or git can't run.
 */
export async function readCodeExcerpts(
  repository: string,
  commit: string,
  locations: { file: string; line: number }[],
): Promise<CodeExcerpt[]> {
  return invoke("read_code_excerpts", { request: { repository, commit, locations } });
}

/**
 * Places findings for a review: inline where the pull request's diff allows
 * it, in the summary otherwise. Sends nothing to GitHub.
 * @throws When the pull request was never checked out, or git fails.
 */
export async function draftFindingsReview(request: DraftRequest): Promise<ReviewDraft> {
  return invoke("draft_findings_review", { request });
}

/**
 * Posts the draft, as it is, through the GitHub CLI's login, as a comment, an
 * approval or a change request.
 * @throws With GitHub's or `gh`'s explanation when the review is refused, and
 * with Skillflow's when an approval would cover commits the run never reviewed.
 */
export async function publishFindingsReview(
  repository: string,
  pullNumber: number,
  draft: ReviewDraft,
  decision: VerdictDecision,
): Promise<PublishedReview> {
  return invoke("publish_findings_review", { request: { repository, pullNumber, draft, decision } });
}

/**
 * Commits the checkout's changes and pushes them, unforced, to the pull
 * request's branch through the GitHub CLI's login.
 * @throws With git's explanation when the push is refused; the commit is then
 * undone, so the changes are uncommitted again.
 */
export async function pushCheckout(request: PushRequest): Promise<PushedCommit> {
  return invoke("push_checkout", { request });
}

/**
 * Interrupts a run's current step or a finding application, by its id. Either
 * still ends with its final event.
 */
export async function cancelWorkflowRun(runId: string): Promise<void> {
  return invoke("cancel_workflow_run", { runId });
}
