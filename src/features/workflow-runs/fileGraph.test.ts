import { describe, expect, it } from "vitest";

import { fileGraphOf, linkLabel } from "./fileGraph";
import type { ShownTraceStep } from "./traceSteps";

const steps = (...places: [string, number][]): ShownTraceStep[] => places.map(([file, line], index) => ({
  step: { file, line, note: `step ${index + 1}` },
  number: index + 1,
  failing: index === places.length - 1,
}));

describe("fileGraphOf", () => {
  it("puts each file's steps in it, in the order the trace reaches the files", () => {
    const graph = fileGraphOf(steps(["app/form.ts", 10], ["app/form.ts", 12], ["lib/api.ts", 40], ["app/form.ts", 14]));

    expect(graph.files.map(({ path, name, folder, starts, failing, steps: inFile }) => ({
      path, name, folder, starts, failing, numbers: inFile.map((shown) => shown.number),
    }))).toEqual([
      { path: "app/form.ts", name: "form.ts", folder: "app", starts: true, failing: true, numbers: [1, 2, 4] },
      { path: "lib/api.ts", name: "api.ts", folder: "lib", starts: false, failing: false, numbers: [3] },
    ]);
  });

  it("draws an arrow each time the bug moves to another file, merging the same way taken twice", () => {
    const graph = fileGraphOf(steps(["a.ts", 1], ["b.ts", 2], ["a.ts", 3], ["b.ts", 4], ["c.ts", 5]));

    expect(graph.links.map((link) => ({ ...link, label: linkLabel(link) }))).toEqual([
      { from: "a.ts", to: "b.ts", steps: [2, 4], failing: false, label: "steps 2, 4" },
      { from: "b.ts", to: "a.ts", steps: [3], failing: false, label: "step 3" },
      { from: "b.ts", to: "c.ts", steps: [5], failing: true, label: "step 5" },
    ]);
  });

  it("has no arrows for a trace in one file", () => {
    expect(fileGraphOf(steps(["a.ts", 1], ["a.ts", 2])).links).toEqual([]);
  });
});
