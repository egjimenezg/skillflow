/**
 * One execution of a pull request's workflow and the user's triage of what it
 * found. A run is kept separate from the workflow definition: it snapshots the
 * steps it ran, so editing the graph afterwards leaves its findings intact.
 */
import type {
  Checker, DoubleCheck, Finding, FindingResult, PushedCommit, StepOutcome, StepQuestion, StepVerdict, VerdictDecision,
} from "../../lib/tauri/types";
import type { PullRequestKey, SkillKind } from "../workflows/types";

export type {
  ApplicationEvent, BugDiagram, BugDiagramNodeKind, Checker, CheckerModel, CheckerOption, CodeExcerpt, DoubleCheck, Finding, FindingResult, FindingSeverity, PushedCommit, RunEvent, StepQuestion, StepVerdict,
  SuggestedChange, TraceStep, VerdictDecision,
} from "../../lib/tauri/types";

/**
 * `needsInput`: the step asked the user something and waits for the answer.
 * `skipped`: a step after a failed or cancelled one, which never started.
 */
export type StepStatus = "waiting" | "running" | "needsInput" | "succeeded" | "failed" | "cancelled" | "skipped";

/** What a step asked, while it waits for the answer. */
export type PendingQuestions = {
  questions: StepQuestion[];
  /** What the step said when it asked. */
  message: string;
};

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
  /** What the step asked, while its status is `needsInput`. */
  asked: PendingQuestions | null;
  /** A review step's call on the pull request, once it finished. */
  verdict: StepVerdict | null;
  /** When the screen heard the step start and finish; `null` until then. */
  startedAt: string | null;
  finishedAt: string | null;
};

export type FindingDecision = "pending" | "accepted" | "rejected";

/**
 * What to do with an accepted finding: have Claude Code fix it in the next
 * update, publish it as a comment for the pull request's author, or leave it
 * for later.
 */
export type FindingPlan = "fix" | "comment" | "later";

/** The user's call on one finding. Accepting it plans a fix, which can be changed. */
export type FindingReview = {
  decision: FindingDecision;
  /** Only meaningful while the finding is accepted. */
  plan: FindingPlan;
};

/** Claude Code addressing the run's queued findings in its checkout. */
export type FindingApplication = {
  id: string;
  startedAt: string;
  finishedAt: string | null;
  status: "running" | StepOutcome;
  statusMessage: string | null;
  /** The findings it was asked to address. */
  findingIds: string[];
  sessionId: string | null;
  /** The most recent things it did, oldest first. */
  activity: string[];
  summary: string | null;
  results: Record<string, FindingResult>;
  /** The checkout's diff against the pull request's head, once finished. */
  changes: string | null;
  costUsd: number | null;
  /** The commit these changes were pushed in, once they were. */
  pushed: PushedCommit | null;
};

/** A fresh Claude Code session checking whether one finding is real. */
/** A review the user sent to GitHub, and what it told GitHub. */
export type PublishedDecision = {
  decision: VerdictDecision;
  url: string;
  publishedAt: string;
};

export type FindingCheck = {
  /** Also what cancels it. */
  id: string;
  /** The agent, model and effort checking it. */
  checker: Checker;
  status: "running" | "done" | "failed";
  /** The most recent things it did, oldest first. */
  activity: string[];
  result: DoubleCheck | null;
  /** Why it gave no result, including a cancel. */
  error: string | null;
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
  /** The latest application of this run's findings, if any. */
  application: FindingApplication | null;
  /** The last commit pushed from the checkout; the checkout is at it since. */
  lastPush: PushedCommit | null;
  /** The review each published finding went out in, by finding id. */
  publishedIn: Record<string, string>;
  /** The last review sent to GitHub from this run, findings or not. */
  lastPublishedReview: PublishedDecision | null;
  /** The latest double-check of each finding, by finding id. */
  checks: Record<string, FindingCheck>;
  /** Set when a review watch started the run rather than the user. */
  startedByWatch: { watchId: string; templateName: string } | null;
};
