/**
 * Saves values that change often, each under a key. A change is saved at
 * once when the key is idle, so an isolated edit is never waiting; while a
 * save or the pause after it is going, only the newest value is kept for the
 * next one. Saves of a key never overlap, so an older value can't land last.
 *
 * @param intervalMs - The pause after each save of a key, in milliseconds.
 * @param onResult - Called after each save, with the error when it failed. A
 * failed value isn't retried; the key's next change saves it whole.
 */
export function createKeyedSaver(intervalMs: number, onResult: (key: string, error: unknown | null) => void) {
  const waiting = new Map<string, () => Promise<void>>();
  const busy = new Set<string>();

  async function saveWaiting(key: string) {
    busy.add(key);
    for (let save = waiting.get(key); save; save = waiting.get(key)) {
      waiting.delete(key);
      try {
        await save();
        onResult(key, null);
      } catch (error) {
        onResult(key, error);
      }
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
    busy.delete(key);
  }

  return (key: string, save: () => Promise<void>) => {
    waiting.set(key, save);
    if (!busy.has(key)) void saveWaiting(key);
  };
}
