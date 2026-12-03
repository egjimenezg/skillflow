import { createContext, useCallback, useContext, useMemo, useReducer, type ReactNode } from "react";

import { commandErrorMessage } from "../../lib/tauri/github";
import type { PullRequest, RunEvent } from "../../lib/tauri/types";
import { cancelWorkflowRun, startWorkflowRun } from "../../lib/tauri/workflowRuns";
import { pullRequestKey } from "../pull-requests/identity";
import { executionOrder } from "../workflows/graph";
import type { PullRequestKey, Workflow } from "../workflows/types";
import { isRunInProgress, workflowRunsReducer, type WorkflowRunsAction, type WorkflowRunsState } from "./runsReducer";
import type { FindingDecision, WorkflowRun } from "./types";

/** The pull request a run works on, and the account whose token fetches it. */
export type RunTarget = { pullRequest: PullRequest; accountId: number };

type WorkflowRunsContextValue = {
  runs: WorkflowRunsState;
  dispatch: (action: WorkflowRunsAction) => void;
  startRun: (target: RunTarget, workflow: Workflow) => void;
};

const WorkflowRunsContext = createContext<WorkflowRunsContextValue | null>(null);

function newRun(key: PullRequestKey, workflow: Workflow): WorkflowRun {
  return {
    id: crypto.randomUUID(),
    pullRequestKey: key,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    statusMessage: "Starting…",
    worktreePath: null,
    headSha: null,
    error: null,
    steps: executionOrder(workflow).map((nodeId) => {
      const node = workflow.nodes[nodeId];
      return {
        nodeId, skillName: node.skillName, kind: node.kind,
        status: "waiting", summary: null, sessionId: null, activity: [], costUsd: null,
      };
    }),
    findings: [],
    reviews: {},
  };
}

/**
 * Keeps the latest run of each pull request's workflow, in memory. Runs
 * execute in Rust (`src-tauri/src/runs.rs`); this provider starts them and
 * folds their streamed events into state.
 */
export function WorkflowRunsProvider({ children }: { children: ReactNode }) {
  const [runs, dispatch] = useReducer(workflowRunsReducer, {});

  const startRun = useCallback(({ pullRequest, accountId }: RunTarget, workflow: Workflow) => {
    const key = pullRequestKey(pullRequest);
    const run = newRun(key, workflow);
    const progress = (event: RunEvent) =>
      dispatch({ type: "runProgressed", pullRequestKey: key, runId: run.id, event, receivedAt: new Date().toISOString() });

    dispatch({ type: "runStarted", run });
    startWorkflowRun(
      {
        runId: run.id,
        accountId,
        repository: pullRequest.repository_full_name,
        pullNumber: pullRequest.number,
        baseRef: pullRequest.base.ref,
        steps: run.steps.map(({ nodeId, skillName, kind }) => ({ nodeId, skillName, kind })),
      },
      progress,
    ).catch((reason) => progress({ type: "runFinished", error: commandErrorMessage(reason, "The run could not start.") }));
  }, []);

  const value = useMemo(() => ({ runs, dispatch, startRun }), [runs, startRun]);
  return <WorkflowRunsContext.Provider value={value}>{children}</WorkflowRunsContext.Provider>;
}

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
