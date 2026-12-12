import { createContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { createKeyedSaver } from "../../lib/keyedSaver";
import { commandErrorMessage } from "../../lib/tauri/github";
import { readSavedWork } from "../../lib/tauri/savedWork";
import { nothingSaved, restoreWork } from "./restoreWork";
import type { RestoredWork } from "./types";

/** A run reports several things a second; its row is written at most this often. */
const SAVE_INTERVAL_MS = 1000;

export type SavedWorkContextValue = {
  /** What was saved when the app started. It doesn't follow later changes. */
  restored: RestoredWork;
  /** Saves something that changed; `key` names what, so only its newest value is written. */
  save: (key: string, write: () => Promise<void>) => void;
  /** Why work couldn't be read or isn't being saved, each reason once. */
  problems: string[];
};

/** Read it through the hooks in `hooks/`, not directly. */
export const SavedWorkContext = createContext<SavedWorkContextValue | null>(null);

/**
 * Reads the saved work, then renders the app, whose providers start from it.
 * When it can't be read the app starts empty and says why; Rust refuses to
 * save over it.
 */
export function SavedWorkProvider({ children }: { children: ReactNode }) {
  const [restored, setRestored] = useState<RestoredWork | null>(null);
  const [readProblem, setReadProblem] = useState<string | null>(null);
  const [saveProblems, setSaveProblems] = useState<Record<string, string>>({});

  useEffect(() => {
    let stopped = false;
    readSavedWork().then(restoreWork).then(
      (work) => !stopped && setRestored(work),
      (reason) => {
        if (stopped) return;
        setReadProblem(commandErrorMessage(reason, "The saved work couldn't be read."));
        setRestored(nothingSaved);
      },
    );
    return () => {
      stopped = true;
    };
  }, []);

  const [save] = useState(() => createKeyedSaver(SAVE_INTERVAL_MS, (key, error) => setSaveProblems((current) => {
    if (error === null && !(key in current)) return current;
    const { [key]: _previous, ...others } = current;
    return error === null ? others : { ...others, [key]: commandErrorMessage(error, "Your work couldn't be saved.") };
  })));

  const value = useMemo(() => restored && {
    restored,
    save,
    problems: [...new Set([...(readProblem ? [readProblem] : []), ...Object.values(saveProblems)])],
  }, [restored, save, readProblem, saveProblems]);

  if (!value) return <p className="opening-saved-work" role="status"><span className="spinner dark" />Opening your saved work…</p>;
  return <SavedWorkContext.Provider value={value}>{children}</SavedWorkContext.Provider>;
}
