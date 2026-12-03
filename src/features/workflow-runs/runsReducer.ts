import type { PullRequestKey } from "../workflows/types";
import type { FindingDecision, FindingReview, RunEvent, RunStep, WorkflowRun } from "./types";

/** The latest run of each pull request's workflow. */
export type WorkflowRunsState = Partial<Record<PullRequestKey, WorkflowRun>>;

export type WorkflowRunsAction =
  | { type: "runStarted"; run: WorkflowRun }
  | { type: "runProgressed"; pullRequestKey: PullRequestKey; runId: string; event: RunEvent; receivedAt: string }
  | { type: "findingsDecided"; pullRequestKey: PullRequestKey; findingIds: string[]; decision: FindingDecision }
  | { type: "findingScheduled"; pullRequestKey: PullRequestKey; findingId: string; addressInNextUpdate: boolean };

/** How many activity lines each step keeps for display. */
export const ACTIVITY_LIMIT = 40;

export const pendingReview: FindingReview = { decision: "pending", addressInNextUpdate: false };

/** Accepting queues a finding for the next update; any other decision takes it out. */
export function reviewFor(decision: FindingDecision): FindingReview {
  return { decision, addressInNextUpdate: decision === "accepted" };
}

/** Only accepted findings can be scheduled; deferring keeps them accepted. */
export function schedule(review: FindingReview, addressInNextUpdate: boolean): FindingReview {
  return review.decision === "accepted" ? { ...review, addressInNextUpdate } : review;
}

function updateStep(steps: RunStep[], nodeId: string, update: (step: RunStep) => RunStep) {
  return steps.map((step) => step.nodeId === nodeId ? update(step) : step);
}

export function applyRunEvent(run: WorkflowRun, event: RunEvent, receivedAt: string): WorkflowRun {
  switch (event.type) {
    case "runStatus":
      return { ...run, statusMessage: event.message };
    case "checkoutReady":
      return { ...run, worktreePath: event.worktreePath, headSha: event.headSha };
    case "stepStarted":
      return { ...run, steps: updateStep(run.steps, event.nodeId, (step) => ({ ...step, status: "running" })) };
    case "stepSession":
      return { ...run, steps: updateStep(run.steps, event.nodeId, (step) => ({ ...step, sessionId: event.sessionId })) };
    case "stepActivity":
      return {
        ...run,
        steps: updateStep(run.steps, event.nodeId, (step) => ({
          ...step,
          activity: [...step.activity, event.text].slice(-ACTIVITY_LIMIT),
        })),
      };
    case "stepFinished":
      return {
        ...run,
        steps: updateStep(run.steps, event.nodeId, (step) => ({
          ...step,
          status: event.status,
          summary: event.summary,
          costUsd: event.costUsd,
        })),
        findings: [...run.findings, ...event.findings],
        reviews: {
          ...run.reviews,
          ...Object.fromEntries(event.findings.map((finding) => [finding.id, pendingReview])),
        },
      };
    case "runFinished":
      return {
        ...run,
        finishedAt: receivedAt,
        statusMessage: null,
        error: event.error,
        // Anything the run never reached is shown as skipped, not still waiting.
        steps: run.steps.map((step) =>
          step.status === "waiting" || step.status === "running" ? { ...step, status: "skipped" } : step),
      };
  }
}

function updateRun(state: WorkflowRunsState, pullRequestKey: PullRequestKey, update: (run: WorkflowRun) => WorkflowRun) {
  const run = state[pullRequestKey];
  return run ? { ...state, [pullRequestKey]: update(run) } : state;
}

export function workflowRunsReducer(state: WorkflowRunsState, action: WorkflowRunsAction): WorkflowRunsState {
  switch (action.type) {
    case "runStarted":
      return { ...state, [action.run.pullRequestKey]: action.run };
    case "runProgressed":
      // A replaced run may still deliver events; only the latest run is kept.
      if (state[action.pullRequestKey]?.id !== action.runId) return state;
      return updateRun(state, action.pullRequestKey, (run) => applyRunEvent(run, action.event, action.receivedAt));
    case "findingsDecided":
      return updateRun(state, action.pullRequestKey, (run) => ({
        ...run,
        reviews: {
          ...run.reviews,
          ...Object.fromEntries(action.findingIds.map((id) => [id, reviewFor(action.decision)])),
        },
      }));
    case "findingScheduled":
      return updateRun(state, action.pullRequestKey, (run) => ({
        ...run,
        reviews: {
          ...run.reviews,
          [action.findingId]: schedule(run.reviews[action.findingId] ?? pendingReview, action.addressInNextUpdate),
        },
      }));
  }
}

export function isRunInProgress(run: WorkflowRun | undefined) {
  return Boolean(run && !run.finishedAt);
}

export function totalCostUsd(run: WorkflowRun) {
  return run.steps.reduce((total, step) => total + (step.costUsd ?? 0), 0);
}
