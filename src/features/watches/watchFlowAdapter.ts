/**
 * Lays out a watch's flow (`model/watchFlow.ts`) as React Flow nodes and
 * edges. The diagram is read-only, so positions are fixed here.
 */
import { MarkerType, type Edge, type Node } from "@xyflow/react";

import type { WatchFlowEdge, WatchStage, WatchStageId } from "./model/watchFlow";

export type WatchStageFlowNode = Node<WatchStage, "stage">;

const COLUMN = 220;
const ROW = 118;

const positions: Record<WatchStageId, { x: number; y: number }> = {
  waiting: { x: 0, y: ROW / 2 },
  run: { x: COLUMN, y: ROW / 2 },
  alreadyRan: { x: COLUMN * 2, y: 0 },
  needsAttention: { x: COLUMN * 2, y: ROW },
  newCommits: { x: COLUMN * 3, y: 0 },
  pickedAgain: { x: COLUMN * 3, y: ROW },
  secondReview: { x: COLUMN * 4, y: 0 },
};

/**
 * Edges that go back or down leave and enter through other sides, so the
 * loop back to "Runs" reads as one.
 */
const handles: Partial<Record<`${WatchStageId}->${WatchStageId}`, { sourceHandle: string; targetHandle: string }>> = {
  "secondReview->pickedAgain": { sourceHandle: "bottom-out", targetHandle: "right-in" },
  "pickedAgain->run": { sourceHandle: "bottom-out", targetHandle: "bottom-in" },
};

export function toStageNodes(stages: WatchStage[]): WatchStageFlowNode[] {
  return stages.map((stage) => ({
    id: stage.id,
    type: "stage",
    position: positions[stage.id],
    data: stage,
    draggable: false,
    selectable: false,
  }));
}

export function toStageEdges(edges: WatchFlowEdge[], stages: WatchStage[]): Edge[] {
  const occupied = new Set(stages.filter((stage) => stage.pullRequests.length > 0).map((stage) => stage.id));
  return edges.map((edge) => {
    const id = `${edge.from}->${edge.to}` as const;
    return {
      id,
      source: edge.from,
      target: edge.to,
      label: edge.label,
      type: "smoothstep",
      animated: occupied.has(edge.to),
      className: occupied.has(edge.to) ? "watch-flow-edge active" : "watch-flow-edge",
      markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14 },
      sourceHandle: handles[id]?.sourceHandle ?? "right-out",
      targetHandle: handles[id]?.targetHandle ?? "left-in",
    };
  });
}
