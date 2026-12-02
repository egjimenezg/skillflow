/**
 * One execution of a pull request's workflow and the user's triage of what it
 * found. A run is kept separate from the workflow definition: it snapshots the
 * steps it ran, so editing the graph afterwards leaves its findings intact.
 */
import type { PullRequestKey, SkillKind } from "../workflows/types";

export type StepStatus = "waiting" | "running" | "succeeded" | "failed";

export type RunStep = {
  nodeId: string;
  skillName: string;
  kind: SkillKind;
  status: StepStatus;
  /** What a transform skill changed, or how many findings a review produced. */
  summary: string | null;
};

export type FindingSeverity = "important" | "minor" | "nit";

export type SuggestedChange = {
  description: string;
  /** Unified diff lines, each starting with `+`, `-` or a space. */
  diff: string;
};

export type Finding = {
  id: string;
  /** The workflow node (review skill) that reported this finding. */
  nodeId: string;
  skillName: string;
  severity: FindingSeverity;
  category: string;
  title: string;
  explanation: string;
  file: string;
  line: number;
  suggestedChange: SuggestedChange | null;
};

export type FindingDecision = "pending" | "accepted" | "rejected";

/**
 * The user's call on one finding. Accepting a finding does not commit to fixing
 * it now: an accepted finding can be deferred by clearing `addressInNextUpdate`.
 */
export type FindingReview = {
  decision: FindingDecision;
  addressInNextUpdate: boolean;
};

export type WorkflowRun = {
  id: string;
  pullRequestKey: PullRequestKey;
  startedAt: string;
  finishedAt: string | null;
  /** In execution order. */
  steps: RunStep[];
  findings: Finding[];
  reviews: Record<string, FindingReview>;
};

/** Progress reported by a runner; shaped so a Tauri event channel can deliver it later. */
export type RunEvent =
  | { type: "stepStarted"; nodeId: string }
  | { type: "stepFinished"; nodeId: string; status: "succeeded" | "failed"; summary: string; findings: Finding[] }
  | { type: "runFinished"; finishedAt: string };
