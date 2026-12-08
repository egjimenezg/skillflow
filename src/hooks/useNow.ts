import { useEffect, useState } from "react";

/**
 * The current time, in milliseconds, updated every `intervalMs` while
 * `ticking` is true, so durations on screen count up. Stops when it isn't.
 */
export function useNow(ticking: boolean, intervalMs = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [ticking, intervalMs]);
  return now;
}
