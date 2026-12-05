import { useWorkflowsContext } from "./useWorkflowsContext";

/** Every configured workflow, keyed by pull request; for summaries such as the PR list. */
export function useWorkflows() {
  return useWorkflowsContext().workflows;
}
