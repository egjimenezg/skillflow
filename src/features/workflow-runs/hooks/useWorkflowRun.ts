import { useContext, useMemo } from "react";

import { cancelWorkflowRun } from "../../../lib/tauri/workflowRuns";
import type { PullRequestKey, Workflow } from "../../workflows/types";
import { isRunInProgress } from "../runsReducer";
import type { FindingDecision } from "../types";
import { WorkflowRunsContext, type RunTarget } from "../WorkflowRunsProvider";

/** The latest run of one pull request's workflow and the actions on it. */
export function useWorkflowRun(pullRequestKey: PullRequestKey) {
  const context = useContext(WorkflowRunsContext);
  if (!context) throw new Error("useWorkflowRun must be used inside <WorkflowRunsProvider>.");
  const { runs, dispatch, startRun } = context;
  const run = runs[pullRequestKey];

  const actions = useMemo(() => ({
    start: (target: RunTarget, workflow: Workflow) => startRun(target, workflow),
    cancel: (runId: string) => void cancelWorkflowRun(runId),
    decide: (findingIds: string[], decision: FindingDecision) =>
      dispatch({ type: "findingsDecided", pullRequestKey, findingIds, decision }),
    setAddressInNextUpdate: (findingId: string, addressInNextUpdate: boolean) =>
      dispatch({ type: "findingScheduled", pullRequestKey, findingId, addressInNextUpdate }),
  }), [dispatch, pullRequestKey, startRun]);

  return { run, running: isRunInProgress(run), ...actions };
}
