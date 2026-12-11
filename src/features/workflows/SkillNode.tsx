import { Handle, Position, type NodeProps } from "@xyflow/react";

import type { StepStatus } from "../workflow-runs/types";
import type { SkillFlowNode } from "./flowAdapter";
import { skillKindLabels } from "./model/skillKind";

const statusLabels: Record<StepStatus, string> = {
  waiting: "Waiting",
  running: "Running",
  needsInput: "Asks you",
  succeeded: "Done",
  failed: "Failed",
  cancelled: "Cancelled",
  skipped: "Skipped",
};

export function SkillNode({ data, selected }: NodeProps<SkillFlowNode>) {
  const classes = ["skill-node", data.kind, selected ? "selected" : "", data.status ? `status-${data.status}` : ""];
  return (
    <div className={classes.filter(Boolean).join(" ")}>
      <Handle className="skill-handle" position={Position.Left} type="target" />
      <span className="skill-node-step" title={`Stage ${data.stageNumber}`}>{data.stageNumber}</span>
      <div className="skill-node-body">
        <strong title={data.skillName}>{data.skillName}</strong>
        <small>
          <span className={`kind-dot ${data.kind}`} />{skillKindLabels[data.kind]}
          {data.status && <span className="node-status"> · {statusLabels[data.status]}</span>}
          {data.missing && <span className="missing-skill"> · missing</span>}
        </small>
        {data.input && <small className="skill-node-input" title={data.input}>“{data.input}”</small>}
      </div>
      <Handle className="skill-handle" position={Position.Right} type="source" />
    </div>
  );
}
