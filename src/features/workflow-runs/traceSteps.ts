import type { TraceStep } from "./types";

/** A trace step to draw, numbered by its place in the whole trace. */
export type ShownTraceStep = {
  step: TraceStep;
  /** 1-based, counting hidden steps too, so it matches the published comment. */
  number: number;
  /** Only the trace's final step is where things go wrong, even if it is hidden. */
  failing: boolean;
};

/**
 * Which steps of a trace to draw. A step is hidden when `found` says the
 * reviewed code doesn't have its line. Numbering and the failing step come
 * from the whole trace, so hiding a step never shifts the blame to another.
 */
export function shownTraceSteps(trace: TraceStep[], found: (step: TraceStep) => boolean) {
  const shown: ShownTraceStep[] = [];
  const hiddenNumbers: number[] = [];
  trace.forEach((step, index) => {
    if (found(step)) shown.push({ step, number: index + 1, failing: index === trace.length - 1 });
    else hiddenNumbers.push(index + 1);
  });
  return { shown, hiddenNumbers };
}

/** Says which steps aren't drawn, by their numbers in the whole trace. */
export function hiddenStepsNote(hiddenNumbers: number[], total: number) {
  if (!hiddenNumbers.length) return null;
  if (hiddenNumbers.length === total) {
    return `None of the trace's ${total} step${total === 1 ? "" : "s"} point at lines in the reviewed code, so the trace isn't shown.`;
  }
  const last = hiddenNumbers[hiddenNumbers.length - 1];
  const failingHidden = last === total ? " That includes the last one, where it goes wrong." : "";
  if (hiddenNumbers.length === 1) {
    return `Step ${last} points at a line that isn't in the reviewed code, so it isn't shown.${failingHidden}`;
  }
  const listed = `${hiddenNumbers.slice(0, -1).join(", ")} and ${last}`;
  return `Steps ${listed} point at lines that aren't in the reviewed code, so they aren't shown.${failingHidden}`;
}
