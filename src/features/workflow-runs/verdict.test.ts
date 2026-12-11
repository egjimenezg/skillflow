import { describe, expect, it } from "vitest";

import type { Finding, RunStep, StepVerdict } from "./types";
import { runVerdict, severityCounts, verdictConflict } from "./verdict";

function step(nodeId: string, verdict: StepVerdict | null, kind: RunStep["kind"] = "review"): RunStep {
  return {
    nodeId, skillName: `skill-${nodeId}`, kind, status: verdict ? "succeeded" : "failed", summary: null, sessionId: null,
    activity: [], costUsd: null, asked: null, verdict, startedAt: null, finishedAt: null,
  };
}

function finding(severity: Finding["severity"]): Finding {
  return {
    id: severity, nodeId: "a", skillName: "skill-a", severity, label: null, category: "correctness", title: "t",
    explanation: "e", file: "a.ts", line: 1, suggestedChange: null, trace: [],
  };
}

const approve: StepVerdict = { decision: "approve", reason: "Looks good.", fromSkill: true };
const requestChanges: StepVerdict = { decision: "requestChanges", reason: "1 critical or important finding.", fromSkill: false };

describe("runVerdict", () => {
  it("takes the strictest verdict of the review steps and counts the ones that didn't report", () => {
    const verdict = runVerdict([step("a", approve), step("b", requestChanges), step("c", null), step("t", null, "transform")]);

    expect(verdict).toEqual({
      decision: "requestChanges",
      reason: "1 critical or important finding.",
      steps: [
        { nodeId: "a", skillName: "skill-a", verdict: approve },
        { nodeId: "b", skillName: "skill-b", verdict: requestChanges },
      ],
      missing: 1,
    });
  });

  it("has no verdict until a review step reports", () => {
    expect(runVerdict([step("a", null), step("t", null, "transform")])).toBeNull();
  });
});

describe("severityCounts", () => {
  it("counts findings by severity, most severe first", () => {
    expect(severityCounts([finding("nit"), finding("critical"), finding("nit")])).toEqual([
      { severity: "critical", count: 1 },
      { severity: "nit", count: 2 },
    ]);
  });
});

describe("verdictConflict", () => {
  it("warns when a verdict lets through findings that should block merging", () => {
    const approved = runVerdict([step("a", approve)])!;
    const blocked = runVerdict([step("b", requestChanges)])!;

    expect({
      approvedWithCritical: verdictConflict(approved, [finding("critical"), finding("important")]),
      approvedWithNits: verdictConflict(approved, [finding("nit")]),
      changesRequested: verdictConflict(blocked, [finding("critical")]),
    }).toEqual({
      approvedWithCritical: "2 findings are critical or important, which should block merging.",
      approvedWithNits: null,
      changesRequested: null,
    });
  });
});
