import { openUrl } from "@tauri-apps/plugin-opener";
import { useState, type Ref } from "react";

import { relativeDate } from "../../lib/date";
import { commandErrorMessage } from "../../lib/tauri/github";
import { checkWatchNow, deleteWatch, setPickAgain, setWatchEnabled } from "../../lib/tauri/watches";
import { formatCost } from "../workflow-runs/StepDetails";
import { scheduleSummary } from "./model/schedules";
import { checkOutcome, sinceLastRun, triggerLabels } from "./model/watchSummaries";
import type { AlreadyRan, PickAgain, Watch, WatchCheck } from "./types";
import { WatchFlow } from "./WatchFlow";
import { WatchRunRow, type OpenWorkspace, type SlotsInUse, type WorkspaceTarget } from "./WatchRunRow";

/** A local date and time, such as "Mon, Dec 7, 09:00". */
function when(value: string) {
  return new Date(value).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** What "Check now" does, with this watch's own template and batch size. */
function checkNowHelp(watch: Watch) {
  const template = watch.templateName ? `“${watch.templateName}”` : "its workflow";
  const batch = `up to ${watch.batchSize} of them`;
  return `Check now looks for pull requests waiting on your review right away and starts ${template} on ${batch}, oldest request first. It doesn't change the next scheduled check.`;
}

/** One review watch: its settings, its next check, and what its recent checks did, live. */
export function WatchCard({ watch, accountConnected, slots, onEdit, onOpen, ref }: {
  watch: Watch;
  /** Whether the watch's account is connected now; checks fail until it is. */
  accountConnected: boolean;
  slots: SlotsInUse;
  onEdit: () => void;
  onOpen: OpenWorkspace;
  ref?: Ref<HTMLElement>;
}) {
  const [error, setError] = useState("");
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [showingFlow, setShowingFlow] = useState(false);
  const [latest, ...earlier] = watch.checks;

  async function act(action: () => Promise<void>, fallback: string) {
    setError("");
    try {
      await action();
    } catch (reason) {
      setError(commandErrorMessage(reason, fallback));
    }
  }

  const open = (target: WorkspaceTarget, tab: "workflow" | "findings") =>
    void act(() => onOpen(target, tab), "The pull request couldn't be opened.");
  const nextCheck = watch.nextCheck ? `${when(watch.nextCheck)} (${relativeDate(watch.nextCheck)})` : null;

  return (
    <article className={`panel watch-card ${watch.enabled ? "" : "off"}`} aria-label={`Review watch on ${watch.repository}`} ref={ref}>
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
          <button
            className="select-all-button"
            disabled={watch.checking}
            onClick={() => act(() => checkWatchNow(watch.id), "The check couldn't start.")}
            title={`${checkNowHelp(watch)}${nextCheck ? ` Next scheduled check: ${nextCheck}.` : ""}`}
            type="button"
          >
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
      <p className="field-note check-now-help">{checkNowHelp(watch)}</p>

      {!accountConnected && <p className="watch-warning">@{watch.accountLogin} needs reconnecting. Until then, every check fails.</p>}
      {!watch.templateName && <p className="watch-warning">Its workflow template was deleted. Edit the watch to choose another one.</p>}
      {error && <div className="error-message" role="alert">{error}</div>}

      <dl className="watch-times">
        <div><dt>Next check</dt><dd>{nextCheck ?? (watch.schedule.kind === "manual" ? "Only when you press Check now" : watch.enabled ? "None scheduled" : "Off")}</dd></div>
        <div><dt>Last check</dt><dd>{latest ? `${when(latest.startedAt)} · ${triggerLabels[latest.trigger]}` : "Never"}</dd></div>
      </dl>

      {watch.pickAgain.length > 0 && (
        <p className="application-note">
          Picked again at the next check: {watch.pickAgain.map((pick) => `#${pick.number}${pick.reviewSince ? " (new commits only)" : ""}`).join(", ")}.
        </p>
      )}

      {/* React Flow measures its nodes when it mounts, and a closed section has no size, so it mounts on open. */}
      <details className="watch-flow-details" onToggle={(event) => setShowingFlow(event.currentTarget.open)}>
        <summary>How this watch treats a pull request{eligibleSummary(latest)}</summary>
        {showingFlow && <WatchFlow watch={watch} />}
      </details>

      {latest && <CheckDetails check={latest} onError={setError} onOpen={open} slots={slots} watch={watch} />}
      {earlier.length > 0 && (
        <details className="earlier-checks">
          <summary>{earlier.length} earlier check{earlier.length === 1 ? "" : "s"}</summary>
          {earlier.map((check) => <CheckDetails check={check} key={check.id} onError={setError} onOpen={open} slots={slots} watch={watch} />)}
        </details>
      )}
    </article>
  );
}

/** " · 2 eligible for a second review", from the latest check. */
function eligibleSummary(check: WatchCheck | undefined) {
  if (!check) return "";
  const eligible = check.alreadyRan.filter((pull) => {
    const since = sinceLastRun(pull, check);
    return since.kind === "newCommits" && since.canReviewAgain;
  }).length;
  return eligible ? ` · ${eligible} eligible for a second review` : "";
}

/** What one check found, started and left, with any error exactly as reported. */
function CheckDetails({ check, watch, slots, onOpen, onError }: {
  check: WatchCheck;
  watch: Watch;
  slots: SlotsInUse;
  onOpen: (target: WorkspaceTarget, tab: "workflow" | "findings") => void;
  onError: (message: string) => void;
}) {
  async function pickAgain(number: number, pick: boolean, reviewSince: string | null = null) {
    try {
      await setPickAgain(watch.id, number, pick, reviewSince);
    } catch (reason) {
      onError(commandErrorMessage(reason, "That pull request couldn't be picked again."));
    }
  }

  const pickAgainButton = (number: number, label: string) => {
    const picked = watch.pickAgain.some((pick) => pick.number === number);
    return (
      <button className="link-button" onClick={() => void pickAgain(number, !picked)} type="button">
        {picked ? "Don't pick again" : label}
      </button>
    );
  };

  return (
    <section className="check-details" aria-label={`Check of ${when(check.startedAt)}`}>
      <p className="check-summary">
        <strong>{when(check.startedAt)}</strong> · {triggerLabels[check.trigger]} · {check.error ? "Failed" : checkOutcome(check)}
        {!check.finishedAt && <span className="spinner dark" />}
      </p>
      {check.error && <p className="run-error" role="alert">{check.error}</p>}
      {check.started.length > 0 && (
        <ul className="watch-runs">
          {check.started.map((run) => (
            <WatchRunRow accountId={watch.accountId} key={run.runId} onOpen={onOpen} repository={watch.repository} slots={slots} started={run} />
          ))}
        </ul>
      )}
      {check.needsAttention.length > 0 && (
        <ul className="check-list attention" aria-label="Needs attention">
          {check.needsAttention.map((pull) => (
            <li key={pull.number}>
              <span className="run-state failed">Needs attention</span>
              <button className="link-button" onClick={() => onOpen({ accountId: watch.accountId, repository: watch.repository, number: pull.number }, "workflow")} type="button">#{pull.number}</button>
              <span className="check-title">{pull.title}</span>
              <small>Failed {pull.failures} times at {pull.headSha.slice(0, 7)}, last {relativeDate(pull.lastFailedAt)}. Not retried until it gets new commits.</small>
              {pickAgainButton(pull.number, "Try again next check")}
              <p className="run-error check-error">{pull.lastError}</p>
            </li>
          ))}
        </ul>
      )}
      {check.alreadyRan.length > 0 && (
        <ul className="check-list skipped">
          {check.alreadyRan.map((pull) => (
            <AlreadyRanRow
              check={check}
              key={pull.number}
              onPick={(reviewSince) => void pickAgain(pull.number, true, reviewSince)}
              onUnpick={() => void pickAgain(pull.number, false)}
              picked={watch.pickAgain.find((pick) => pick.number === pull.number)}
              pull={pull}
            />
          ))}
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

/**
 * A pull request the check skipped because it already ran. When it got new
 * commits since, it says so and links to the changes. If the template has a
 * review step, "Review again" offers a review of only the new commits or a
 * fresh review, for the next check; otherwise it can only run again.
 */
function AlreadyRanRow({ pull, check, picked, onPick, onUnpick }: {
  pull: AlreadyRan;
  check: WatchCheck;
  /** Set when the next check already picks it again. */
  picked: PickAgain | undefined;
  /** `reviewSince` scopes the review steps to the changes since that commit; `null` is a fresh run. */
  onPick: (reviewSince: string | null) => void;
  onUnpick: () => void;
}) {
  const [choosing, setChoosing] = useState(false);
  const since = sinceLastRun(pull, check);
  const changed = since.kind === "newCommits";
  const reviews = check.templateReviews;

  function pick(reviewSince: string | null) {
    setChoosing(false);
    onPick(reviewSince);
  }

  return (
    <li>
      <span className={`run-state ${changed && reviews ? "eligible" : "skipped"}`}>
        {changed ? (reviews ? "Eligible for a second review" : "New commits") : "Already ran"}
      </span>
      <button className="link-button" onClick={() => void openUrl(pull.url)} type="button">#{pull.number}</button>
      <span className="check-title">{pull.title}</span>
      <small>Ran {pull.startedBy === "watch" ? "by a watch" : "by you"} {relativeDate(pull.finishedAt)}</small>
      {picked ? (
        <>
          <span className="pick-again-note">
            Next check: {picked.reviewSince ? "reviews the new commits only" : reviews ? "a fresh review" : "runs it again"}
          </span>
          <button className="link-button" onClick={onUnpick} type="button">Cancel</button>
        </>
      ) : reviews ? (
        choosing ? (
          <span className="review-again-choices">
            <button
              className="select-all-button small"
              disabled={!changed}
              onClick={() => changed && pick(since.ranAtSha)}
              title={changed ? "Its review skills look only at what changed since that run." : "Nothing changed since that run."}
              type="button"
            >
              Review the new commits
            </button>
            <button className="select-all-button small" onClick={() => pick(null)} title="Runs the whole workflow on the whole pull request again." type="button">
              Fresh review
            </button>
            <button className="link-button" onClick={() => setChoosing(false)} type="button">Cancel</button>
          </span>
        ) : (
          <button className="link-button" onClick={() => setChoosing(true)} type="button">Review again…</button>
        )
      ) : (
        <button className="link-button" onClick={() => onPick(null)} type="button">Run again next check</button>
      )}
      {changed && (
        <p className="since-last-run">
          New commits since that run ({since.ranAtSha.slice(0, 7)} → {since.headSha.slice(0, 7)}).{" "}
          {reviews
            ? "Its workflow has a review skill, so it can be reviewed again."
            : "Its workflow has no review skill, so there's nothing to review again."}{" "}
          <button className="link-button" onClick={() => void openUrl(since.changesUrl)} type="button">See the changes on GitHub</button>
        </p>
      )}
    </li>
  );
}
