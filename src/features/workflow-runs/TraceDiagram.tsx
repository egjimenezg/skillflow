import { useCallback, useMemo, useState } from "react";

import { DiagramViewer } from "../../components/DiagramViewer";
import { useElementWidth } from "../../hooks/useElementWidth";

import {
  LANE_PADDING, STEP_WIDTH, toTraceEdges, toTraceNodes, traceDiagramHeight, traceDiagramWidth, traceLanes, type StepHeights, type TraceLayout,
} from "./traceFlowAdapter";
import type { ShownTraceStep } from "./traceSteps";
import { TraceLaneNode, TraceStepNode } from "./TraceStepNode";
import type { CodeExcerpt } from "./types";

const nodeTypes = { traceStep: TraceStepNode, traceLane: TraceLaneNode };
/** Room around the diagram inside its box, in pixels. */
const MARGIN = 24;
/** The box opens no shorter or taller than this, in pixels; the diagram is fitted inside. */
const MIN_HEIGHT = 200;
const MAX_HEIGHT = 520;
/** The widest a stacked step gets, in pixels; wider, a note gets hard to read. */
const MAX_STACKED_STEP_WIDTH = 560;

/**
 * A finding's trace as a diagram: a column per file and an arrow per step,
 * ending at the step where it goes wrong. When the files' columns don't fit
 * side by side, the steps are stacked in one column, each naming its file,
 * so the diagram reads top to bottom. It sits in a box that can be panned,
 * zoomed and opened over the whole window. Clicking a step shows its code in
 * the list below (`onShowStep`).
 */
export function TraceDiagram({ steps, excerptAt, onShowStep }: {
  steps: ShownTraceStep[];
  excerptAt: (step: ShownTraceStep) => CodeExcerpt | undefined;
  onShowStep: (number: number) => void;
}) {
  const [heights, setHeights] = useState<StepHeights>(new Map());
  const measured = useCallback((number: number, height: number) => setHeights((current) =>
    current.get(number) === height ? current : new Map(current).set(number, height)), []);

  const [measure, available] = useElementWidth<HTMLDivElement>();
  const lanes = traceLanes(steps);
  const columnsWidth = traceDiagramWidth(lanes.length) + MARGIN * 2;
  const layout: TraceLayout = useMemo(() => {
    const stacked = lanes.length > 1 && available !== null && columnsWidth > available;
    const room = (available ?? 0) - (MARGIN + LANE_PADDING) * 2;
    return { stacked, stepWidth: stacked ? Math.min(MAX_STACKED_STEP_WIDTH, Math.max(STEP_WIDTH, room)) : STEP_WIDTH };
  }, [lanes.length, available, columnsWidth]);

  const { nodes, edges } = useMemo(() => {
    const codeAt = (shown: ShownTraceStep) => {
      const excerpt = excerptAt(shown);
      return excerpt?.found ? excerpt.lines[excerpt.line - excerpt.startLine]?.trim() || null : null;
    };
    return { nodes: toTraceNodes(steps, codeAt, heights, measured, layout), edges: toTraceEdges(steps, layout.stacked) };
  }, [steps, excerptAt, heights, measured, layout]);
  const naturalHeight = traceDiagramHeight(steps, heights, layout.stacked);
  const naturalWidth = layout.stacked ? traceDiagramWidth(1, layout.stepWidth) : traceDiagramWidth(lanes.length);
  const height = Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, naturalHeight + MARGIN * 2));

  return (
    <div className="trace-diagram" ref={measure}>
      <DiagramViewer
        ariaLabel={layout.stacked ? "The trace as a diagram, one step under another" : "The trace as a diagram, a column per file"}
        edges={edges}
        footer={layout.stacked && (
          <p className="trace-diagram-hint">Its {lanes.length} files don&rsquo;t fit side by side, so each step names its file.</p>
        )}
        height={height}
        bounds={{ x: -LANE_PADDING, y: 0, width: naturalWidth, height: naturalHeight }}
        nodeTypes={nodeTypes}
        nodes={nodes}
        onNodeClick={(node) => node.type === "traceStep" && onShowStep(Number(node.id.slice("step:".length)))}
      />
    </div>
  );
}
