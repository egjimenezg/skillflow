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
  head: { ref: string };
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
