/**
 * One execution of a pull request's workflow and the user's triage of what it
 * found. A run is kept separate from the workflow definition: it snapshots the
 * steps it ran, so editing the graph afterwards leaves its findings intact.
 */
import type { Finding } from "../../lib/tauri/types";
import type { PullRequestKey, SkillKind } from "../workflows/types";

export type { Finding, FindingSeverity, RunEvent, SuggestedChange } from "../../lib/tauri/types";

/** `skipped`: a step after a failed or cancelled one, which never started. */
export type StepStatus = "waiting" | "running" | "succeeded" | "failed" | "cancelled" | "skipped";

export type RunStep = {
  nodeId: string;
  skillName: string;
  kind: SkillKind;
  status: StepStatus;
  /** What a transform skill changed, how many findings a review produced, or why it failed. */
  summary: string | null;
  /** The Claude Code session that ran the step; `claude --resume <id>` reopens it. */
  sessionId: string | null;
  /** The most recent things the step did, oldest first. */
  activity: string[];
  costUsd: number | null;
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
  /** What the run is doing before and between steps. */
  statusMessage: string | null;
  /** Where the pull request is checked out; transform edits stay here. */
  worktreePath: string | null;
  headSha: string | null;
  /** Why the run stopped early, if it did. */
  error: string | null;
  /** In execution order. */
  steps: RunStep[];
  findings: Finding[];
  reviews: Record<string, FindingReview>;
};
