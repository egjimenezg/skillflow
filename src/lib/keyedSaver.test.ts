import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createKeyedSaver } from "./keyedSaver";

describe("createKeyedSaver", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("saves an isolated change at once, and only the newest of a burst after the pause", async () => {
    const saved: string[] = [];
    const save = createKeyedSaver(1000, () => {});
    const value = (text: string) => async () => void saved.push(text);

    save("a", value("a1"));
    save("a", value("a2"));
    save("a", value("a3"));
    save("b", value("b1"));
    expect(saved).toEqual(["a1", "b1"]);

    await vi.advanceTimersByTimeAsync(1000);
    expect(saved).toEqual(["a1", "b1", "a3"]);

    await vi.advanceTimersByTimeAsync(5000);
    save("a", value("a4"));
    expect(saved).toEqual(["a1", "b1", "a3", "a4"]);
  });

  it("waits for a slow save before the key's next one", async () => {
    const started: string[] = [];
    let finishFirst = () => {};
    const save = createKeyedSaver(10, () => {});

    save("a", () => { started.push("first"); return new Promise((resolve) => { finishFirst = resolve; }); });
    save("a", async () => void started.push("second"));
    await vi.advanceTimersByTimeAsync(5000);
    expect(started).toEqual(["first"]);

    finishFirst();
    await vi.advanceTimersByTimeAsync(10);
    expect(started).toEqual(["first", "second"]);
  });

  it("reports a failure and still saves the next change", async () => {
    const results: [string, unknown][] = [];
    const save = createKeyedSaver(10, (key, error) => results.push([key, error]));

    save("a", () => Promise.reject("The disk is full."));
    save("a", async () => {});
    await vi.advanceTimersByTimeAsync(20);

    expect(results).toEqual([["a", "The disk is full."], ["a", null]]);
  });
});
