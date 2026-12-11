import type { Skill } from "../../../lib/tauri/types";
import type { SequenceDirection } from "./graph";
import { inferSkillKind } from "./skillKind";
import type { WorkflowChange } from "./workflowsReducer";
import type { CanvasPosition, SkillKind } from "../types";

/**
 * The edits the skill list and the graph editor make to a workflow, as
 * changes for `apply`. The same edits serve a pull request's workflow and a
 * saved workflow being edited on its own.
 */
export function graphActions(apply: (change: WorkflowChange) => void) {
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
    setNodeInput: (nodeId: string, input: string) => apply({ type: "setNodeInput", nodeId, input }),
    tidyLayout: () => apply({ type: "tidyLayout" }),
  };
}

export type GraphActions = ReturnType<typeof graphActions>;
