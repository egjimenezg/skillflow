import { useContext, useMemo } from "react";

import { cancelWorkflowRun } from "../../../lib/tauri/workflowRuns";
import type { PullRequestKey, Workflow } from "../../workflows/model/types";
import type { PublishedReview, PullRequest, PushedCommit } from "../../../lib/tauri/types";
import { isApplying, isRunInProgress } from "../runsReducer";
import type { FindingDecision, FindingPlan, WorkflowRun } from "../types";
import { WorkflowRunsContext, type RunTarget } from "../WorkflowRunsProvider";

/** The latest run of one pull request's workflow and the actions on it. */
export function useWorkflowRun(pullRequestKey: PullRequestKey) {
  const context = useContext(WorkflowRunsContext);
  if (!context) throw new Error("useWorkflowRun must be used inside <WorkflowRunsProvider>.");
  const { runs, dispatch, startRun, applyFindings } = context;
  const run = runs[pullRequestKey];

  const actions = useMemo(() => ({
    start: (target: RunTarget, workflow: Workflow) => startRun(target, workflow),
    /** Has Claude Code address the run's queued findings in its checkout. */
    applyQueued: (pullRequest: PullRequest, run: WorkflowRun) => applyFindings(pullRequest, run),
    cancel: (runId: string) => void cancelWorkflowRun(runId),
    decide: (findingIds: string[], decision: FindingDecision) =>
      dispatch({ type: "findingsDecided", pullRequestKey, findingIds, decision }),
    planFinding: (findingId: string, plan: FindingPlan) =>
      dispatch({ type: "findingPlanned", pullRequestKey, findingId, plan }),
    /** Marks findings as published, after `publishFindingsReview` succeeded. */
    recordPublished: (runId: string, review: PublishedReview) =>
      dispatch({ type: "findingsPublished", pullRequestKey, runId, findingIds: review.findingIds, url: review.url }),
    /** Records a commit pushed from the run's checkout, after `pushCheckout` succeeded. */
    recordPush: (runId: string, commit: PushedCommit) =>
      dispatch({ type: "checkoutPushed", pullRequestKey, runId, commit }),
  }), [applyFindings, dispatch, pullRequestKey, startRun]);

  return { run, running: isRunInProgress(run), applying: isApplying(run), ...actions };
}
