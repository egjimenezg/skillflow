import { useContext } from "react";

import { WorkflowRunsContext } from "../WorkflowRunsProvider";

/** The agent, model and effort the user last chose for double-checks, kept for the session. */
export function useCheckerChoice() {
  const context = useContext(WorkflowRunsContext);
  if (!context) throw new Error("useCheckerChoice must be used inside <WorkflowRunsProvider>.");
  return { checker: context.checker, setChecker: context.setChecker };
}
