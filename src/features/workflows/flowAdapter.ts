/**
 * Translates the workflow model into React Flow's nodes and edges.
 *
 * React Flow only renders the workflow. It also keeps view-only state on its
 * nodes and edges (selection, measured size), so each conversion carries that
 * state over from the previous render instead of resetting it.
 */
import { MarkerType, type Edge, type Node } from "@xyflow/react";

import type { StepStatus } from "../workflow-runs/types";
import { stageIndexByNode } from "./model/graph";
import type { SkillKind, Workflow } from "./types";

export type SkillNodeData = {
  skillName: string;
  kind: SkillKind;
  stageNumber: number;
  status: StepStatus | null;
  missing: boolean;
  /** What the step gives its skill, if anything. */
  input: string | null;
};

export type SkillFlowNode = Node<SkillNodeData, "skill">;

export type FlowContext = {
  statusByNode: Map<string, StepStatus>;
  missingNodes: Set<string>;
};

export function toFlowNodes(workflow: Workflow, context: FlowContext, previous: SkillFlowNode[]): SkillFlowNode[] {
  const previousById = new Map(previous.map((node) => [node.id, node]));
  const stageIndex = stageIndexByNode(workflow);
  return Object.values(workflow.nodes).map((node) => {
    const earlier = previousById.get(node.id);
    return {
      id: node.id,
      type: "skill",
      position: node.position,
      selected: earlier?.selected ?? false,
      measured: earlier?.measured,
      data: {
        skillName: node.skillName,
        kind: node.kind,
        stageNumber: (stageIndex.get(node.id) ?? 0) + 1,
        status: context.statusByNode.get(node.id) ?? null,
        missing: context.missingNodes.has(node.id),
        input: node.input?.trim() || null,
      },
    };
  });
}

export function toFlowEdges(workflow: Workflow, context: FlowContext, previous: Edge[]): Edge[] {
  const selected = new Set(previous.filter((edge) => edge.selected).map((edge) => edge.id));
  return workflow.edges.map((edge) => ({
    id: edge.id,
    source: edge.from,
    target: edge.to,
    selected: selected.has(edge.id),
    animated: context.statusByNode.get(edge.to) === "running",
    markerEnd: { type: MarkerType.ArrowClosed, width: 18, height: 18 },
  }));
}
