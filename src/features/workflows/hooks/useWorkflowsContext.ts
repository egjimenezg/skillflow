import { useContext } from "react";

import { WorkflowsContext } from "../WorkflowsProvider";

/** The workflows state; throws outside `<WorkflowsProvider>` so a missing provider fails loudly. */
export function useWorkflowsContext() {
  const context = useContext(WorkflowsContext);
  if (!context) throw new Error("Workflow hooks must be used inside <WorkflowsProvider>.");
  return context;
}
