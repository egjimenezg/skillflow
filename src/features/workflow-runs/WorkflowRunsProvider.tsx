import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, type ReactNode } from "react";

import { executionOrder } from "../workflows/graph";
import type { PullRequestKey, Workflow } from "../workflows/types";
import { startMockRun, type StopRun } from "./mockRunner";
import { isRunInProgress, workflowRunsReducer, type WorkflowRunsAction, type WorkflowRunsState } from "./runsReducer";
import type { FindingDecision, WorkflowRun } from "./types";

type WorkflowRunsContextValue = {
  runs: WorkflowRunsState;
  dispatch: (action: WorkflowRunsAction) => void;
  startRun: (pullRequestKey: PullRequestKey, workflow: Workflow) => void;
};

const WorkflowRunsContext = createContext<WorkflowRunsContextValue | null>(null);

function newRun(pullRequestKey: PullRequestKey, workflow: Workflow): WorkflowRun {
  return {
    id: crypto.randomUUID(),
    pullRequestKey,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    steps: executionOrder(workflow).map((nodeId) => {
      const node = workflow.nodes[nodeId];
      return { nodeId, skillName: node.skillName, kind: node.kind, status: "waiting", summary: null };
    }),
    findings: [],
    reviews: {},
  };
}

/** Keeps the latest run of each pull request's workflow, in memory. */
export function WorkflowRunsProvider({ children }: { children: ReactNode }) {
  const [runs, dispatch] = useReducer(workflowRunsReducer, {});
  const stopFunctions = useRef(new Map<PullRequestKey, StopRun>());

  useEffect(() => {
    const running = stopFunctions.current;
    return () => {
      for (const stop of running.values()) stop();
      running.clear();
    };
  }, []);

  const startRun = useCallback((pullRequestKey: PullRequestKey, workflow: Workflow) => {
    stopFunctions.current.get(pullRequestKey)?.();
    const run = newRun(pullRequestKey, workflow);
    dispatch({ type: "runStarted", run });
    const stop = startMockRun(run.id, run.steps, (event) => {
      dispatch({ type: "runProgressed", pullRequestKey, runId: run.id, event });
      if (event.type === "runFinished") stopFunctions.current.delete(pullRequestKey);
    });
    stopFunctions.current.set(pullRequestKey, stop);
  }, []);

  const value = useMemo(() => ({ runs, dispatch, startRun }), [runs, startRun]);
  return <WorkflowRunsContext.Provider value={value}>{children}</WorkflowRunsContext.Provider>;
}

/** The latest run of one pull request's workflow and the triage actions on its findings. */
export function useWorkflowRun(pullRequestKey: PullRequestKey) {
  const context = useContext(WorkflowRunsContext);
  if (!context) throw new Error("useWorkflowRun must be used inside <WorkflowRunsProvider>.");
  const { runs, dispatch, startRun } = context;
  const run = runs[pullRequestKey];

  const actions = useMemo(() => ({
    start: (workflow: Workflow) => startRun(pullRequestKey, workflow),
    decide: (findingIds: string[], decision: FindingDecision) =>
      dispatch({ type: "findingsDecided", pullRequestKey, findingIds, decision }),
    setAddressInNextUpdate: (findingId: string, addressInNextUpdate: boolean) =>
      dispatch({ type: "findingScheduled", pullRequestKey, findingId, addressInNextUpdate }),
  }), [dispatch, pullRequestKey, startRun]);

  return { run, running: isRunInProgress(run), ...actions };
}
