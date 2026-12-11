import { Handle, Position, type NodeProps } from "@xyflow/react";

import type { TraceLaneFlowNode, TraceStepFlowNode } from "./traceFlowAdapter";

/** One step of a finding's trace: its number, line, code and what happens there. */
export function TraceStepNode({ data }: NodeProps<TraceStepFlowNode>) {
  return (
    <div className={`trace-node ${data.failing ? "failing" : ""}`} title={data.note}>
      <Handle className="trace-handle" id="top-in" position={Position.Top} type="target" />
      <Handle className="trace-handle" id="left-in" position={Position.Left} type="target" />
      <Handle className="trace-handle" id="right-in" position={Position.Right} type="target" />
      <Handle className="trace-handle" id="bottom-out" position={Position.Bottom} type="source" />
      <Handle className="trace-handle" id="left-out" position={Position.Left} type="source" />
      <Handle className="trace-handle" id="right-out" position={Position.Right} type="source" />
      <div className="trace-node-heading">
        <span className="trace-node-number">{data.failing ? "✕" : data.number}</span>
        <span className="trace-node-line">line {data.line}</span>
        {data.failing && <span className="trace-node-flag">goes wrong here</span>}
      </div>
      {data.code && <code className="trace-node-code" title={data.code}>{data.code}</code>}
      <p className="trace-node-note">{data.note}</p>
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
