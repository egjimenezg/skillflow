import { openUrl } from "@tauri-apps/plugin-opener";
import { useState } from "react";

import { commandErrorMessage } from "../../lib/tauri/github";
import type { PullRequest } from "../../lib/tauri/types";
import { pushCheckout } from "../../lib/tauri/workflowRuns";
import { DiffView } from "./DiffView";
import { ResumeCommand } from "./ResumeCommand";
import { checkoutSha } from "./runsReducer";
import { formatCost } from "./StepDetails";
import type { Finding, FindingApplication, PushedCommit, WorkflowRun } from "./types";
import { RichText } from "../../components/RichText";

const statusLabels: Record<FindingApplication["status"], string> = {
  running: "Applying",
  succeeded: "Applied",
  failed: "Failed",
  cancelled: "Cancelled",
};

/** A commit message naming the findings Claude Code addressed. */
export function defaultCommitMessage(application: FindingApplication, findings: Finding[]) {
  const addressed = findings.filter((finding) => application.results[finding.id]?.addressed);
  const lines = addressed.map((finding) => `- ${finding.title} (${finding.file}${finding.line ? `:${finding.line}` : ""})`);
  return ["Address review findings", ...(lines.length ? ["", ...lines] : [])].join("\n");
}

/** Commits the checkout's changes and pushes them, once the user has read them. */
function PushChanges({ application, findings, pullRequest, run, blocker, onPushed }: {
  application: FindingApplication;
  findings: Finding[];
  pullRequest: PullRequest;
  run: WorkflowRun;
  blocker: string | null;
  onPushed: (commit: PushedCommit) => void;
}) {
  const [message, setMessage] = useState(() => defaultCommitMessage(application, findings));
  const [pushing, setPushing] = useState(false);
  const [error, setError] = useState("");
  const headRepository = pullRequest.head.repo?.full_name ?? null;
  const unavailable = blocker
    ?? (headRepository ? null : "The repository this pull request's branch came from no longer exists.");

  async function push() {
    const expectedSha = checkoutSha(run);
    if (!headRepository || !expectedSha) return;
    setPushing(true);
    setError("");
    try {
      onPushed(await pushCheckout({
        pushId: crypto.randomUUID(),
        repository: pullRequest.repository_full_name,
        pullNumber: pullRequest.number,
        headRepository,
        headRef: pullRequest.head.ref,
        expectedSha,
        message,
      }));
    } catch (reason) {
      setError(commandErrorMessage(reason, "The changes couldn't be pushed."));
    } finally {
      setPushing(false);
    }
  }

  return (
    <div className="push-changes">
      <label className="inspector-label" htmlFor="commit-message">Commit message</label>
      <textarea id="commit-message" className="review-summary" onChange={(event) => setMessage(event.target.value)} rows={4} value={message} />
      {error && <div className="error-message" role="alert">{error}</div>}
      <div className="push-actions">
        <p className="application-note">
          Commits with your git name and email, then pushes to <code className="skill-path">{headRepository ?? "?"}:{pullRequest.head.ref}</code> with
          your GitHub CLI login. It's never forced: if the branch has new commits, nothing is pushed.
        </p>
        <button className="load-button" disabled={Boolean(unavailable) || pushing || !message.trim()} onClick={push} title={unavailable ?? undefined} type="button">
          {pushing ? <><span className="spinner" />Pushing…</> : `Commit and push to ${pullRequest.head.ref}`}
        </button>
      </div>
    </div>
  );
}

/**
 * What the latest "Apply with Claude Code" did: its progress, whether each
 * finding was addressed, the checkout's diff, and pushing it once reviewed.
 */
export function ApplicationDetails({ application, findings, lastPush, pullRequest, run, pushBlocker, onCancel, onPushed }: {
  application: FindingApplication;
  findings: Finding[];
  lastPush: PushedCommit | null;
  pullRequest: PullRequest;
  run: WorkflowRun;
  /** Why pushing isn't possible right now, such as a run in progress. */
  pushBlocker: string | null;
  onCancel: () => void;
  onPushed: (commit: PushedCommit) => void;
}) {
  const running = application.status === "running";
  const applied = findings.filter((finding) => application.findingIds.includes(finding.id));

  return (
    <section className="panel application-panel" aria-labelledby="application-title">
      <div className="application-header">
        <div>
          <p className="section-kicker">NEXT UPDATE</p>
          <h3 id="application-title" className={`step-outcome status-${application.status}`}>
            {running && <span className="spinner dark" />}
            {statusLabels[application.status]} {application.findingIds.length} finding{application.findingIds.length === 1 ? "" : "s"}
            {application.costUsd !== null && <span> · {formatCost(application.costUsd)}</span>}
          </h3>
          {running && application.statusMessage && <p className="inspector-value">{application.statusMessage}</p>}
          {application.summary && <p className="inspector-value step-summary"><RichText text={application.summary} /></p>}
        </div>
        {running && <button className="select-all-button" onClick={onCancel} type="button">Cancel</button>}
      </div>

      {Object.keys(application.results).length > 0 && (
        <ul className="application-results">
          {applied.map((finding) => {
            const result = application.results[finding.id];
            if (!result) return null;
            return (
              <li key={finding.id}>
                <span className={`decision-chip ${result.addressed ? "addressed" : "not-addressed"}`}>
                  {result.addressed ? "Addressed" : "Not addressed"}
                </span>
                <span>
                  <strong>{finding.title}</strong>
                  <small>{finding.file}:{finding.line} · {result.note}</small>
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {application.sessionId && (
        <>
          <p className="inspector-label">Session</p>
          <ResumeCommand sessionId={application.sessionId} />
        </>
      )}

      {running && application.activity.length > 0 && (
        <>
          <p className="inspector-label">Activity</p>
          <ol className="step-activity">
            {application.activity.map((line, index) => <li key={index}>{line}</li>)}
          </ol>
        </>
      )}

      {application.changes !== null && (
        <>
          <p className="inspector-label">{application.pushed ? "Pushed changes" : "Changes in the local checkout"}</p>
          {application.pushed ? (
            <p className="application-result addressed">
              <strong>Pushed to {pullRequest.head.ref}</strong> as {application.pushed.commitSha.slice(0, 7)}.{" "}
              <button className="link-button" onClick={() => application.pushed && void openUrl(application.pushed.url)} type="button">View the commit</button>
            </p>
          ) : (
            <p className="application-note">
              Only on this computer{run.worktreePath && <> at <code className="skill-path">{run.worktreePath}</code></>}.
              Review them, then commit and push. Running the workflow again replaces this checkout and discards them.
            </p>
          )}
          {application.changes
            ? <DiffView diff={application.changes} />
            : <p className="no-suggestion">The checkout has no changes.</p>}
          {!application.pushed && !running && application.changes && (
            <PushChanges
              application={application}
              blocker={pushBlocker}
              findings={findings}
              key={application.id}
              onPushed={onPushed}
              pullRequest={pullRequest}
              run={run}
            />
          )}
        </>
      )}
      {lastPush && !application.pushed && (
        <p className="application-note">Last push from this checkout: {lastPush.commitSha.slice(0, 7)}.</p>
      )}
    </section>
  );
}
