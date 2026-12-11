import type { Finding, FindingSeverity, RunStep, StepVerdict, VerdictDecision } from "./types";

/** Most severe first. */
export const severityOrder: FindingSeverity[] = ["critical", "important", "minor", "nit"];

export const severityLabels: Record<FindingSeverity, string> = {
  critical: "Critical", important: "Important", minor: "Minor", nit: "Nit",
};

export const decisionLabels: Record<VerdictDecision, string> = {
  approve: "Approve", comment: "Comment", requestChanges: "Request changes",
};

const strictness: VerdictDecision[] = ["approve", "comment", "requestChanges"];

/** Critical and important findings should stop the pull request from merging. */
export function blocksMerging(severity: FindingSeverity) {
  return severity === "critical" || severity === "important";
}

export type RunVerdict = {
  /** The strictest of the review steps' verdicts. */
  decision: VerdictDecision;
  /** Why, from the step whose verdict decided it. */
  reason: string;
  /** Each review step that reported, with its own verdict. */
  steps: { nodeId: string; skillName: string; verdict: StepVerdict }[];
  /** Review steps that haven't reported (yet): still running, failed, cancelled or skipped. */
  missing: number;
};

/**
 * The run's verdict on the pull request: the strictest its review steps
 * gave, so one step asking for changes outweighs others approving. `null`
 * until a review step has reported.
 */
export function runVerdict(steps: RunStep[]): RunVerdict | null {
  const reviewSteps = steps.filter((step) => step.kind === "review");
  const reported = reviewSteps.flatMap((step) => step.verdict ? [{ nodeId: step.nodeId, skillName: step.skillName, verdict: step.verdict }] : []);
  if (!reported.length) return null;
  const deciding = reported.reduce((strictest, step) =>
    strictness.indexOf(step.verdict.decision) > strictness.indexOf(strictest.verdict.decision) ? step : strictest);
  return {
    decision: deciding.verdict.decision,
    reason: deciding.verdict.reason,
    steps: reported,
    missing: reviewSteps.length - reported.length,
  };
}

/** How many findings there are of each severity, most severe first, leaving out the ones with none. */
export function severityCounts(findings: Finding[]): { severity: FindingSeverity; count: number }[] {
  return severityOrder
    .map((severity) => ({ severity, count: findings.filter((finding) => finding.severity === severity).length }))
    .filter(({ count }) => count > 0);
}

/**
 * A warning when the verdict lets the pull request through although findings
 * should block it, such as a skill that approved and still reported a critical
 * finding; `null` otherwise.
 */
export function verdictConflict(verdict: RunVerdict, findings: Finding[]): string | null {
  const blocking = findings.filter((finding) => blocksMerging(finding.severity)).length;
  if (verdict.decision === "requestChanges" || blocking === 0) return null;
  return `${blocking} finding${blocking === 1 ? " is" : "s are"} critical or important, which should block merging.`;
}
