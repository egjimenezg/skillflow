import { Handle, Position, type NodeProps } from "@xyflow/react";
import { useEffect, useRef } from "react";

import { RichText } from "../../components/RichText";
import type { BugBoxFlowNode } from "./bugDiagramLayout";
import type { BugDiagramNodeKind } from "./types";

const kindLabels: Record<BugDiagramNodeKind, string> = {
  input: "Starts with",
  step: "Does",
  decision: "Checks",
  state: "Value",
  failure: "Goes wrong",
  outcome: "Ends with",
};

/**
 * One box of a bug's diagram, styled by its kind (a condition, a value, the
 * failure…) and named by it, with its label, any detail and where in the
 * code it happens. It reports its height, which places the layers below it.
 */
export function BugBoxNode({ data }: NodeProps<BugBoxFlowNode>) {
  const box = useRef<HTMLDivElement>(null);
  const { id, onMeasure } = data;
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    // offsetHeight ignores the viewport's zoom, which is what the layout counts in.
    const report = () => onMeasure(id, element.offsetHeight);
    report();
    const observer = new ResizeObserver(report);
    observer.observe(element);
    return () => observer.disconnect();
  }, [id, onMeasure]);

  return (
    <div className={`bug-box kind-${data.kind}`} ref={box}>
      <Handle className="trace-handle" id="top-in" position={Position.Top} type="target" />
      <Handle className="trace-handle" id="bottom-out" position={Position.Bottom} type="source" />
      <Handle className="trace-handle" id="left-in" position={Position.Left} type="target" />
      <Handle className="trace-handle" id="left-out" position={Position.Left} type="source" />
      <span className="bug-box-kind">{kindLabels[data.kind]}</span>
      <p className="bug-box-label"><RichText text={data.label} /></p>
      {data.detail && <p className="bug-box-detail"><RichText text={data.detail} /></p>}
      {data.location && <code className="bug-box-location" title={data.location}>{data.location.slice(data.location.lastIndexOf("/") + 1)}</code>}
    </div>
  );
}
