import { describe, expect, it } from "vitest";

import { clickFinding, toggleAllShown } from "./findingSelection";

const shown = ["a", "b", "c", "d"];

describe("finding selection", () => {
  it("toggles one finding on a plain click", () => {
    const ticked = clickFinding(new Set(), shown, "b", { range: false, anchor: "a" });
    const unticked = clickFinding(ticked, shown, "b", { range: false, anchor: "b" });

    expect({ ticked: [...ticked], unticked: [...unticked] }).toEqual({ ticked: ["b"], unticked: [] });
  });

  it("ticks or unticks the range from the last clicked finding on a shift-click, either way up", () => {
    const down = clickFinding(new Set(["a"]), shown, "c", { range: true, anchor: "a" });
    const up = clickFinding(new Set(), shown, "b", { range: true, anchor: "d" });
    const cleared = clickFinding(new Set(shown), shown, "c", { range: true, anchor: "b" });

    expect({ down: [...down].sort(), up: [...up].sort(), cleared: [...cleared].sort() }).toEqual({
      down: ["a", "b", "c"],
      up: ["b", "c", "d"],
      cleared: ["a", "d"],
    });
  });

  it("toggles only the clicked finding when the anchor is no longer shown", () => {
    expect([...clickFinding(new Set(), shown, "c", { range: true, anchor: "gone" })]).toEqual(["c"]);
  });

  it("ticks every shown finding, keeping hidden ones, and clears them when all are ticked", () => {
    const ticked = toggleAllShown(new Set(["hidden"]), ["a", "b"]);
    const cleared = toggleAllShown(ticked, ["a", "b"]);

    expect({ ticked: [...ticked].sort(), cleared: [...cleared] }).toEqual({ ticked: ["a", "b", "hidden"], cleared: ["hidden"] });
  });
});
