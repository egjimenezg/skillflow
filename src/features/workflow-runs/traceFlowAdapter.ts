/**
 * Lays out a finding's trace as a read-only React Flow diagram: a column per
 * file, in the order the trace reaches them, and a row per step, so the path
 * reads top to bottom and shows each move from one file to another. When the
 * files don't fit side by side, the steps are stacked in one column instead,
 * each naming its file. Rows are as tall as their steps, so every note shows
 * whole: the diagram is drawn at full size and scrolls, rather than shrinking
 * to fit.
 */
import { MarkerType, type Edge, type Node } from "@xyflow/react";

import type { ShownTraceStep } from "./traceSteps";

export const STEP_WIDTH = 260;
const COLUMN_GAP = 40;
export const LANE_PADDING = 12;
const HEADER_HEIGHT = 40;
/** The space between one step and the next, for the arrow. */
const ROW_GAP = 30;
/** A step's height, in pixels, until it has been drawn and measured. */
export const UNMEASURED_STEP_HEIGHT = 96;

/** Each drawn step's height in pixels, by its number in the trace. */
export type StepHeights = ReadonlyMap<number, number>;

/**
 * How the steps are arranged: a column per file, or `stacked` in one column,
 * where a step can be wider than in a file's column.
 */
export type TraceLayout = { stacked: boolean; stepWidth: number };

export const COLUMNS: TraceLayout = { stacked: false, stepWidth: STEP_WIDTH };

export type TraceLane = { file: string; column: number };

export type TraceStepData = {
  number: number;
  line: number;
  note: string;
  /** The step's own line of code, once its excerpt has arrived. */
  code: string | null;
  failing: boolean;
  /** The step's file, named in the step itself when there's no file column to say it. */
  file: string | null;
  /** In pixels. */
  width: number;
  /** Reports the step's drawn height, which places the rows below it. */
  onMeasure: (number: number, height: number) => void;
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

function heightOf(shown: ShownTraceStep, heights: StepHeights) {
  return heights.get(shown.number) ?? UNMEASURED_STEP_HEIGHT;
}

/**
 * Where each step's row starts, in pixels from the top: one row per step,
 * each as tall as its step, under the files' headers unless `stacked`.
 */
export function rowTops(steps: ShownTraceStep[], heights: StepHeights, stacked = false) {
  let top = stacked ? 0 : HEADER_HEIGHT;
  return steps.map((shown) => {
    const rowTop = top;
    top += heightOf(shown, heights) + ROW_GAP;
    return rowTop;
  });
}

/** How tall the diagram is, in pixels. */
export function traceDiagramHeight(steps: ShownTraceStep[], heights: StepHeights, stacked = false) {
  const last = steps.length - 1;
  if (last < 0) return (stacked ? 0 : HEADER_HEIGHT) + LANE_PADDING;
  return rowTops(steps, heights, stacked)[last] + heightOf(steps[last], heights) + LANE_PADDING;
}

/** How wide the diagram is, in pixels, with `columns` side by side. */
export function traceDiagramWidth(columns: number, stepWidth = STEP_WIDTH) {
  return columns * stepWidth + Math.max(0, columns - 1) * COLUMN_GAP + LANE_PADDING * 2;
}

export function toTraceNodes(
  steps: ShownTraceStep[],
  codeAt: (step: ShownTraceStep) => string | null,
  heights: StepHeights,
  onMeasure: TraceStepData["onMeasure"],
  layout: TraceLayout = COLUMNS,
): (TraceStepFlowNode | TraceLaneFlowNode)[] {
  const { stacked, stepWidth } = layout;
  const lanes = stacked ? [] : traceLanes(steps);
  const columnOf = new Map(lanes.map((lane) => [lane.file, lane.column]));
  const laneHeight = traceDiagramHeight(steps, heights);
  const tops = rowTops(steps, heights, stacked);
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
    position: { x: (columnOf.get(shown.step.file) ?? 0) * (STEP_WIDTH + COLUMN_GAP), y: tops[row] },
    data: {
      number: shown.number,
      line: shown.step.line,
      note: shown.step.note,
      code: codeAt(shown),
      failing: shown.failing,
      file: stacked ? shown.step.file : null,
      width: stepWidth,
      onMeasure,
    },
    draggable: false,
    selectable: false,
  }));
  return [...laneNodes, ...stepNodes];
}

/**
 * An arrow from each drawn step to the next; the one into the failing step is
 * marked. Stacked steps are all in one column, so every arrow goes down.
 */
export function toTraceEdges(steps: ShownTraceStep[], stacked = false): Edge[] {
  const columnOf = new Map(stacked ? [] : traceLanes(steps).map((lane) => [lane.file, lane.column]));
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
