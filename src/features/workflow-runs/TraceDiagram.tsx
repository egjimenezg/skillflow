import "@xyflow/react/dist/style.css";

import { ReactFlow } from "@xyflow/react";
import { useCallback, useMemo, useState } from "react";

import { useElementWidth } from "../../hooks/useElementWidth";

import {
  LANE_PADDING, STEP_WIDTH, toTraceEdges, toTraceNodes, traceDiagramHeight, traceDiagramWidth, traceLanes, type StepHeights, type TraceLayout,
} from "./traceFlowAdapter";
import type { ShownTraceStep } from "./traceSteps";
import { TraceLaneNode, TraceStepNode } from "./TraceStepNode";
import type { CodeExcerpt } from "./types";

const nodeTypes = { traceStep: TraceStepNode, traceLane: TraceLaneNode };
/** Space around the diagram, in pixels. */
const MARGIN = 12;
/** Past this height in pixels, the diagram scrolls until it's expanded. */
const COLLAPSED_HEIGHT = 640;
/** The widest a stacked step gets, in pixels; wider, a note gets hard to read. */
const MAX_STACKED_STEP_WIDTH = 560;

/**
 * A finding's trace as a diagram: a column per file and an arrow per step,
 * ending at the step where it goes wrong. When the files' columns don't fit
 * side by side, the steps are stacked in one column, each naming its file,
 * so the diagram reads top to bottom. It's drawn at full size, so every
 * note reads whole, and scrolls both ways when it's larger than its box; a
 * tall one can be expanded instead. Clicking a step shows its code in the
 * list below (`onShowStep`).
 */
export function TraceDiagram({ steps, excerptAt, onShowStep }: {
  steps: ShownTraceStep[];
  excerptAt: (step: ShownTraceStep) => CodeExcerpt | undefined;
  onShowStep: (number: number) => void;
}) {
  const [heights, setHeights] = useState<StepHeights>(new Map());
  const [expanded, setExpanded] = useState(false);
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
  const width = layout.stacked ? traceDiagramWidth(1, layout.stepWidth) + MARGIN * 2 : columnsWidth;
  const height = traceDiagramHeight(steps, heights, layout.stacked) + MARGIN * 2;
  const tall = height > COLLAPSED_HEIGHT;
  // macOS hides scrollbars until scrolling, so the note says what's out of view.
  const wide = available !== null && width > available;

  return (
    <div className="trace-diagram">
      <div
        aria-label={layout.stacked ? "The trace as a diagram, one step under another" : "The trace as a diagram, a column per file"}
        className="trace-diagram-scroll"
        ref={measure}
        role="img"
        style={{ maxHeight: expanded ? undefined : COLLAPSED_HEIGHT }}
        tabIndex={0}
      >
        <div className="trace-diagram-canvas" style={{ width, height }}>
          <ReactFlow
            edges={edges}
            edgesFocusable={false}
            elementsSelectable={false}
            forceColorMode="light"
            maxZoom={1}
            minZoom={1}
            nodeTypes={nodeTypes}
            nodes={nodes}
            nodesConnectable={false}
            nodesDraggable={false}
            nodesFocusable={false}
            onNodeClick={(_, node) => node.type === "traceStep" && onShowStep(Number(node.id.slice("step:".length)))}
            panOnDrag={false}
            panOnScroll={false}
            preventScrolling={false}
            viewport={{ x: MARGIN + LANE_PADDING, y: MARGIN, zoom: 1 }}
            zoomOnDoubleClick={false}
            zoomOnPinch={false}
            zoomOnScroll={false}
          />
        </div>
      </div>
      {(wide || tall || layout.stacked) && (
        <p className="trace-diagram-hint">
          {layout.stacked && <span>Its {lanes.length} files don&rsquo;t fit side by side, so each step names its file.</span>}
          {wide && <span>Scroll sideways to see all {layout.stacked ? "of it" : `${lanes.length} files`}.</span>}
          {tall && !expanded && <span>Scroll down for every step, or</span>}
          {tall && (
            <button className="link-button" onClick={() => setExpanded(!expanded)} type="button">
              {expanded ? "collapse the diagram" : "expand the diagram"}
            </button>
          )}
        </p>
      )}
    </div>
  );
}
