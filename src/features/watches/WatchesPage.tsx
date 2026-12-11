import { useRef, useState } from "react";

import { WatchIcon } from "../../components/icons";
import { commandErrorMessage } from "../../lib/tauri/github";
import { setWatchRunLimit } from "../../lib/tauri/watches";
import type { ConnectedAccount } from "../accounts/types";
import { useWatches } from "./hooks/useWatches";
import { slotUsage } from "./model/watchSummaries";
import { WatchCard } from "./WatchCard";
import { WatchEditor } from "./WatchEditor";
import type { OpenWorkspace } from "./WatchRunRow";

/** Lists the review watches, with their checks and the progress of their runs, and creates or edits one. */
export function WatchesPage({ accounts, onOpen, scheduleTemplateId = null }: {
  accounts: ConnectedAccount[];
  onOpen: OpenWorkspace;
  /** Opens with a new watch that runs this template, as "Schedule…" in the Workflows view asks. */
  scheduleTemplateId?: string | null;
}) {
  const { watches, maxParallelRuns, loaded, error } = useWatches();
  const cards = useRef(new Map<string, HTMLElement>());
  const usage = slotUsage(watches);
  const slots = { inUse: usage.running, limit: maxParallelRuns ?? 0 };

  function showFirstRunning() {
    const watch = watches.find((each) => each.checks.some((check) => check.started.some((run) => run.state === "running" || run.state === "queued" || run.state === "needsInput")));
    if (watch) cards.current.get(watch.id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  const [editing, setEditing] = useState<string | "new" | null>(scheduleTemplateId ? "new" : null);
  const [limitError, setLimitError] = useState("");
  const editedWatch = watches.find((watch) => watch.id === editing) ?? null;
  const connectedIds = new Set(accounts.map((account) => account.id));

  async function changeLimit(limit: number) {
    setLimitError("");
    try {
      await setWatchRunLimit(limit);
    } catch (reason) {
      setLimitError(commandErrorMessage(reason, "The limit couldn't be changed."));
    }
  }

  return (
    <section className="watches-page" aria-label="Review watches">
      <div className="watches-toolbar">
        <div>
          <p>Checks only run while Skillflow is open. A check missed while it was closed runs once at the next launch.</p>
          {(usage.running > 0 || usage.waiting > 0 || usage.asking > 0) && (
            <button className="link-button runs-now" onClick={showFirstRunning} type="button">
              {usage.running > 0 && <span className="spinner dark" />}
              {usage.running} running{usage.waiting > 0 && ` · ${usage.waiting} waiting for a slot`}
              {usage.asking > 0 && ` · ${usage.asking} waiting for your answer`}
              {maxParallelRuns !== null && ` (${maxParallelRuns} at once)`}
            </button>
          )}
        </div>
        {maxParallelRuns !== null && (
          <label className="run-limit">
            <span>Runs at once, all watches</span>
            <select onChange={(event) => void changeLimit(Number(event.target.value))} value={maxParallelRuns}>
              {Array.from({ length: 10 }, (_, index) => index + 1).map((limit) => <option key={limit} value={limit}>{limit}</option>)}
            </select>
          </label>
        )}
        <button className="load-button small" disabled={editing !== null} onClick={() => setEditing("new")} type="button">New watch</button>
      </div>
      {(error || limitError) && <div className="error-message" role="alert">{error || limitError}</div>}

      {editing !== null && (
        <WatchEditor
          accounts={accounts}
          initialTemplateId={scheduleTemplateId ?? ""}
          key={editing}
          onDone={() => setEditing(null)}
          watch={editing === "new" ? null : editedWatch}
        />
      )}

      {loaded && !watches.length && editing === null && (
        <div className="empty-state">
          <div className="empty-illustration"><WatchIcon size={30} /></div>
          <h2>No review watches yet</h2>
          <p>Save a workflow in the Workflows view, then create a watch to run it on the pull requests waiting on your review.</p>
        </div>
      )}

      {watches.map((watch) => (
        <WatchCard
          accountConnected={connectedIds.has(watch.accountId)}
          key={watch.id}
          onEdit={() => setEditing(watch.id)}
          onOpen={onOpen}
          ref={(element) => {
            if (element) cards.current.set(watch.id, element);
            else cards.current.delete(watch.id);
          }}
          slots={slots}
          watch={watch}
        />
      ))}
    </section>
  );
}
