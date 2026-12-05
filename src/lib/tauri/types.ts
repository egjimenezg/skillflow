/**
 * Wire types for the payloads exchanged with the Rust backend.
 *
 * These mirror what `src-tauri/src/lib.rs` returns. The commands currently
 * answer with `serde_json::Value`, so these shapes are a contract we maintain
 * by hand — keep them in sync when a command's response changes.
 */

export type GitHubUser = {
  id: number;
  login: string;
  name: string | null;
  avatar_url: string;
};

export type Repository = {
  id: number;
  name: string;
  full_name: string;
  private: boolean;
  description: string | null;
  language: string | null;
  updated_at: string;
  owner: { login: string; avatar_url: string };
};

/** How an account was connected: a pasted token, or the GitHub CLI's login. */
export type ConnectionMethod = "token" | "githubCli";

export type ConnectionResponse = {
  account: GitHubUser;
  repositories: Repository[];
  connectedWith: ConnectionMethod;
};

export type PullRequest = {
  id: number;
  number: number;
  title: string;
  state: "open" | "closed";
  draft: boolean;
  merged_at: string | null;
  created_at: string;
  updated_at: string;
  html_url: string;
  repository_full_name: string;
  user: { login: string; avatar_url: string };
  /** `repo` is where the branch lives (a fork's, for a pull request from one); `null` once that repository is deleted. */
  head: { ref: string; repo: { full_name: string } | null };
  base: { ref: string };
};

/** A skill from `~/.claude/skills` or from one of the user's enabled plugins. */
export type Skill = {
  /** Absolute path to the SKILL.md; unique within an inventory. */
  id: string;
  name: string;
  description: string;
  /** Directory holding the skill — disambiguates same-named skills. */
  source: string;
  user_invocable: boolean;
  allowed_tools: string[];
  /** The plugin that provides the skill; `null` for one in `~/.claude/skills`. */
  plugin: string | null;
  /** What a workflow step runs: `/<command>`. Plugin skills are `<plugin>:<name>`. */
  command: string;
};

/** The user's skills, their own and their enabled plugins'. */
export type SkillInventory = {
  /** Absolute path to the user's `~/.claude/skills`. */
  root: string;
  /** Enabled plugins that provide skills. */
  plugins: string[];
  skills: Skill[];
  /** Plugin files that couldn't be read; the rest of the inventory is still listed. */
  problems: string[];
};

/** Mirrors `findings::Finding` in `src-tauri/src/runs/findings.rs`. */
export type FindingSeverity = "important" | "minor" | "nit";

export type SuggestedChange = {
  description: string;
  /** Unified diff lines, each starting with `+`, `-` or a space. */
  diff: string;
};

/** One step on the way to a bug: a line of the reviewed commit, and what happens there. */
export type TraceStep = {
  file: string;
  line: number;
  note: string;
};

export type Finding = {
  /** `${runId}:${nodeId}:${index}` */
  id: string;
  /** The workflow node (review skill) that reported this finding. */
  nodeId: string;
  skillName: string;
  severity: FindingSeverity;
  category: string;
  title: string;
  explanation: string;
  file: string;
  /** 0 when the finding applies to the whole file. */
  line: number;
  suggestedChange: SuggestedChange | null;
  /** How the problem comes about, ending where it goes wrong; empty when the finding isn't about behaviour. */
  trace: TraceStep[];
};

/** Mirrors `excerpts::Excerpt` in `src-tauri/src/runs/excerpts.rs`. */
export type CodeExcerpt = {
  file: string;
  line: number;
  /** Whether the reviewed commit has this file and line; a trace step that isn't found is left out. */
  found: boolean;
  /** Why the lines can't be shown, such as a line the file doesn't have. */
  unavailable: string | null;
  /** The number of the first entry in `lines`. */
  startLine: number;
  lines: string[];
};

/** What `start_workflow_run` runs: the steps of one workflow, in execution order. */
export type RunRequest = {
  runId: string;
  accountId: number;
  repository: string;
  pullNumber: number;
  baseRef: string;
  steps: { nodeId: string; skillName: string; kind: "transform" | "review" }[];
};

export type StepOutcome = "succeeded" | "failed" | "cancelled";

/** Mirrors `RunEvent` in `src-tauri/src/runs.rs`; `runFinished` is always last. */
export type RunEvent =
  | { type: "runStatus"; message: string }
  | { type: "checkoutReady"; worktreePath: string; headSha: string }
  | { type: "stepStarted"; nodeId: string }
  | { type: "stepSession"; nodeId: string; sessionId: string }
  | { type: "stepActivity"; nodeId: string; text: string }
  | { type: "stepFinished"; nodeId: string; status: StepOutcome; summary: string; findings: Finding[]; costUsd: number | null }
  | { type: "runFinished"; error: string | null };

/** What `start_finding_application` applies: accepted findings, in the run's checkout. */
export type ApplyRequest = {
  applicationId: string;
  repository: string;
  pullNumber: number;
  baseRef: string;
  /** The commit the run checked out; Rust refuses if the checkout moved since. */
  headSha: string;
  findings: Pick<Finding, "id" | "severity" | "title" | "explanation" | "file" | "line" | "suggestedChange" | "trace">[];
};

/** Mirrors `publish::DraftRequest` in `src-tauri/src/runs/publish.rs`. */
export type DraftRequest = {
  repository: string;
  baseRef: string;
  /** The commit the findings were reported on. */
  headSha: string;
  findings: Pick<Finding, "id" | "skillName" | "severity" | "category" | "title" | "explanation" | "file" | "line" | "suggestedChange" | "trace">[];
};

/** A review exactly as it will be posted. Mirrors `publish::ReviewDraft`. */
export type ReviewDraft = {
  commitSha: string;
  /** The review's summary; the user may edit it before publishing. */
  body: string;
  /** Findings pinned to a line of the pull request's diff. */
  comments: { findingId: string; path: string; line: number; body: string }[];
  /** Findings on lines the pull request doesn't change, written into `body` instead. */
  summaryFindingIds: string[];
};

export type PublishedReview = {
  url: string;
  findingIds: string[];
};

/** Mirrors `runs::PushRequest` in `src-tauri/src/runs.rs`. */
export type PushRequest = {
  pushId: string;
  repository: string;
  pullNumber: number;
  headRepository: string;
  headRef: string;
  /** The commit the checkout must be at; Rust refuses to push otherwise. */
  expectedSha: string;
  message: string;
};

export type PushedCommit = {
  commitSha: string;
  url: string;
};

/** Mirrors `apply::FindingResult` in `src-tauri/src/runs/apply.rs`. */
export type FindingResult = {
  findingId: string;
  addressed: boolean;
  /** What changed, or why it wasn't addressed. */
  note: string;
};

/** Mirrors `apply::ApplicationEvent`; `finished` is always last. */
export type ApplicationEvent =
  | { type: "status"; message: string }
  | { type: "session"; sessionId: string }
  | { type: "activity"; text: string }
  | {
    type: "finished";
    status: StepOutcome;
    summary: string;
    results: FindingResult[];
    /** The checkout's diff against the pull request's head; `null` if it couldn't be read. */
    changes: string | null;
    costUsd: number | null;
  };
