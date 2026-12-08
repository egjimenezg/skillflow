import { useContext, useMemo } from "react";

import { WatchesContext } from "../WatchesProvider";
import { failuresToSee, watchedPullRequests } from "../model/watchSummaries";

/** The saved review watches, and the latest run they started per pull request. */
export function useWatches() {
  const context = useContext(WatchesContext);
  if (!context) throw new Error("useWatches must be used inside <WatchesProvider>.");
  const { view, error, reload } = context;
  const watches = useMemo(() => view?.watches ?? [], [view]);
  const startedRuns = useMemo(() => watchedPullRequests(watches), [watches]);
  const failures = useMemo(() => failuresToSee(watches), [watches]);
  return { watches, maxParallelRuns: view?.maxParallelRuns ?? null, loaded: view !== null, error, reload, startedRuns, failures };
}
