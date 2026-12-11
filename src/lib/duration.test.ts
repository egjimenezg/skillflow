import { describe, expect, it } from "vitest";

import { formatDuration } from "./duration";

describe("formatDuration", () => {
  it("shows seconds, then minutes and seconds, then hours and minutes", () => {
    expect([formatDuration(12_400), formatDuration(134_000), formatDuration(3_900_000), formatDuration(-5)])
      .toEqual(["12s", "2m 14s", "1h 05m", "0s"]);
  });
});
