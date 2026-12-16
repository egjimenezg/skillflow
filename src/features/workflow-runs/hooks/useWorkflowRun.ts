import { useContext, useMemo } from "react";

import { cancelWorkflowRun, explainFinding } from "../../../lib/tauri/workflowRuns";
import type { PullRequestKey, Workflow } from "../../workflows/types";
import type { Checker, PublishedReview, PullRequest, PushedCommit } from "../../../lib/tauri/types";
import { isApplying, isRunInProgress } from "../runsReducer";
import type { Finding, FindingDecision, FindingPlan, WorkflowRun } from "../types";
import { WorkflowRunsContext, type RunTarget } from "../WorkflowRunsProvider";

/** The latest run of one pull request's workflow and the actions on it. */
export function useWorkflowRun(pullRequestKey: PullRequestKey) {
  const context = useContext(WorkflowRunsContext);
  if (!context) throw new Error("useWorkflowRun must be used inside <WorkflowRunsProvider>.");
  const { runs, dispatch, startRun, applyFindings, doubleCheck } = context;
  const run = runs[pullRequestKey];

  const actions = useMemo(() => ({
    start: (target: RunTarget, workflow: Workflow) => startRun(target, workflow),
    /** Has Claude Code address the run's queued findings in its checkout. */
    applyQueued: (pullRequest: PullRequest, run: WorkflowRun) => applyFindings(pullRequest, run),
    /** Cancels a run, an application or a double-check, by its id. */
    cancel: (runId: string) => void cancelWorkflowRun(runId),
    /** Has a fresh Claude Code session check whether one finding is real. */
    doubleCheck: (pullRequest: PullRequest, run: WorkflowRun, finding: Finding, checker: Checker) =>
      doubleCheck(pullRequest, run, finding, checker),
    decide: (findingIds: string[], decision: FindingDecision) =>
      dispatch({ type: "findingsDecided", pullRequestKey, findingIds, decision }),
    planFinding: (findingId: string, plan: FindingPlan) =>
      dispatch({ type: "findingPlanned", pullRequestKey, findingId, plan }),
    /** Records a review sent to GitHub and the findings in it, after `publishFindingsReview` succeeded. */
    recordPublished: (runId: string, review: PublishedReview) =>
      dispatch({ type: "reviewPublished", pullRequestKey, runId, review, publishedAt: new Date().toISOString() }),
    /**
     * Has the chosen agent draw the diagram explaining a finding whose review
     * gave none, and keeps it with the finding. It's kept even if the
     * finding's view closed meanwhile.
     * @returns What drawing it took.
     * @throws With the reason when no diagram came, including a cancel
     * (`cancel` with the same `explanationId`).
     */
    explain: async (pullRequest: PullRequest, run: WorkflowRun, finding: Finding, explanationId: string, checker: Checker) => {
      const explained = await explainFinding({
        explanationId,
        repository: pullRequest.repository_full_name,
        commit: run.headSha ?? "",
        finding: { title: finding.title, explanation: finding.explanation, file: finding.file, line: finding.line, trace: finding.trace },
        checker,
      });
      dispatch({ type: "findingExplained", pullRequestKey, runId: run.id, findingId: finding.id, diagram: explained.diagram });
      return explained;
    },
    /** Records a commit pushed from the run's checkout, after `pushCheckout` succeeded. */
    recordPush: (runId: string, commit: PushedCommit) =>
      dispatch({ type: "checkoutPushed", pullRequestKey, runId, commit }),
  }), [applyFindings, dispatch, doubleCheck, pullRequestKey, startRun]);

  return { run, running: isRunInProgress(run), applying: isApplying(run), ...actions };
}
