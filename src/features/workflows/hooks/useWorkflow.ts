import { useMemo } from "react";

import type { Skill } from "../../../lib/tauri/types";
import { emptyWorkflow, type SequenceDirection } from "../model/graph";
import { inferSkillKind } from "../model/skillKind";
import type { CanvasPosition, PullRequestKey, SkillKind, Workflow } from "../types";
import type { WorkflowChange } from "../model/workflowsReducer";
import { useWorkflowsContext } from "./useWorkflowsContext";

/** One pull request's workflow and the edits that can be made to it. */
export function useWorkflow(pullRequestKey: PullRequestKey) {
  const { workflows, change } = useWorkflowsContext();
  const workflow: Workflow = workflows[pullRequestKey] ?? emptyWorkflow;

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
      /** Replaces the graph with a copy of `workflow`, such as a template's. */
      replaceWith: (workflow: Workflow) => apply({ type: "replace", workflow: structuredClone(workflow) }),
    };
  }, [change, pullRequestKey]);

  return { workflow, ...actions };
}

export type WorkflowActions = Omit<ReturnType<typeof useWorkflow>, "workflow">;
