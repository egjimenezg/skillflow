import { describe, expect, it } from "vitest";

import { hiddenStepsNote, shownTraceSteps } from "./traceSteps";
import type { TraceStep } from "./types";

const trace: TraceStep[] = [
  { file: "report.py", line: 5, note: "Builds an empty list." },
  { file: "report.py", line: 6, note: "Passes it to average()." },
  { file: "stats.py", line: 2, note: "Divides by zero." },
];

const without = (...lines: number[]) => (step: TraceStep) => !lines.includes(step.line);

describe("shownTraceSteps", () => {
  it("keeps whole-trace numbers and never moves the failure to an earlier step", () => {
    const { shown, hiddenNumbers } = shownTraceSteps(trace, without(2));

    expect({
      shown: shown.map(({ number, failing }) => ({ number, failing })),
      hiddenNumbers,
    }).toEqual({
      shown: [{ number: 1, failing: false }, { number: 2, failing: false }],
      hiddenNumbers: [3],
    });
  });

  it("numbers steps after a hidden one by their place in the trace", () => {
    const { shown } = shownTraceSteps(trace, without(6));

    expect(shown.map(({ number, failing }) => ({ number, failing }))).toEqual([
      { number: 1, failing: false },
      { number: 3, failing: true },
    ]);
  });
});

describe("hiddenStepsNote", () => {
  it("names the hidden steps and says when the failing one is among them", () => {
    expect([
      hiddenStepsNote([], 3),
      hiddenStepsNote([2], 3),
      hiddenStepsNote([1, 3], 3),
      hiddenStepsNote([1, 2, 3], 3),
    ]).toEqual([
      null,
      "Step 2 points at a line that isn't in the reviewed code, so it isn't shown.",
      "Steps 1 and 3 point at lines that aren't in the reviewed code, so they aren't shown. That includes the last one, where it goes wrong.",
      "None of the trace's 3 steps point at lines in the reviewed code, so the trace isn't shown.",
    ]);
  });
});
