import "@xyflow/react/dist/style.css";

import {
  Panel, ReactFlow, ReactFlowProvider, useReactFlow, useViewportStore, type Edge, type Node, type NodeTypes,
} from "@xyflow/react";
import { useCallback, useEffect, useState, type ReactNode } from "react";

/** How far one press of an arrow button moves the diagram, in pixels. */
const PAN_STEP = 90;
/** Room kept around the diagram when it's fitted to its box, in pixels. */
const FIT_PADDING = 24;

/** The area a diagram's boxes take up, in its own pixels. */
export type DiagramBounds = { x: number; y: number; width: number; height: number };

/**
 * A read-only React Flow diagram in a box of its own that can be explored,
 * like GitHub's viewer for a large Mermaid diagram. It's fitted to the box
 * whenever the diagram or the box changes size, never larger than full size.
 * Dragging pans, pinching (or ctrl-scrolling) zooms, and buttons zoom, pan,
 * fit it again and show it over the whole window (Escape closes that). Plain
 * scrolling still scrolls the page.
 *
 * @param height - The box's height in pixels, when not over the whole window.
 * @param bounds - Where the diagram's boxes are, from its own layout. It is
 * fitted from these rather than from what React Flow has measured, which can
 * lag a render behind a layout that just changed.
 */
export function DiagramViewer({ nodes, edges, nodeTypes, height, bounds, ariaLabel, onNodeClick, footer }: {
  nodes: Node[];
  edges: Edge[];
  nodeTypes: NodeTypes;
  height: number;
  bounds: DiagramBounds;
  ariaLabel: string;
  onNodeClick?: (node: Node) => void;
  /** Shown under the diagram, such as a note on how it's laid out. */
  footer?: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (!expanded) return;
    const closeOnEscape = (event: KeyboardEvent) => event.key === "Escape" && setExpanded(false);
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [expanded]);

  return (
    <div className="diagram-viewer-wrap">
      {expanded && <div className="diagram-viewer-backdrop" onClick={() => setExpanded(false)} role="presentation" />}
      <div aria-label={ariaLabel} className={`diagram-viewer ${expanded ? "expanded" : ""}`} role="figure" style={expanded ? undefined : { height }}>
        <ReactFlowProvider>
          <ReactFlow
            edges={edges}
            edgesFocusable={false}
            elementsSelectable={false}
            forceColorMode="light"
            maxZoom={2}
            minZoom={0.2}
            nodeTypes={nodeTypes}
            nodes={nodes}
            nodesConnectable={false}
            nodesDraggable={false}
            nodesFocusable={false}
            onNodeClick={onNodeClick && ((_, node) => onNodeClick(node))}
            panOnDrag
            panOnScroll={false}
            preventScrolling={false}
            zoomOnDoubleClick
            zoomOnPinch
            zoomOnScroll={false}
          >
            <ViewerControls bounds={bounds} expanded={expanded} onToggleExpanded={() => setExpanded(!expanded)} />
          </ReactFlow>
        </ReactFlowProvider>
      </div>
      {footer}
    </div>
  );
}

function ViewerControls({ bounds, expanded, onToggleExpanded }: { bounds: DiagramBounds; expanded: boolean; onToggleExpanded: () => void }) {
  const flow = useReactFlow();
  const boxWidth = useViewportStore((state) => state.width);
  const boxHeight = useViewportStore((state) => state.height);
  const { x, y, width, height } = bounds;

  const fit = useCallback((duration = 0) => {
    if (!boxWidth || !boxHeight || !width || !height) return;
    const zoom = Math.min(1, (boxWidth - FIT_PADDING * 2) / width, (boxHeight - FIT_PADDING * 2) / height);
    void flow.setViewport({
      x: (boxWidth - width * zoom) / 2 - x * zoom,
      y: (boxHeight - height * zoom) / 2 - y * zoom,
      zoom,
    }, { duration });
  }, [flow, boxWidth, boxHeight, x, y, width, height]);

  // Instant, so an opening diagram doesn't slide into place.
  useEffect(() => fit(), [fit]);

  const pan = (dx: number, dy: number) => {
    const viewport = flow.getViewport();
    void flow.setViewport({ ...viewport, x: viewport.x + dx, y: viewport.y + dy }, { duration: 150 });
  };
  const button = (label: string, text: string, onClick: () => void, className: string) => (
    <button aria-label={label} className={`diagram-control ${className}`} onClick={onClick} title={label} type="button">{text}</button>
  );

  return (
    <Panel className="diagram-controls" position="top-right">
      {button(expanded ? "Close the full-window view" : "Show over the whole window", expanded ? "✕" : "⤢", onToggleExpanded, "expand")}
      <div className="diagram-pad">
        {button("Move up", "↑", () => pan(0, PAN_STEP), "up")}
        {button("Move left", "←", () => pan(PAN_STEP, 0), "left")}
        {button("Fit the diagram to the box", "⟲", () => fit(200), "fit")}
        {button("Move right", "→", () => pan(-PAN_STEP, 0), "right")}
        {button("Move down", "↓", () => pan(0, -PAN_STEP), "down")}
        {button("Zoom in", "+", () => void flow.zoomIn({ duration: 150 }), "zoom-in")}
        {button("Zoom out", "−", () => void flow.zoomOut({ duration: 150 }), "zoom-out")}
      </div>
    </Panel>
  );
}
