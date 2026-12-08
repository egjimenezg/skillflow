import { useContext, useEffect, useRef, useState } from "react";

import { onWatchRunEvent, onWatchRunStarted } from "../../../lib/tauri/watches";
import { useWorkflowsContext } from "../../workflows/hooks/useWorkflowsContext";
import type { PullRequestKey, Workflow } from "../../workflows/types";
import { newRun } from "../runsReducer";
import { WorkflowRunsContext } from "../WorkflowRunsProvider";

/**
 * Shows the runs review watches start like the user's own: each becomes its
 * pull request's latest run, and its events are folded in as they arrive. A
 * pull request with no workflow yet gets a copy of the watch's template, so
 * its graph shows the run's progress.
 *
 * @returns `true` once both listeners are attached, so no run can start unseen.
 */
export function useWatchRunEvents() {
  const runsContext = useContext(WorkflowRunsContext);
  if (!runsContext) throw new Error("useWatchRunEvents must be used inside <WorkflowRunsProvider>.");
  const { dispatch } = runsContext;
  const { workflows, change, rememberTemplate } = useWorkflowsContext();
  const [listening, setListening] = useState(false);

  // Read through a ref, so the listeners don't re-attach on every workflow edit.
  const latestWorkflows = useRef(workflows);
  useEffect(() => {
    latestWorkflows.current = workflows;
  }, [workflows]);

  useEffect(() => {
    let stopped = false;
    const started = onWatchRunStarted((started) => {
      const key = `${started.repository}#${started.number}` as PullRequestKey;
      if (!Object.keys(latestWorkflows.current[key]?.nodes ?? {}).length) {
        change(key, { type: "replace", workflow: structuredClone(started.workflow) as Workflow });
        rememberTemplate(key, started.templateId);
      }
      dispatch({
        type: "runStarted",
        run: newRun({
          id: started.runId,
          pullRequestKey: key,
          steps: started.steps,
          startedByWatch: { watchId: started.watchId, templateName: started.templateName },
        }),
      });
    });
    const progressed = onWatchRunEvent(({ runId, pullRequest, event }) => dispatch({
      type: "runProgressed", pullRequestKey: pullRequest as PullRequestKey, runId, event, receivedAt: new Date().toISOString(),
    }));
    void Promise.all([started, progressed]).then(() => {
      if (!stopped) setListening(true);
    });
    return () => {
      stopped = true;
      void started.then((stop) => stop());
      void progressed.then((stop) => stop());
    };
  }, [change, dispatch, rememberTemplate]);

  return listening;
}
