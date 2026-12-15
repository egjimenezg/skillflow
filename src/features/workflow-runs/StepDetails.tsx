import { ResumeCommand } from "./ResumeCommand";
import type { RunStep, StepStatus } from "./types";
import { RichText } from "../../components/RichText";

const statusLabels: Record<StepStatus, string> = {
  waiting: "Waiting to run",
  running: "Running",
  needsInput: "Waiting for your answer",
  succeeded: "Succeeded",
  failed: "Failed",
  cancelled: "Cancelled",
  skipped: "Skipped",
};

export function formatCost(costUsd: number) {
  return `$${costUsd.toFixed(costUsd < 1 ? 3 : 2)}`;
}

/** What one step did in the latest run: outcome, cost, session and activity. */
export function StepDetails({ step }: { step: RunStep }) {
  return (
    <div className="step-details">
      <p className="section-kicker">LAST RUN</p>
      <p className={`step-outcome status-${step.status}`}>
        {statusLabels[step.status]}
        {step.costUsd !== null && <span> · {formatCost(step.costUsd)}</span>}
      </p>
      {step.summary && <p className="inspector-value step-summary"><RichText text={step.summary} /></p>}
      {step.sessionId && (
        <>
          <p className="inspector-label">Session</p>
          <ResumeCommand sessionId={step.sessionId} />
        </>
      )}
      {step.activity.length > 0 && (
        <>
          <p className="inspector-label">Activity</p>
          <ol className="step-activity">
            {step.activity.map((line, index) => <li key={index}>{line}</li>)}
          </ol>
        </>
      )}
    </div>
  );
}
