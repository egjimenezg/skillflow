import type { PublishedReview } from "../../lib/tauri/types";
import type { PullRequestKey } from "../workflows/types";
import type {
  ApplicationEvent, BugDiagram, Checker, DoubleCheck, Finding, FindingApplication, FindingCheck, FindingDecision, FindingPlan, FindingReview,
  PushedCommit, RunEvent, RunStep, WorkflowRun,
} from "./types";

/** The latest run of each pull request's workflow. */
export type WorkflowRunsState = Partial<Record<PullRequestKey, WorkflowRun>>;

export type WorkflowRunsAction =
  | { type: "runStarted"; run: WorkflowRun }
  | { type: "runProgressed"; pullRequestKey: PullRequestKey; runId: string; event: RunEvent; receivedAt: string }
  | { type: "findingsDecided"; pullRequestKey: PullRequestKey; findingIds: string[]; decision: FindingDecision }
  | { type: "findingPlanned"; pullRequestKey: PullRequestKey; findingId: string; plan: FindingPlan }
  | { type: "reviewPublished"; pullRequestKey: PullRequestKey; runId: string; review: PublishedReview; publishedAt: string }
  | { type: "checkoutPushed"; pullRequestKey: PullRequestKey; runId: string; commit: PushedCommit }
  | { type: "findingExplained"; pullRequestKey: PullRequestKey; runId: string; findingId: string; diagram: BugDiagram }
  | { type: "applicationStarted"; pullRequestKey: PullRequestKey; runId: string; application: FindingApplication }
  | { type: "checkStarted"; pullRequestKey: PullRequestKey; runId: string; findingId: string; checkId: string; checker: Checker }
  | { type: "checkActivity"; pullRequestKey: PullRequestKey; findingId: string; checkId: string; text: string }
  | {
    type: "checkFinished";
    pullRequestKey: PullRequestKey;
    findingId: string;
    checkId: string;
    outcome: { result: DoubleCheck } | { error: string };
  }
  | {
    type: "applicationProgressed";
    pullRequestKey: PullRequestKey;
    applicationId: string;
    event: ApplicationEvent;
    receivedAt: string;
  };

/** A run about to start, with every step waiting. */
export function newRun({ id, pullRequestKey, steps, startedByWatch = null }: {
  id: string;
  pullRequestKey: PullRequestKey;
  steps: Pick<RunStep, "nodeId" | "skillName" | "kind">[];
  startedByWatch?: WorkflowRun["startedByWatch"];
}): WorkflowRun {
  return {
    id,
    pullRequestKey,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    statusMessage: "Starting…",
    worktreePath: null,
    headSha: null,
    error: null,
    steps: steps.map(({ nodeId, skillName, kind }) => ({
      nodeId, skillName, kind, status: "waiting", summary: null, sessionId: null, activity: [], costUsd: null, asked: null,
      verdict: null, startedAt: null, finishedAt: null,
    })),
    findings: [],
    reviews: {},
    application: null,
    lastPush: null,
    publishedIn: {},
    lastPublishedReview: null,
    checks: {},
    startedByWatch,
  };
}

/** How many activity lines each step keeps for display. */
export const ACTIVITY_LIMIT = 40;

export const pendingReview: FindingReview = { decision: "pending", plan: "later" };

/** Accepting plans a fix in the next update; any other decision drops the plan. */
export function reviewFor(decision: FindingDecision): FindingReview {
  return { decision, plan: decision === "accepted" ? "fix" : "later" };
}

/** Only accepted findings can be planned; "later" keeps them accepted. */
export function plan(review: FindingReview, next: FindingPlan): FindingReview {
  return review.decision === "accepted" ? { ...review, plan: next } : review;
}

function planAll(reviews: Record<string, FindingReview>, findingIds: string[], next: FindingPlan) {
  return {
    ...reviews,
    ...Object.fromEntries(findingIds.map((id) => [id, plan(reviews[id] ?? pendingReview, next)])),
  };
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
      return { ...run, steps: updateStep(run.steps, event.nodeId, (step) => ({ ...step, status: "running", startedAt: receivedAt })) };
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
    case "stepNeedsInput":
      return {
        ...run,
        steps: updateStep(run.steps, event.nodeId, (step) => ({
          ...step,
          status: "needsInput",
          asked: { questions: event.questions, message: event.message },
          costUsd: event.costUsd,
        })),
      };
    case "stepResumed":
      return { ...run, steps: updateStep(run.steps, event.nodeId, (step) => ({ ...step, status: "running", asked: null })) };
    case "stepFinished":
      return {
        ...run,
        steps: updateStep(run.steps, event.nodeId, (step) => ({
          ...step,
          asked: null,
          status: event.status,
          summary: event.summary,
          verdict: event.verdict,
          costUsd: event.costUsd,
          finishedAt: receivedAt,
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
          step.status === "waiting" || step.status === "running" || step.status === "needsInput"
            ? { ...step, status: "skipped", asked: null }
            : step),
      };
  }
}

/**
 * Folds one application event into the run. Findings Claude addressed are
 * done, so their plan becomes "later"; the rest stay planned for another try.
 */
export function applyApplicationEvent(run: WorkflowRun, event: ApplicationEvent, receivedAt: string): WorkflowRun {
  const application = run.application;
  if (!application) return run;
  const update = (changes: Partial<FindingApplication>) => ({ ...run, application: { ...application, ...changes } });
  switch (event.type) {
    case "status":
      return update({ statusMessage: event.message });
    case "session":
      return update({ sessionId: event.sessionId });
    case "activity":
      return update({ activity: [...application.activity, event.text].slice(-ACTIVITY_LIMIT) });
    case "finished": {
      const addressed = event.results.filter((result) => result.addressed).map((result) => result.findingId);
      return {
        ...update({
          finishedAt: receivedAt,
          status: event.status,
          statusMessage: null,
          summary: event.summary,
          results: Object.fromEntries(event.results.map((result) => [result.findingId, result])),
          changes: event.changes,
          costUsd: event.costUsd,
        }),
        reviews: planAll(run.reviews, addressed, "later"),
      };
    }
  }
}

/** Updates the finding's check, as long as it is still the one with this id. */
function updateCheck(run: WorkflowRun, findingId: string, checkId: string, update: (check: FindingCheck) => FindingCheck) {
  const check = run.checks[findingId];
  return check?.id === checkId ? { ...run, checks: { ...run.checks, [findingId]: update(check) } } : run;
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
    case "findingPlanned":
      return updateRun(state, action.pullRequestKey, (run) => ({
        ...run,
        reviews: planAll(run.reviews, [action.findingId], action.plan),
      }));
    case "reviewPublished": {
      if (state[action.pullRequestKey]?.id !== action.runId) return state;
      const { findingIds, url, decision } = action.review;
      // Publishing a finding accepts it, whatever its triage was: the user chose to post it.
      const published: FindingReview = { decision: "accepted", plan: "later" };
      return updateRun(state, action.pullRequestKey, (run) => ({
        ...run,
        reviews: { ...run.reviews, ...Object.fromEntries(findingIds.map((id) => [id, published])) },
        publishedIn: { ...run.publishedIn, ...Object.fromEntries(findingIds.map((id) => [id, url])) },
        lastPublishedReview: { decision, url, publishedAt: action.publishedAt },
      }));
    }
    case "checkoutPushed":
      if (state[action.pullRequestKey]?.id !== action.runId) return state;
      return updateRun(state, action.pullRequestKey, (run) => ({
        ...run,
        lastPush: action.commit,
        application: run.application && { ...run.application, pushed: action.commit },
      }));
    case "applicationStarted":
      if (state[action.pullRequestKey]?.id !== action.runId) return state;
      return updateRun(state, action.pullRequestKey, (run) => ({ ...run, application: action.application }));
    case "applicationProgressed":
      if (state[action.pullRequestKey]?.application?.id !== action.applicationId) return state;
      return updateRun(state, action.pullRequestKey, (run) => applyApplicationEvent(run, action.event, action.receivedAt));
    case "findingExplained":
      if (state[action.pullRequestKey]?.id !== action.runId) return state;
      return updateRun(state, action.pullRequestKey, (run) => ({
        ...run,
        findings: run.findings.map((finding) => finding.id === action.findingId ? { ...finding, diagram: action.diagram } : finding),
      }));
    case "checkStarted":
      if (state[action.pullRequestKey]?.id !== action.runId) return state;
      return updateRun(state, action.pullRequestKey, (run) => ({
        ...run,
        checks: {
          ...run.checks,
          [action.findingId]: {
            id: action.checkId, checker: action.checker, status: "running", activity: [], result: null, error: null,
          },
        },
      }));
    case "checkActivity":
      return updateRun(state, action.pullRequestKey, (run) => updateCheck(run, action.findingId, action.checkId, (check) => ({
        ...check,
        activity: [...check.activity, action.text].slice(-ACTIVITY_LIMIT),
      })));
    case "checkFinished": {
      const { outcome } = action;
      return updateRun(state, action.pullRequestKey, (run) => updateCheck(run, action.findingId, action.checkId, (check) => (
        "result" in outcome
          ? { ...check, status: "done", result: outcome.result, error: null }
          : { ...check, status: "failed", result: null, error: outcome.error }
      )));
    }
  }
}

export function isRunInProgress(run: WorkflowRun | undefined) {
  return Boolean(run && !run.finishedAt);
}

export function isApplying(run: WorkflowRun | undefined) {
  return run?.application?.status === "running";
}

/** Accepted findings with this plan. */
export function plannedFindings(run: WorkflowRun, findingPlan: FindingPlan): Finding[] {
  return run.findings.filter((finding) => {
    const review = run.reviews[finding.id];
    return review?.decision === "accepted" && review.plan === findingPlan;
  });
}

/** The commit the checkout is at: the run's, or the last one pushed from it. */
export function checkoutSha(run: WorkflowRun) {
  return run.lastPush?.commitSha ?? run.headSha;
}

/** What the run's steps, its latest application and its findings' double-checks cost together. */
export function totalCostUsd(run: WorkflowRun) {
  const stepsCost = run.steps.reduce((total, step) => total + (step.costUsd ?? 0), 0);
  const checksCost = Object.values(run.checks).reduce((total, check) => total + (check.result?.costUsd ?? 0), 0);
  return stepsCost + (run.application?.costUsd ?? 0) + checksCost;
}
