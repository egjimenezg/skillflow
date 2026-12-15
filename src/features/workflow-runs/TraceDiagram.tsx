import "@xyflow/react/dist/style.css";

import { ReactFlow } from "@xyflow/react";
import { useCallback, useMemo, useState } from "react";

import { useElementWidth } from "../../hooks/useElementWidth";

import { LANE_PADDING, toTraceEdges, toTraceNodes, traceDiagramHeight, traceDiagramWidth, traceLanes, type StepHeights } from "./traceFlowAdapter";
import type { ShownTraceStep } from "./traceSteps";
import { TraceLaneNode, TraceStepNode } from "./TraceStepNode";
import type { CodeExcerpt } from "./types";

const nodeTypes = { traceStep: TraceStepNode, traceLane: TraceLaneNode };
/** Space around the diagram, in pixels. */
const MARGIN = 12;
/** Past this height in pixels, the diagram scrolls until it's expanded. */
const COLLAPSED_HEIGHT = 640;

/**
 * A finding's trace as a diagram: a column per file and an arrow per step,
 * ending at the step where it goes wrong. It's drawn at full size, so every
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

  const { nodes, edges } = useMemo(() => {
    const codeAt = (shown: ShownTraceStep) => {
      const excerpt = excerptAt(shown);
      return excerpt?.found ? excerpt.lines[excerpt.line - excerpt.startLine]?.trim() || null : null;
    };
    return { nodes: toTraceNodes(steps, codeAt, heights, measured), edges: toTraceEdges(steps) };
  }, [steps, excerptAt, heights, measured]);
  const lanes = traceLanes(steps);
  const width = traceDiagramWidth(lanes.length) + MARGIN * 2;
  const height = traceDiagramHeight(steps, heights) + MARGIN * 2;
  const tall = height > COLLAPSED_HEIGHT;
  // macOS hides scrollbars until scrolling, so the note says what's out of view.
  const [measure, available] = useElementWidth<HTMLDivElement>();
  const wide = available !== null && width > available;

  return (
    <div className="trace-diagram">
      <div
        aria-label="The trace as a diagram, a column per file"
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
      {(wide || tall) && (
        <p className="trace-diagram-hint">
          {wide && <span>Scroll sideways to see all {lanes.length} files.</span>}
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
