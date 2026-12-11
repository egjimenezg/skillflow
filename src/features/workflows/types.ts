/**
 * The workflow a user configures for one pull request.
 *
 * A workflow is a directed acyclic graph: nodes are skills, and an edge
 * `from → to` means "`to` runs after `from` has finished". Execution order is
 * never stored; it is derived from the edges (see `executionStages`). Today the
 * stages are run one after another, and a stage with several nodes is the
 * place where parallel execution can be added later.
 *
 * Every field is plain, serializable data with string ids so the same shape can
 * later be persisted and executed by the Rust backend.
 */

/** Identifies a pull request across accounts and reloads: `owner/repo#123`. */
export type PullRequestKey = `${string}/${string}#${number}`;

/**
 * `review` skills report findings for the user to triage; `transform` skills
 * change the pull request (refactor, fix, format) and report a summary.
 */
export type SkillKind = "transform" | "review";

export type CanvasPosition = { x: number; y: number };

export type WorkflowNode = {
  /** Unique per node; the same skill may appear in a workflow more than once. */
  id: string;
  /** `Skill.id` — the absolute path to the skill's SKILL.md. */
  skillId: string;
  /**
   * The skill's `command` (`<plugin>:<name>` for a plugin's skill): what the
   * step runs, and kept so the node stays readable if the skill disappears.
   */
  skillName: string;
  kind: SkillKind;
  position: CanvasPosition;
  /**
   * What the step gives its skill ahead of time: it runs as
   * `/<skillName> <input>`, and the skill reads it as its arguments.
   */
  input?: string;
};

export type WorkflowEdge = {
  /** Always `${from}->${to}`: an edge is identified by the pair it joins. */
  id: string;
  from: string;
  to: string;
};

export type Workflow = {
  nodes: Record<string, WorkflowNode>;
  edges: WorkflowEdge[];
};
