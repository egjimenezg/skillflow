import type { Checker } from "../workflow-runs/types";
import type { WorkflowRunsState } from "../workflow-runs/runsReducer";
import type { WorkflowsState } from "../workflows/model/workflowsReducer";
import type { PullRequestKey } from "../workflows/types";

/** What the app starts from: the saved work, with whatever was interrupted closed. */
export type RestoredWork = {
  workflows: WorkflowsState;
  /** The template each workflow was last copied from, by id. */
  templateOrigins: Partial<Record<PullRequestKey, string>>;
  runs: WorkflowRunsState;
  checker: Checker | null;
  /** Who draws the diagram explaining a finding. */
  diagramChecker: Checker | null;
  /** By account id. */
  selectedRepositories: Record<string, string[]>;
};
