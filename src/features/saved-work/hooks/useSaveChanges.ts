import { useEffect, useRef } from "react";

/**
 * Calls `saveEntry` for each entry of `state` that changed, appeared or was
 * removed since the last render. Entries are compared by identity, so `state`
 * must keep the ones that didn't change. Those it starts with count as saved.
 */
export function useSaveChanges<Entry>(state: Partial<Record<string, Entry>>, saveEntry: (key: string, entry: Entry | undefined) => void) {
  const saved = useRef(state);
  useEffect(() => {
    const previous = saved.current;
    if (previous === state) return;
    saved.current = state;
    for (const key of new Set([...Object.keys(previous), ...Object.keys(state)])) {
      if (previous[key] !== state[key]) saveEntry(key, state[key]);
    }
  });
}
