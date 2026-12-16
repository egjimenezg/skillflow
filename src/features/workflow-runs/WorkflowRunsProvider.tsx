import { createContext, useCallback, useMemo, useReducer, useState, type ReactNode } from "react";

import { commandErrorMessage } from "../../lib/tauri/github";
import { saveCheckerChoice, saveWorkflowRun, type ChoiceFor } from "../../lib/tauri/savedWork";
import type { ApplicationEvent, Checker, PullRequest, RunEvent } from "../../lib/tauri/types";
import { doubleCheckFinding, startFindingApplication, startWorkflowRun } from "../../lib/tauri/workflowRuns";
import { pullRequestKey } from "../pull-requests/identity";
import { useSaveChanges } from "../saved-work/hooks/useSaveChanges";
import { useSavedWork } from "../saved-work/hooks/useSavedWork";
import { executionOrder } from "../workflows/model/graph";
import type { Workflow } from "../workflows/types";
import {
  checkoutSha, newRun, plannedFindings, workflowRunsReducer, type WorkflowRunsAction, type WorkflowRunsState,
} from "./runsReducer";
import type { Finding, FindingApplication, WorkflowRun } from "./types";

/** The pull request a run works on, and the account whose token fetches it. */
export type RunTarget = { pullRequest: PullRequest; accountId: number };

export type WorkflowRunsContextValue = {
  runs: WorkflowRunsState;
  dispatch: (action: WorkflowRunsAction) => void;
  startRun: (target: RunTarget, workflow: Workflow) => void;
  applyFindings: (pullRequest: PullRequest, run: WorkflowRun) => void;
  doubleCheck: (pullRequest: PullRequest, run: WorkflowRun, finding: Finding, checker: Checker) => void;
  /** The agent, model and effort last chosen for each purpose; `null` until one is. */
  choices: Record<ChoiceFor, Checker | null>;
  choose: (purpose: ChoiceFor, checker: Checker) => void;
};

/** Read it through the hooks in `hooks/`, not directly. */
export const WorkflowRunsContext = createContext<WorkflowRunsContextValue | null>(null);

function newApplication(findingIds: string[]): FindingApplication {
  return {
    id: crypto.randomUUID(),
    startedAt: new Date().toISOString(),
    finishedAt: null,
    status: "running",
    statusMessage: "Starting…",
    findingIds,
    sessionId: null,
    activity: [],
    summary: null,
    results: {},
    changes: null,
    costUsd: null,
    pushed: null,
  };
}

/**
 * Keeps the latest run of each pull request's workflow. Runs execute in Rust
 * (`src-tauri/src/runs.rs`); this provider starts them, folds their streamed
 * events into state, and saves each run as it changes.
 */
export function WorkflowRunsProvider({ children }: { children: ReactNode }) {
  const { restored, save } = useSavedWork();
  const [runs, dispatch] = useReducer(workflowRunsReducer, restored.runs);
  useSaveChanges(runs, (key, run) => run && save(`run ${key}`, () => saveWorkflowRun(key, run)));

  const [choices, rememberChoices] = useState<Record<ChoiceFor, Checker | null>>({
    doubleCheck: restored.checker,
    diagram: restored.diagramChecker,
  });
  const choose = useCallback((purpose: ChoiceFor, next: Checker) => {
    rememberChoices((current) => ({ ...current, [purpose]: next }));
    save(`${purpose} choice`, () => saveCheckerChoice(next, purpose));
  }, [save]);

  const startRun = useCallback(({ pullRequest, accountId }: RunTarget, workflow: Workflow) => {
    const key = pullRequestKey(pullRequest);
    const run = newRun({
      id: crypto.randomUUID(),
      pullRequestKey: key,
      steps: executionOrder(workflow).map((nodeId) => workflow.nodes[nodeId]).map(({ id, skillName, kind }) => ({ nodeId: id, skillName, kind })),
    });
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
        steps: run.steps.map(({ nodeId, skillName, kind }) => ({ nodeId, skillName, kind, input: workflow.nodes[nodeId]?.input?.trim() || undefined })),
      },
      progress,
    ).catch((reason) => progress({ type: "runFinished", error: commandErrorMessage(reason, "The run could not start.") }));
  }, []);

  const applyFindings = useCallback((pullRequest: PullRequest, run: WorkflowRun) => {
    const key = pullRequestKey(pullRequest);
    const findings = plannedFindings(run, "fix");
    const application = newApplication(findings.map((finding) => finding.id));
    const progress = (event: ApplicationEvent) => dispatch({
      type: "applicationProgressed", pullRequestKey: key, applicationId: application.id, event,
      receivedAt: new Date().toISOString(),
    });

    dispatch({ type: "applicationStarted", pullRequestKey: key, runId: run.id, application });
    startFindingApplication(
      {
        applicationId: application.id,
        repository: pullRequest.repository_full_name,
        pullNumber: pullRequest.number,
        baseRef: pullRequest.base.ref,
        headSha: checkoutSha(run) ?? "",
        findings: findings.map(({ id, severity, title, explanation, file, line, suggestedChange, trace }) =>
          ({ id, severity, title, explanation, file, line, suggestedChange, trace })),
      },
      progress,
    ).catch((reason) => progress({
      type: "finished", status: "failed", summary: commandErrorMessage(reason, "Claude Code could not start."),
      results: [], changes: null, costUsd: null,
    }));
  }, []);

  const doubleCheck = useCallback((pullRequest: PullRequest, run: WorkflowRun, finding: Finding, checker: Checker) => {
    const key = pullRequestKey(pullRequest);
    const checkId = crypto.randomUUID();
    const ids = { pullRequestKey: key, findingId: finding.id, checkId };

    dispatch({ type: "checkStarted", runId: run.id, checker, ...ids });
    const { severity, title, explanation, file, line, trace } = finding;
    doubleCheckFinding(
      {
        checkId,
        repository: pullRequest.repository_full_name,
        pullNumber: pullRequest.number,
        baseRef: pullRequest.base.ref,
        commit: run.headSha ?? "",
        finding: { severity, title, explanation, file, line, trace },
        checker,
      },
      (text) => dispatch({ type: "checkActivity", text, ...ids }),
    ).then(
      (result) => dispatch({ type: "checkFinished", outcome: { result }, ...ids }),
      (reason) => dispatch({
        type: "checkFinished", outcome: { error: commandErrorMessage(reason, "The double-check could not run.") }, ...ids,
      }),
    );
  }, []);

  const value = useMemo(
    () => ({ runs, dispatch, startRun, applyFindings, doubleCheck, choices, choose }),
    [runs, startRun, applyFindings, doubleCheck, choices, choose],
  );
  return <WorkflowRunsContext.Provider value={value}>{children}</WorkflowRunsContext.Provider>;
}
