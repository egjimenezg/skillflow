import { useMemo } from "react";

import type { Skill } from "../../../lib/tauri/types";
import { emptyWorkflow, type SequenceDirection } from "../model/graph";
import { inferSkillKind } from "../model/skillKind";
import type { CanvasPosition, PullRequestKey, SkillKind, Workflow } from "../types";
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
      addSkill: (skill: Skill) => apply({
        type: "appendNode",
        node: { id: crypto.randomUUID(), skillId: skill.id, skillName: skill.command, kind: inferSkillKind(skill) },
      }),
      removeNodes: (nodeIds: string[]) => apply({ type: "removeNodes", nodeIds }),
      connect: (from: string, to: string) => apply({ type: "connect", from, to }),
      removeEdges: (edgeIds: string[]) => apply({ type: "removeEdges", edgeIds }),
      moveNodes: (positions: Record<string, CanvasPosition>) => apply({ type: "moveNodes", positions }),
      moveInSequence: (nodeId: string, direction: SequenceDirection) => apply({ type: "moveInSequence", nodeId, direction }),
      setNodeKind: (nodeId: string, kind: SkillKind) => apply({ type: "setNodeKind", nodeId, kind }),
      tidyLayout: () => apply({ type: "tidyLayout" }),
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

export type WorkflowActions = Omit<ReturnType<typeof useWorkflow>, "workflow" | "templateId">;
