import { Handle, Position, type NodeProps } from "@xyflow/react";
import { useEffect, useRef } from "react";

import { RichText } from "../../components/RichText";
import type { TraceLaneFlowNode, TraceStepFlowNode } from "./traceFlowAdapter";

/**
 * One step of a finding's trace: its number, line (and file, when stacked)
 * and what happens there, all of it, as tall as it needs. The code itself is
 * in the list under the diagram, so a box only says what the line does. It reports its height, which places
 * the rows below it.
 */
export function TraceStepNode({ data }: NodeProps<TraceStepFlowNode>) {
  const box = useRef<HTMLDivElement>(null);
  const { number, onMeasure } = data;
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    // offsetHeight ignores the viewport's zoom, which is what the layout counts in.
    const report = () => onMeasure(number, element.offsetHeight);
    report();
    const observer = new ResizeObserver(report);
    observer.observe(element);
    return () => observer.disconnect();
  }, [number, onMeasure]);

  return (
    <div className={`trace-node ${data.failing ? "failing" : ""}`} ref={box} style={{ width: data.width }}>
      <Handle className="trace-handle" id="top-in" position={Position.Top} type="target" />
      <Handle className="trace-handle" id="left-in" position={Position.Left} type="target" />
      <Handle className="trace-handle" id="right-in" position={Position.Right} type="target" />
      <Handle className="trace-handle" id="bottom-out" position={Position.Bottom} type="source" />
      <Handle className="trace-handle" id="left-out" position={Position.Left} type="source" />
      <Handle className="trace-handle" id="right-out" position={Position.Right} type="source" />
      <div className="trace-node-heading">
        <span className="trace-node-number">{data.failing ? "✕" : data.number}</span>
        {data.file && <span className="trace-node-file" title={data.file}>{data.file.slice(data.file.lastIndexOf("/") + 1)}</span>}
        <span className="trace-node-line">line {data.line}</span>
        {data.failing && <span className="trace-node-flag">goes wrong here</span>}
      </div>
      <p className="trace-node-note"><RichText text={data.note} /></p>
    </div>
  );
}

/** A file's column, behind its steps. */
export function TraceLaneNode({ data }: NodeProps<TraceLaneFlowNode>) {
  const slash = data.file.lastIndexOf("/");
  return (
    <div className="trace-lane" style={{ width: data.width, height: data.height }} title={data.file}>
      <strong>{data.file.slice(slash + 1)}</strong>
      {slash > 0 && <small>{data.file.slice(0, slash)}</small>}
    </div>
  );
}
