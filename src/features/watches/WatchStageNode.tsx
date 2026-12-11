import { Handle, Position, type NodeProps } from "@xyflow/react";

import type { WatchStageFlowNode } from "./watchFlowAdapter";

/** How many pull request numbers a step lists before it says "+N". */
const LISTED_NUMBERS = 4;

/** One step of a watch's flow, with the pull requests the latest check left on it. */
export function WatchStageNode({ data }: NodeProps<WatchStageFlowNode>) {
  const listed = data.pullRequests.slice(0, LISTED_NUMBERS);
  const more = data.pullRequests.length - listed.length;
  return (
    <div className={`watch-stage ${data.tone} ${data.pullRequests.length ? "occupied" : ""}`}>
      <Handle className="watch-stage-handle" id="left-in" position={Position.Left} type="target" />
      <Handle className="watch-stage-handle" id="right-out" position={Position.Right} type="source" />
      <Handle className="watch-stage-handle" id="right-in" position={Position.Right} type="target" />
      <Handle className="watch-stage-handle" id="bottom-out" position={Position.Bottom} type="source" />
      <Handle className="watch-stage-handle" id="bottom-in" position={Position.Bottom} type="target" />
      <div className="watch-stage-title">
        <strong>{data.title}</strong>
        <span className="watch-stage-count">{data.pullRequests.length}</span>
      </div>
      <small>{data.detail}</small>
      {listed.length > 0 && (
        <p className="watch-stage-pulls">
          {listed.map((number) => `#${number}`).join(" ")}{more > 0 && ` +${more}`}
        </p>
      )}
    </div>
  );
}
