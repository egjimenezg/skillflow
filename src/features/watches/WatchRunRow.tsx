import { openUrl } from "@tauri-apps/plugin-opener";
import { useState } from "react";

import { ExternalLinkIcon } from "../../components/icons";
import { useNow } from "../../hooks/useNow";
import { formatDuration } from "../../lib/duration";
import { useWorkflowRuns } from "../workflow-runs/hooks/useWorkflowRuns";
import type { RunStep } from "../workflow-runs/types";
import { watchRunProgress, type WatchRunProgress } from "./model/watchRunProgress";
import type { WatchStartedRun } from "./types";

export type WorkspaceTarget = { accountId: number; repository: string; number: number };

/**
 * Opens a watched pull request's workspace, on its graph or on its findings
 * to triage. Rejects with the reason it can't, such as an account that needs
 * reconnecting, exactly as reported.
 */
export type OpenWorkspace = (target: WorkspaceTarget, tab: "workflow" | "findings") => Promise<void>;

/** How many slots every watch together has, and how many are taken now. */
export type SlotsInUse = { inUse: number; limit: number };

/**
 * One run a check started: its pull request, its state, and while the run is
 * on screen, each step with how long it ran. The title opens the pull
 * request's workspace; GitHub is a separate button.
 */
export function WatchRunRow({ started, repository, accountId, slots, onOpen }: {
  started: WatchStartedRun;
  repository: string;
  accountId: number;
  slots: SlotsInUse | null;
  /** Shows its own errors. */
  onOpen: (target: WorkspaceTarget, tab: "workflow" | "findings") => void;
}) {
  const runs = useWorkflowRuns();
  const progress = watchRunProgress(started, repository, runs);
  const [expandedByUser, setExpandedByUser] = useState<boolean | null>(null);
  const expanded = expandedByUser ?? progress.state === "running";
  const now = useNow(progress.state === "running" && expanded);
  const target = { accountId, repository, number: started.number };

  return (
    <li className={`watch-run ${progress.state}`}>
      <div className="watch-run-line">
        {progress.run ? (
          <button
            aria-expanded={expanded}
            aria-label={expanded ? "Hide the steps" : "Show the steps"}
            className="disclosure"
            onClick={() => setExpandedByUser(!expanded)}
            type="button"
          >
            {expanded ? "▾" : "▸"}
          </button>
        ) : <span className="disclosure" />}
        <button className="link-button watch-run-title" onClick={() => onOpen(target, "workflow")} title="Open this pull request's workflow in Skillflow" type="button">
          <strong>#{started.number}</strong> {started.title}
        </button>
        {started.attempt > 1 && <span className="retry-badge" title="Its previous run at this commit failed, so the watch tried once more.">Retry</span>}
        {started.reviewSince && (
          <span className="retry-badge" title={`Its review skills looked only at the changes since ${started.reviewSince.slice(0, 7)}.`}>New commits only</span>
        )}
        <RunStatus
          onAnswer={() => onOpen(target, "workflow")}
          onTriage={() => onOpen(target, "findings")}
          progress={progress}
          slots={slots}
        />
        <button className="select-all-button with-icon small" onClick={() => void openUrl(started.url)} title="Open on GitHub" type="button">
          <ExternalLinkIcon />GitHub
        </button>
      </div>
      {expanded && progress.run && (
        <ol className="watch-run-steps" aria-label={`Steps of #${started.number}`}>
          {progress.run.steps.map((step) => <StepLine key={step.nodeId} now={now} step={step} />)}
        </ol>
      )}
      {progress.state === "running" && !progress.current && progress.run?.statusMessage && (
        <small className="watch-run-note">{progress.run.statusMessage}</small>
      )}
      {progress.noDetails && progress.state === "running" && <small className="watch-run-note">{progress.noDetails}</small>}
      {progress.error && <p className="run-error watch-run-error">{progress.error}</p>}
      {progress.state === "failed" && started.attempt > 1 && (
        <small className="watch-run-note">It failed twice at this commit, so the watch won&rsquo;t try it again until it gets new commits or you pick it again.</small>
      )}
    </li>
  );
}

function RunStatus({ progress, slots, onTriage, onAnswer }: {
  progress: WatchRunProgress;
  slots: SlotsInUse | null;
  onTriage: () => void;
  onAnswer: () => void;
}) {
  switch (progress.state) {
    case "queued":
      return (
        <span className="run-state queued" title="Every watch shares a limit on runs at once. This run starts when one ends.">
          Waiting for a slot{slots && ` (${slots.inUse} of ${slots.limit} in use)`}
        </span>
      );
    case "running":
      return (
        <span className="run-state running">
          <span className="spinner dark" />
          {progress.current ? `Step ${progress.current.number} of ${progress.current.total}: ${progress.current.step.skillName}` : "Running"}
        </span>
      );
    case "needsInput":
      return (
        <span className="run-result">
          <span className="run-state needs-input" title="It gave up its slot to other runs until you answer.">
            {progress.asking ? `${progress.asking.skillName} asks you something` : "Waiting for your answer"}
          </span>
          <button className="link-button" onClick={onAnswer} type="button">Answer →</button>
        </span>
      );
    case "succeeded":
      return (
        <span className="run-result">
          <span className="run-state succeeded">
            ✓ {progress.findingCount === null ? "Finished" : `${progress.findingCount} finding${progress.findingCount === 1 ? "" : "s"}`}
          </span>
          {Boolean(progress.findingCount) && <button className="link-button" onClick={onTriage} type="button">Triage →</button>}
        </span>
      );
    case "failed":
      return <span className="run-state failed">✕ Failed</span>;
    case "cancelled":
      return <span className="run-state cancelled">Cancelled</span>;
  }
}

const stepMarks: Record<RunStep["status"], string> = {
  waiting: "○",
  running: "◐",
  needsInput: "?",
  succeeded: "✓",
  failed: "✕",
  cancelled: "–",
  skipped: "–",
};

function StepLine({ step, now }: { step: RunStep; now: number }) {
  const startedAt = step.startedAt ? Date.parse(step.startedAt) : null;
  const finishedAt = step.finishedAt ? Date.parse(step.finishedAt) : null;
  let detail: string;
  switch (step.status) {
    case "waiting":
      detail = "waiting";
      break;
    case "running":
      detail = startedAt === null ? "running" : `running ${formatDuration(now - startedAt)}`;
      break;
    case "needsInput":
      detail = "waiting for your answer";
      break;
    case "skipped":
      detail = "didn't run";
      break;
    default:
      detail = startedAt !== null && finishedAt !== null ? `${step.status} in ${formatDuration(finishedAt - startedAt)}` : step.status;
  }
  return (
    <li className={`watch-run-step ${step.status}`}>
      <span aria-hidden="true" className="step-mark">{step.status === "running" ? <span className="spinner dark" /> : stepMarks[step.status]}</span>
      <span className="step-name">{step.skillName}</span>
      <span className="step-detail">{detail}</span>
    </li>
  );
}
