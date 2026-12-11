import { useMemo } from "react";

import { emptyWorkflow } from "../model/graph";
import { graphActions } from "../model/graphActions";
import type { PullRequestKey, Workflow } from "../types";
import type { WorkflowChange } from "../model/workflowsReducer";
import { useWorkflowsContext } from "./useWorkflowsContext";

/** One pull request's workflow, the template it was copied from, and the edits that can be made to it. */
export function useWorkflow(pullRequestKey: PullRequestKey) {
  const { workflows, change, templateOrigins, rememberTemplate } = useWorkflowsContext();
  const workflow: Workflow = workflows[pullRequestKey] ?? emptyWorkflow;
  const templateId = templateOrigins[pullRequestKey] ?? null;

  const actions = useMemo(() => {
    const apply = (workflowChange: WorkflowChange) => change(pullRequestKey, workflowChange);
    return {
      ...graphActions(apply),
      /** Replaces the graph with a copy of a template's, and remembers the template. */
      copyTemplate: (workflow: Workflow, templateId: string) => {
        apply({ type: "replace", workflow: structuredClone(workflow) });
        rememberTemplate(pullRequestKey, templateId);
      },
      /** Remembers the template this workflow was saved as, so it can be updated from here. */
      rememberTemplate: (templateId: string | null) => rememberTemplate(pullRequestKey, templateId),
    };
  }, [change, pullRequestKey, rememberTemplate]);

  return { workflow, templateId, ...actions };
}
