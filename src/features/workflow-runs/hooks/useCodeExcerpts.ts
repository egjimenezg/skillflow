import { useEffect, useMemo, useState } from "react";

import { commandErrorMessage } from "../../../lib/tauri/github";
import type { CodeExcerpt } from "../../../lib/tauri/types";
import { readCodeExcerpts } from "../../../lib/tauri/workflowRuns";

type Location = { file: string; line: number };

/** The key `excerptAt` looks excerpts up by. */
function locationKey(location: Location) {
  return `${location.file}:${location.line}`;
}

/**
 * Reads the code around each location from the commit the review saw. A new
 * set of locations replaces the previous excerpts; an answer for an earlier
 * set is ignored.
 * @param commit - `null` while the run hasn't checked the pull request out; nothing is read then.
 */
export function useCodeExcerpts(repository: string, commit: string | null, locations: Location[]) {
  const [excerpts, setExcerpts] = useState<Map<string, CodeExcerpt>>(new Map());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  // Callers build `locations` on each render, so its contents decide when to read again.
  const requestKey = JSON.stringify(locations.map(locationKey));
  const requested = useMemo(() => locations, [requestKey]);

  useEffect(() => {
    if (!commit || !requested.length) {
      setExcerpts(new Map());
      return;
    }
    let current = true;
    setLoading(true);
    setError("");
    readCodeExcerpts(repository, commit, requested)
      .then((read) => current && setExcerpts(new Map(read.map((excerpt) => [locationKey(excerpt), excerpt]))))
      .catch((reason) => current && setError(commandErrorMessage(reason, "The code couldn't be read.")))
      .finally(() => current && setLoading(false));
    return () => {
      current = false;
    };
  }, [commit, repository, requested]);

  const excerptAt = (location: Location) => excerpts.get(locationKey(location));
  return { excerptAt, loading, error };
}
