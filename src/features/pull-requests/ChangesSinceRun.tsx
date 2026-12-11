import { openUrl } from "@tauri-apps/plugin-opener";
import { useState } from "react";

import { ExternalLinkIcon } from "../../components/icons";
import { relativeDate } from "../../lib/date";
import type { ChangesSinceRun as Changes, CompletedRun, PullRequest } from "../../lib/tauri/types";
import { DiffView } from "../workflow-runs/DiffView";
import type { ChangesState } from "./hooks/useChangesSinceRun";
import { changesSummary, changesUrl } from "./sinceRun";

/** How many commits and files the panel lists before "and N more". */
const LISTED = 6;

/** One line for a dashboard row: what was pushed since the run, once read. */
export function ChangesSinceRunLine({ state }: { state: ChangesState | null }) {
  if (!state) return null;
  switch (state.status) {
    case "loading":
      return <span className="changes-line">checking what changed…</span>;
    case "failed":
      return <span className="changes-line failed" title={state.error}>couldn&rsquo;t read what changed</span>;
    case "loaded":
      return <span className="changes-line">{changesSummary(state.changes)}</span>;
  }
}

/**
 * What was pushed to the pull request since its workflow last finished: the
 * commits, the files with their added and removed lines, and the diff on
 * demand. Shown in the pull request's workspace, above its workflow.
 */
export function ChangesSinceRunPanel({ pullRequest, run, state }: {
  pullRequest: PullRequest;
  run: CompletedRun;
  state: ChangesState | null;
}) {
  const [showingDiff, setShowingDiff] = useState(false);
  if (!state) return null;
  // The list may be older than GitHub: a run since may already have caught up.
  if (state.status === "loaded" && state.changes.headSha === state.changes.ranAt) return null;

  return (
    <section aria-labelledby="changes-since-run-title" className="changes-since-run">
      <header>
        <div>
          <p className="section-kicker">NEW SINCE YOUR LAST RUN</p>
          <h3 id="changes-since-run-title">
            {state.status === "loaded" ? changesSummary(state.changes) : "New commits were pushed"}
          </h3>
          <p className="application-note">
            The workflow last finished {relativeDate(run.finishedAt)}{run.startedBy === "watch" ? ", in a review watch," : ""} at{" "}
            <code>{run.headSha.slice(0, 7)}</code>. Run it again to review the new commits.
          </p>
        </div>
        {state.status === "loaded" && (
          <button className="select-all-button with-icon" onClick={() => void openUrl(changesUrl(pullRequest, state.changes))} type="button">
            <ExternalLinkIcon />On GitHub
          </button>
        )}
      </header>
      {state.status === "loading" && <p className="picker-note"><span className="spinner dark" />Fetching the pull request to see what changed…</p>}
      {state.status === "failed" && <p className="run-error">{state.error}</p>}
      {state.status === "loaded" && <ChangesDetails changes={state.changes} onToggleDiff={() => setShowingDiff(!showingDiff)} showingDiff={showingDiff} />}
    </section>
  );
}

function ChangesDetails({ changes, showingDiff, onToggleDiff }: { changes: Changes; showingDiff: boolean; onToggleDiff: () => void }) {
  const largest = Math.max(1, ...changes.files.map((file) => (file.additions ?? 0) + (file.deletions ?? 0)));
  const moreCommits = changes.commitCount - Math.min(LISTED, changes.commits.length);
  const moreFiles = changes.files.length - Math.min(LISTED, changes.files.length);
  return (
    <>
      {changes.rewritten && (
        <p className="watch-warning">
          The branch was force-pushed: the commit the run finished at is no longer in its history. The files and diff compare the two commits.
        </p>
      )}
      <div className="changes-columns">
        <div>
          <p className="inspector-label">Commits</p>
          <ol className="changes-commits">
            {changes.commits.slice(0, LISTED).map((commit) => (
              <li key={commit.sha} title={commit.sha}>
                <code>{commit.sha.slice(0, 7)}</code>
                <span className="changes-subject">{commit.subject}</span>
                <small>{commit.author} · {relativeDate(commit.authoredAt)}</small>
              </li>
            ))}
          </ol>
          {moreCommits > 0 && <p className="application-note">and {moreCommits} more</p>}
        </div>
        <div>
          <p className="inspector-label">Files</p>
          <ul className="changes-files">
            {changes.files.slice(0, LISTED).map((file) => {
              const additions = file.additions ?? 0;
              const deletions = file.deletions ?? 0;
              return (
                <li key={file.path} title={file.path}>
                  <span className="changes-path">{file.path}</span>
                  {file.additions === null ? <small>binary</small> : (
                    <>
                      <small className="added">+{additions}</small>
                      <small className="removed">−{deletions}</small>
                      <span aria-hidden="true" className="changes-bar">
                        <span className="added" style={{ width: `${(additions / largest) * 100}%` }} />
                        <span className="removed" style={{ width: `${(deletions / largest) * 100}%` }} />
                      </span>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
          {moreFiles > 0 && <p className="application-note">and {moreFiles} more</p>}
        </div>
      </div>
      {changes.diff && (
        <>
          <button className="link-button" onClick={onToggleDiff} type="button">{showingDiff ? "Hide the diff" : "Show the diff"}</button>
          {showingDiff && <DiffView diff={changes.diff} />}
        </>
      )}
    </>
  );
}
