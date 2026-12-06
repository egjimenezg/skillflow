import { useState } from "react";

import { WatchIcon } from "../../components/icons";
import { commandErrorMessage } from "../../lib/tauri/github";
import { setWatchRunLimit } from "../../lib/tauri/watches";
import type { ConnectedAccount } from "../accounts/types";
import { useWatches } from "./hooks/useWatches";
import { WatchCard } from "./WatchCard";
import { WatchEditor } from "./WatchEditor";

/** Lists the review watches, with their checks, and creates or edits one. */
export function WatchesPage({ accounts }: { accounts: ConnectedAccount[] }) {
  const { watches, maxParallelRuns, loaded, error } = useWatches();
  const [editing, setEditing] = useState<string | "new" | null>(null);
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
        <p>Checks only run while Skillflow is open. A check missed while it was closed runs once at the next launch.</p>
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
        <WatchEditor accounts={accounts} key={editing} onDone={() => setEditing(null)} watch={editing === "new" ? null : editedWatch} />
      )}

      {loaded && !watches.length && editing === null && (
        <div className="empty-state">
          <div className="empty-illustration"><WatchIcon size={30} /></div>
          <h2>No review watches yet</h2>
          <p>Save a pull request&rsquo;s workflow as a template, then create a watch to run it on the pull requests waiting on your review.</p>
        </div>
      )}

      {watches.map((watch) => (
        <WatchCard accountConnected={connectedIds.has(watch.accountId)} key={watch.id} onEdit={() => setEditing(watch.id)} watch={watch} />
      ))}
    </section>
  );
}
