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
  /** `sha` is the branch's latest commit. */
  head: { ref: string; sha: string; repo: { full_name: string } | null };
  base: { ref: string };
};

/** A skill from `~/.claude/skills`, one of the user's enabled plugins, or a skill folder they added. */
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
  /** The name of the added skill folder that provides it. */
  folder: string | null;
  /** What the skill expects as arguments (its `argument-hint`), such as `[issue-number]`. */
  argument_hint: string | null;
  /** What a workflow step runs: `/<command>`. Plugin and folder skills are `<plugin>:<name>`. */
  command: string;
};

/**
 * A folder of skills the user added besides `~/.claude/skills`. Steps load it
 * as a plugin named `name`, so its skills run as `/<name>:<skill>`.
 */
export type SkillFolder = {
  /** Absolute path. */
  path: string;
  name: string;
};

/** The user's skills, their own and their enabled plugins'. */
export type SkillInventory = {
  /** Absolute path to the user's `~/.claude/skills`. */
  root: string;
  /** Enabled plugins that provide skills. */
  plugins: string[];
  skills: Skill[];
  /** The skill folders the user added, including any that are now missing. */
  folders: SkillFolder[];
  /** Plugin files that couldn't be read and added folders that are gone; the rest of the inventory is still listed. */
  problems: string[];
};

/**
 * Mirrors `findings::Finding` in `src-tauri/src/runs/findings.rs`. Skillflow's
 * own scale, so findings from different skills sort together; critical and
 * important ones block merging.
 */
export type FindingSeverity = "critical" | "important" | "minor" | "nit";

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
  /** The skill's own word for how serious it is, as the skill wrote it, such as "Required" or "P1". */
  label: string | null;
  category: string;
  title: string;
  explanation: string;
  file: string;
  /** 0 when the finding applies to the whole file. */
  line: number;
  suggestedChange: SuggestedChange | null;
  /** How the problem comes about, ending where it goes wrong; empty when the finding isn't about behaviour. */
  trace: TraceStep[];
  /**
   * The bug explained as a diagram, for findings about behaviour. Missing from
   * findings saved before reviews reported one.
   */
  diagram?: BugDiagram | null;
};

/** A kind of box in a {@link BugDiagram}. Mirrors `bug_diagram::NodeKind`. */
export type BugDiagramNodeKind = "input" | "step" | "decision" | "state" | "failure" | "outcome";

/**
 * A diagram that explains a bug to someone who hasn't read the code: where it
 * starts, the conditions and the branch taken, the values that matter, where
 * it goes wrong and what comes of it. Mirrors `bug_diagram::BugDiagram`.
 */
export type BugDiagram = {
  nodes: {
    id: string;
    kind: BugDiagramNodeKind;
    /** A few words. */
    label: string;
    detail: string | null;
    /** Where in the code it happens, both or neither. */
    file: string | null;
    line: number | null;
  }[];
  /** `label` is the branch taken or what passes along, such as "no". */
  edges: { from: string; to: string; label: string | null }[];
};

export type VerdictDecision = "approve" | "comment" | "requestChanges";

/** A review step's call on the pull request (`findings::Verdict`). Skillflow's alone: it is never posted to GitHub. */
export type StepVerdict = {
  decision: VerdictDecision;
  reason: string;
  /** Whether the skill gave it, rather than Skillflow working it out from the findings. */
  fromSkill: boolean;
};

/** What a double-check concluded about one finding (`double_check::DoubleCheck`). */
export type DoubleCheck = {
  /** `confirmed`: the problem happens; `refuted`: the code prevents it; `unsure`: the code alone can't settle it. */
  verdict: "confirmed" | "refuted" | "unsure";
  reasoning: string;
  /** The lines that decide it, each with what it shows. */
  evidence: TraceStep[];
  /** What Claude Code reports it cost; Codex reports none. */
  costUsd: number | null;
  /** The tokens Codex reports it used; Claude Code reports a cost instead. */
  tokens: number | null;
};

export type CheckerAgent = "claude" | "codex";

/** Who double-checks a finding: an agent, one of its models and an effort (`checkers::Checker`). */
export type Checker = { agent: CheckerAgent; model: string; effort: string };

/** A model an agent offers for double-checks (`checkers::CheckerModel`). */
export type CheckerModel = {
  /** What the agent is given: an alias for Claude Code, a slug for Codex. */
  id: string;
  name: string;
  description: string | null;
  /** Lowest first. */
  efforts: string[];
  defaultEffort: string | null;
};

/** An agent that can double-check, and whether it can now (`checkers::CheckerOption`). */
export type CheckerOption = {
  agent: CheckerAgent;
  name: string;
  installed: boolean;
  /** Why it can't be used, or why its models couldn't be listed. */
  problem: string | null;
  models: CheckerModel[];
};

/** What `double_check_finding` checks (`double_check::DoubleCheckRequest`). */
export type DoubleCheckRequest = {
  /** Cancels it through `cancelWorkflowRun`. */
  checkId: string;
  repository: string;
  pullNumber: number;
  baseRef: string;
  /** The commit the review saw. */
  commit: string;
  finding: Pick<Finding, "severity" | "title" | "explanation" | "file" | "line" | "trace">;
  checker: Checker;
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
  steps: { nodeId: string; skillName: string; kind: "transform" | "review"; input?: string }[];
};

export type StepOutcome = "succeeded" | "failed" | "cancelled";

/** Mirrors `RunEvent` in `src-tauri/src/runs.rs`; `runFinished` is always last. */
/** The latest run of a pull request that finished every step (`runs::history::CompletedRun`). */
export type CompletedRun = {
  /** The commit it finished at. */
  headSha: string;
  finishedAt: string;
  startedBy: "you" | "watch";
};

/** What was pushed to a pull request since its workflow last finished (`runs::changes::ChangesSinceRun`). */
export type ChangesSinceRun = {
  ranAt: string;
  headSha: string;
  /** The branch was force-pushed, so the commit the run finished at is no longer in its history. */
  rewritten: boolean;
  /** Newest first, at most 50. */
  commits: { sha: string; author: string; authoredAt: string; subject: string }[];
  commitCount: number;
  /** `null` counts for a binary file. */
  files: { path: string; additions: number | null; deletions: number | null }[];
  diff: string;
};

/** One question a step asked (`runs::questions::StepQuestion`). */
export type StepQuestion = {
  question: string;
  /** A short label for it, such as "Scope". */
  header: string | null;
  options: { label: string; description: string | null }[];
  multiSelect: boolean;
};

export type RunEvent =
  | { type: "runStatus"; message: string }
  | { type: "checkoutReady"; worktreePath: string; headSha: string }
  | { type: "stepStarted"; nodeId: string }
  | { type: "stepSession"; nodeId: string; sessionId: string }
  | { type: "stepActivity"; nodeId: string; text: string }
  | {
    type: "stepFinished";
    nodeId: string;
    status: StepOutcome;
    summary: string;
    findings: Finding[];
    /** A review step's call on the pull request; `null` for a transform step or one that didn't finish. */
    verdict: StepVerdict | null;
    costUsd: number | null;
  }
  /** The step asked the user something; the run waits for `answerStep` or a cancel. `costUsd` is the step's cost so far. */
  | { type: "stepNeedsInput"; nodeId: string; questions: StepQuestion[]; message: string; costUsd: number | null }
  /** The user answered, and the step goes on in the same session. */
  | { type: "stepResumed"; nodeId: string }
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
  findings: Pick<Finding, "id" | "severity" | "category" | "title" | "explanation" | "file" | "line" | "suggestedChange" | "trace" | "diagram">[];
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
  /**
   * A Mermaid flowchart of each finding's trace of two steps or more. Only
   * the ones left in when publishing are posted, each above its finding's steps.
   */
  diagrams: { findingId: string; location: string; mermaid: string }[];
};

export type PublishedReview = {
  url: string;
  findingIds: string[];
  /** What the review told GitHub. */
  decision: VerdictDecision;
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

/** Mirrors `accounts::SavedAccount` in `src-tauri/src/accounts.rs`: who an account is, never a token. */
export type SavedAccount = {
  id: number;
  login: string;
  name: string | null;
  avatarUrl: string;
  connectedWith: ConnectionMethod;
};

/** A saved account after launch: connected again, or waiting for the user. */
export type RestoredAccount =
  | ({ status: "connected" } & ConnectionResponse)
  | { status: "needsReconnecting"; account: SavedAccount; reason: string };

/** Mirrors `templates::Workflow`; the same shape as `Workflow` in `src/features/workflows/types.ts`. */
export type TemplateWorkflow = {
  nodes: Record<string, {
    id: string;
    skillId: string;
    skillName: string;
    kind: "transform" | "review";
    position: { x: number; y: number };
    input?: string;
  }>;
  edges: { id: string; from: string; to: string }[];
};

/** A workflow saved under a name (`TemplateView` in `src-tauri/src/templates.rs`). */
export type WorkflowTemplate = {
  id: string;
  name: string;
  updatedAt: string;
  workflow: TemplateWorkflow;
  stepCount: number;
  /** The most one run of it can cost, at every step's budget cap. */
  worstCaseCostUsd: number;
  /** The repositories of the watches that run it. */
  usedBy: string[];
};

export type WeekDay = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";

/** `HH:MM`–`HH:MM`, both ends included, on the same day. */
export type ScheduleWindow = { start: string; end: string };

/**
 * When a watch checks, in the computer's time zone. Mirrors `watches::schedule::Schedule`.
 * `every` counts from the window's start, or from midnight without one.
 */
export type WatchSchedule =
  | { kind: "manual" }
  | { kind: "daily"; time: string; days: WeekDay[] }
  | { kind: "every"; minutes: number; window: ScheduleWindow | null; days: WeekDay[] };

/** A run a check started (`watches::StartedRun`). */
export type WatchStartedRun = {
  number: number;
  title: string;
  url: string;
  runId: string;
  state: WatchRunState;
  startedAt: string | null;
  /** Exactly as reported. */
  error: string | null;
  /** 1 for a first run at the pull request's commit, 2 for the retry after a failure. */
  attempt: number;
  /** Set when the user asked to review only the changes since this commit. */
  reviewSince: string | null;
};

/** A pull request whose watch runs failed twice at its current commit, so it waits for the user. */
export type NeedsAttention = {
  number: number;
  title: string;
  url: string;
  headSha: string;
  failures: number;
  lastFailedAt: string;
  /** Exactly as reported. */
  lastError: string;
};

export type CheckTrigger = "scheduled" | "catchUp" | "manual";

/** `needsInput`: a step asked the user something, and the run gave up its slot until they answer. */
export type WatchRunState = "queued" | "running" | "needsInput" | "succeeded" | "failed" | "cancelled";

/** A pull request the next check runs again although it already finished a workflow (`watches::PickAgain`). */
export type PickAgain = {
  number: number;
  /** Review only the changes since this commit; `null` runs the whole workflow again, as a fresh review. */
  reviewSince: string | null;
};

/** A pull request a check skipped because it already finished a workflow (`watches::AlreadyRan`). */
export type AlreadyRan = {
  number: number;
  title: string;
  url: string;
  finishedAt: string;
  startedBy: "you" | "watch";
  /** The commit that run finished at; `null` in checks saved before Skillflow recorded it. */
  ranAtSha: string | null;
  /** The pull request's head commit at the check; `null` like `ranAtSha`. */
  headSha: string | null;
};

/** Mirrors `watches::Check` in `src-tauri/src/watches.rs`. */
export type WatchCheck = {
  id: string;
  trigger: CheckTrigger;
  startedAt: string;
  /** Once every run it started has ended. */
  finishedAt: string | null;
  /** Why the check failed, exactly as GitHub, `gh` or Skillflow reported it. */
  error: string | null;
  waitingOnReview: number | null;
  started: WatchStartedRun[];
  /** Already finished a workflow, so not picked again unless asked. */
  alreadyRan: AlreadyRan[];
  notStarted: { number: number; title: string; url: string; reason: string }[];
  needsAttention: NeedsAttention[];
  leftForNextCheck: number;
  /** Whether the template this check ran has a review step. */
  templateReviews: boolean;
};

/** Mirrors `watches::WatchView` in `src-tauri/src/watches.rs`. */
export type Watch = {
  id: string;
  accountId: number;
  accountLogin: string;
  repository: string;
  enabled: boolean;
  schedule: WatchSchedule;
  templateId: string;
  batchSize: number;
  /** Pull requests to pick at the next check even though they already ran. */
  pickAgain: PickAgain[];
  lastHandledSlot: string | null;
  /** Newest first. */
  checks: WatchCheck[];
  nextCheck: string | null;
  checking: boolean;
  /** `null` once the template is deleted. */
  templateName: string | null;
  worstCaseCostUsd: number | null;
};

export type WatchesView = {
  /** How many runs all watches together keep going at once. */
  maxParallelRuns: number;
  watches: Watch[];
};

/** What `save_watch` takes: a new watch has no id. */
export type WatchDraft = {
  id: string | null;
  accountId: number;
  repository: string;
  enabled: boolean;
  schedule: WatchSchedule;
  templateId: string;
  batchSize: number;
};

/** A run a watch started (`watch-run-started`), so it shows like one started here. */
export type WatchRunStarted = {
  watchId: string;
  runId: string;
  accountId: number;
  repository: string;
  number: number;
  title: string;
  url: string;
  headSha: string;
  baseRef: string;
  templateId: string;
  templateName: string;
  workflow: TemplateWorkflow;
  steps: RunRequest["steps"];
};

/** An event of a run a watch started (`watch-run-event`). */
export type WatchRunEvent = { runId: string; pullRequest: string; event: RunEvent };

/**
 * What Skillflow kept from earlier launches (`saved_work::SavedWorkAtLaunch`).
 * Rust stores graphs and runs as the JSON it was sent, so their types belong
 * to the features that own them.
 */
export type SavedWork = {
  /** By pull request, as `owner/name#number`. */
  workflows: Record<string, { graph: unknown; templateId: string | null }>;
  /** By pull request; `savedAt` is when the run last changed. */
  runs: Record<string, { run: unknown; savedAt: string }>;
  checker: Checker | null;
  /** Who draws the diagram explaining a finding. */
  diagramChecker: Checker | null;
  /** By account id. */
  selectedRepositories: Record<string, string[]>;
  /** Runs, applications and double-checks still going: only after the window was reloaded. */
  activeIds: string[];
};
