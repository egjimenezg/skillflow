import { createContext, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";

import { commandErrorMessage } from "../../lib/tauri/github";
import { listWatches, onWatchesChanged, watchScreenReady } from "../../lib/tauri/watches";
import { useWatchRunEvents } from "../workflow-runs/hooks/useWatchRunEvents";
import type { WatchesView } from "./types";

export type WatchesContextValue = {
  /** `null` until first read. */
  view: WatchesView | null;
  /** Why the watches couldn't be read, as Rust reported it. */
  error: string;
  reload: () => Promise<void>;
};

/** Read it through the hooks in `hooks/`, not directly. */
export const WatchesContext = createContext<WatchesContextValue | null>(null);

/**
 * Keeps the saved review watches on screen, reading them again whenever Rust
 * says one changed, and shows the runs they start. Scheduled checks wait
 * until this provider listens for those runs (`watchScreenReady`).
 */
export function WatchesProvider({ children }: { children: ReactNode }) {
  const [view, setView] = useState<WatchesView | null>(null);
  const [error, setError] = useState("");
  const listening = useWatchRunEvents();

  const reload = useCallback(async () => {
    try {
      setView(await listWatches());
      setError("");
    } catch (reason) {
      setError(commandErrorMessage(reason, "The review watches couldn't be read."));
    }
  }, []);

  useEffect(() => {
    void reload();
    const unlisten = onWatchesChanged(() => void reload());
    return () => void unlisten.then((stop) => stop());
  }, [reload]);

  useEffect(() => {
    if (!listening) return;
    watchScreenReady().catch((reason) => setError(commandErrorMessage(reason, "Scheduled checks couldn't start.")));
  }, [listening]);

  const value = useMemo(() => ({ view, error, reload }), [view, error, reload]);
  return <WatchesContext.Provider value={value}>{children}</WatchesContext.Provider>;
}
