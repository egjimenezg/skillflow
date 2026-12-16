import type { SavedWork } from "../../lib/tauri/types";
import { restoreRun } from "../workflow-runs/restoreRun";
import type { WorkflowRun } from "../workflow-runs/types";
import type { Workflow } from "../workflows/types";
import type { RestoredWork } from "./types";

export const nothingSaved: RestoredWork = { workflows: {}, templateOrigins: {}, runs: {}, checker: null, diagramChecker: null, selectedRepositories: {} };

/** Gives the saved JSON back its types; Rust refuses a database whose format isn't this version's. */
export function restoreWork(saved: SavedWork): RestoredWork {
  const activeIds = new Set(saved.activeIds);
  const workflows = Object.entries(saved.workflows);
  return {
    workflows: Object.fromEntries(workflows.map(([key, { graph }]) => [key, graph as Workflow])),
    templateOrigins: Object.fromEntries(workflows.flatMap(([key, { templateId }]) => templateId ? [[key, templateId]] : [])),
    runs: Object.fromEntries(Object.entries(saved.runs).map(([key, { run, savedAt }]) => [key, restoreRun(run as WorkflowRun, savedAt, activeIds)])),
    checker: saved.checker,
    diagramChecker: saved.diagramChecker,
    selectedRepositories: saved.selectedRepositories,
  };
}
