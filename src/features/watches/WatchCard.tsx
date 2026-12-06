import { openUrl } from "@tauri-apps/plugin-opener";
import { useState } from "react";

import { relativeDate } from "../../lib/date";
import { commandErrorMessage } from "../../lib/tauri/github";
import { checkWatchNow, deleteWatch, setPickAgain, setWatchEnabled } from "../../lib/tauri/watches";
import { formatCost } from "../workflow-runs/StepDetails";
import type { Watch, WatchCheck, WatchRunState } from "./types";
import { checkOutcome, scheduleSummary, triggerLabels } from "./watchSummaries";

const runStateLabels: Record<WatchRunState, string> = {
  queued: "Waiting for a slot",
  running: "Running",
  succeeded: "Finished",
  failed: "Failed",
  cancelled: "Cancelled",
};

/** A local date and time, such as "Mon, Dec 7, 09:00". */
function when(value: string) {
  return new Date(value).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** One review watch: its settings, its next check, and what its recent checks did. */
export function WatchCard({ watch, accountConnected, onEdit }: {
  watch: Watch;
  /** Whether the watch's account is connected now; checks fail until it is. */
  accountConnected: boolean;
  onEdit: () => void;
}) {
  const [error, setError] = useState("");
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [latest, ...earlier] = watch.checks;

  async function act(action: () => Promise<void>, fallback: string) {
    setError("");
    try {
      await action();
    } catch (reason) {
      setError(commandErrorMessage(reason, fallback));
    }
  }

  return (
    <article className={`panel watch-card ${watch.enabled ? "" : "off"}`} aria-label={`Review watch on ${watch.repository}`}>
      <header className="watch-header">
        <div>
          <h3>{watch.repository}</h3>
          <p>
            @{watch.accountLogin} · {watch.templateName ?? "deleted template"} · {scheduleSummary(watch.schedule)} · up to {watch.batchSize} pull request{watch.batchSize === 1 ? "" : "s"} per check
            {watch.worstCaseCostUsd !== null && <> (at most {formatCost(watch.worstCaseCostUsd)})</>}
          </p>
        </div>
        <div className="watch-actions">
          <label className="watch-switch" title={watch.enabled ? "Checks on schedule" : "Off: no scheduled checks"}>
            <input checked={watch.enabled} onChange={(event) => act(() => setWatchEnabled(watch.id, event.target.checked), "The watch couldn't be switched.")} type="checkbox" />
            <span>{watch.enabled ? "On" : "Off"}</span>
          </label>
          <button className="select-all-button" disabled={watch.checking} onClick={() => act(() => checkWatchNow(watch.id), "The check couldn't start.")} type="button">
            {watch.checking ? <><span className="spinner dark" />Checking…</> : "Check now"}
          </button>
          <button className="select-all-button" onClick={onEdit} type="button">Edit</button>
          <button
            className="link-button"
            onClick={() => confirmingDelete ? act(() => deleteWatch(watch.id), "The watch couldn't be deleted.") : setConfirmingDelete(true)}
            onBlur={() => setConfirmingDelete(false)}
            type="button"
          >
            {confirmingDelete ? "Delete this watch?" : "Delete"}
          </button>
        </div>
      </header>

      {!accountConnected && <p className="watch-warning">@{watch.accountLogin} needs reconnecting. Until then, every check fails.</p>}
      {!watch.templateName && <p className="watch-warning">Its workflow template was deleted. Edit the watch to choose another one.</p>}
      {error && <div className="error-message" role="alert">{error}</div>}

      <dl className="watch-times">
        <div><dt>Next check</dt><dd>{watch.nextCheck ? `${when(watch.nextCheck)} (${relativeDate(watch.nextCheck)})` : watch.enabled ? "None scheduled" : "Off"}</dd></div>
        <div><dt>Last check</dt><dd>{latest ? `${when(latest.startedAt)} · ${triggerLabels[latest.trigger]}` : "Never"}</dd></div>
      </dl>

      {watch.pickAgain.length > 0 && (
        <p className="application-note">
          Picked again at the next check: {watch.pickAgain.map((number) => `#${number}`).join(", ")}.
        </p>
      )}

      {latest && <CheckDetails check={latest} watch={watch} onError={setError} />}
      {earlier.length > 0 && (
        <details className="earlier-checks">
          <summary>{earlier.length} earlier check{earlier.length === 1 ? "" : "s"}</summary>
          {earlier.map((check) => <CheckDetails check={check} key={check.id} watch={watch} onError={setError} />)}
        </details>
      )}
    </article>
  );
}

/** What one check found, started and left, with any error exactly as reported. */
function CheckDetails({ check, watch, onError }: { check: WatchCheck; watch: Watch; onError: (message: string) => void }) {
  async function pickAgain(number: number, pick: boolean) {
    try {
      await setPickAgain(watch.id, number, pick);
    } catch (reason) {
      onError(commandErrorMessage(reason, "That pull request couldn't be picked again."));
    }
  }

  return (
    <section className="check-details" aria-label={`Check of ${when(check.startedAt)}`}>
      <p className="check-summary">
        <strong>{when(check.startedAt)}</strong> · {triggerLabels[check.trigger]} · {check.error ? "Failed" : checkOutcome(check)}
        {!check.finishedAt && <span className="spinner dark" />}
      </p>
      {check.error && <p className="run-error" role="alert">{check.error}</p>}
      {check.started.length > 0 && (
        <ul className="check-list">
          {check.started.map((run) => (
            <li key={run.runId}>
              <span className={`run-state ${run.state}`}>{runStateLabels[run.state]}</span>
              <button className="link-button" onClick={() => void openUrl(run.url)} type="button">#{run.number}</button>
              <span className="check-title">{run.title}</span>
              {run.error && <small className="check-error">{run.error}</small>}
            </li>
          ))}
        </ul>
      )}
      {check.alreadyRan.length > 0 && (
        <ul className="check-list skipped">
          {check.alreadyRan.map((pull) => {
            const picked = watch.pickAgain.includes(pull.number);
            return (
              <li key={pull.number}>
                <span className="run-state skipped">Already ran</span>
                <button className="link-button" onClick={() => void openUrl(pull.url)} type="button">#{pull.number}</button>
                <span className="check-title">{pull.title}</span>
                <small>{pull.startedBy === "watch" ? "by a watch" : "by you"} {relativeDate(pull.finishedAt)}</small>
                <button className="link-button" onClick={() => void pickAgain(pull.number, !picked)} type="button">
                  {picked ? "Don't pick again" : "Pick again next check"}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {check.notStarted.length > 0 && (
        <ul className="check-list skipped">
          {check.notStarted.map((pull) => (
            <li key={pull.number}>
              <span className="run-state skipped">Not started</span>
              <button className="link-button" onClick={() => void openUrl(pull.url)} type="button">#{pull.number}</button>
              <span className="check-title">{pull.title}</span>
              <small>{pull.reason}</small>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
