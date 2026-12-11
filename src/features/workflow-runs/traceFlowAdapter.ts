/**
 * Lays out a finding's trace as a read-only React Flow diagram: a column per
 * file, in the order the trace reaches them, and a row per step, so the path
 * reads top to bottom and shows each move from one file to another.
 */
import { MarkerType, type Edge, type Node } from "@xyflow/react";

import type { ShownTraceStep } from "./traceSteps";

export const STEP_WIDTH = 200;
const COLUMN_GAP = 34;
const LANE_PADDING = 12;
const HEADER_HEIGHT = 40;
export const ROW_HEIGHT = 112;

export type TraceLane = { file: string; column: number };

export type TraceStepData = {
  number: number;
  line: number;
  note: string;
  /** The step's own line of code, once its excerpt has arrived. */
  code: string | null;
  failing: boolean;
};

export type TraceLaneData = { file: string; width: number; height: number };

export type TraceStepFlowNode = Node<TraceStepData, "traceStep">;
export type TraceLaneFlowNode = Node<TraceLaneData, "traceLane">;

/** Which side an arrow leaves and enters by: down within a file, sideways to another. */
export type Sides = { sourceHandle: "bottom-out" | "right-out" | "left-out"; targetHandle: "top-in" | "left-in" | "right-in" };

/** The files the trace goes through, each with its column, in the order it reaches them. */
export function traceLanes(steps: ShownTraceStep[]): TraceLane[] {
  const files = [...new Set(steps.map(({ step }) => step.file))];
  return files.map((file, column) => ({ file, column }));
}

export function sidesBetween(fromColumn: number, toColumn: number): Sides {
  if (fromColumn === toColumn) return { sourceHandle: "bottom-out", targetHandle: "top-in" };
  return fromColumn < toColumn
    ? { sourceHandle: "right-out", targetHandle: "left-in" }
    : { sourceHandle: "left-out", targetHandle: "right-in" };
}

/** How tall the diagram is, in pixels, at full size. */
export function traceDiagramHeight(stepCount: number) {
  return HEADER_HEIGHT + stepCount * ROW_HEIGHT + LANE_PADDING;
}

/** How wide the diagram is, in pixels, at full size. */
export function traceDiagramWidth(laneCount: number) {
  return laneCount * STEP_WIDTH + Math.max(0, laneCount - 1) * COLUMN_GAP + LANE_PADDING * 2;
}

/**
 * How tall to make the diagram's box so that, scaled down to fit `available`
 * pixels of width (never up), the diagram fills it without empty bands.
 */
export function fittedHeight(laneCount: number, stepCount: number, available: number, padding: number) {
  const scale = Math.min(1, (available - padding * 2) / traceDiagramWidth(laneCount));
  return Math.round(traceDiagramHeight(stepCount) * scale + padding * 2);
}

export function toTraceNodes(
  steps: ShownTraceStep[],
  codeAt: (step: ShownTraceStep) => string | null,
): (TraceStepFlowNode | TraceLaneFlowNode)[] {
  const lanes = traceLanes(steps);
  const columnOf = new Map(lanes.map((lane) => [lane.file, lane.column]));
  const laneHeight = traceDiagramHeight(steps.length);
  const laneNodes: TraceLaneFlowNode[] = lanes.map((lane) => ({
    id: `lane:${lane.file}`,
    type: "traceLane",
    position: { x: lane.column * (STEP_WIDTH + COLUMN_GAP) - LANE_PADDING, y: 0 },
    data: { file: lane.file, width: STEP_WIDTH + LANE_PADDING * 2, height: laneHeight },
    draggable: false,
    selectable: false,
    zIndex: -1,
  }));
  const stepNodes: TraceStepFlowNode[] = steps.map((shown, row) => ({
    id: `step:${shown.number}`,
    type: "traceStep",
    position: { x: (columnOf.get(shown.step.file) ?? 0) * (STEP_WIDTH + COLUMN_GAP), y: HEADER_HEIGHT + row * ROW_HEIGHT },
    data: { number: shown.number, line: shown.step.line, note: shown.step.note, code: codeAt(shown), failing: shown.failing },
    draggable: false,
    selectable: false,
  }));
  return [...laneNodes, ...stepNodes];
}

/** An arrow from each drawn step to the next; the one into the failing step is marked. */
export function toTraceEdges(steps: ShownTraceStep[]): Edge[] {
  const columnOf = new Map(traceLanes(steps).map((lane) => [lane.file, lane.column]));
  return steps.slice(1).map((to, index) => {
    const from = steps[index];
    const sides = sidesBetween(columnOf.get(from.step.file) ?? 0, columnOf.get(to.step.file) ?? 0);
    return {
      id: `step:${from.number}->step:${to.number}`,
      source: `step:${from.number}`,
      target: `step:${to.number}`,
      ...sides,
      type: "smoothstep",
      className: to.failing ? "trace-edge failing" : "trace-edge",
      markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14 },
      focusable: false,
    };
  });
}
