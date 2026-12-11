import { useContext } from "react";

import { WorkflowRunsContext } from "../WorkflowRunsProvider";

/** The latest run of every pull request, such as to show the runs review watches started. */
export function useWorkflowRuns() {
  const context = useContext(WorkflowRunsContext);
  if (!context) throw new Error("useWorkflowRuns must be used inside <WorkflowRunsProvider>.");
  return context.runs;
}
