import { useState } from "react";

import type { RunStep, StepStatus } from "./types";

const statusLabels: Record<StepStatus, string> = {
  waiting: "Waiting to run",
  running: "Running",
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
  const [copied, setCopied] = useState(false);
  const resumeCommand = step.sessionId ? `claude --resume ${step.sessionId}` : null;

  async function copyResumeCommand() {
    if (!resumeCommand) return;
    await navigator.clipboard.writeText(resumeCommand);
    setCopied(true);
  }

  return (
    <div className="step-details">
      <p className="section-kicker">LAST RUN</p>
      <p className={`step-outcome status-${step.status}`}>
        {statusLabels[step.status]}
        {step.costUsd !== null && <span> · {formatCost(step.costUsd)}</span>}
      </p>
      {step.summary && <p className="inspector-value step-summary">{step.summary}</p>}
      {resumeCommand && (
        <>
          <p className="inspector-label">Session</p>
          <div className="resume-command">
            <code title="Run in the checkout folder to continue this session in Claude Code">{resumeCommand}</code>
            <button onClick={copyResumeCommand} type="button">{copied ? "Copied" : "Copy"}</button>
          </div>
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
