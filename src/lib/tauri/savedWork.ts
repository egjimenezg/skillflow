import { invoke } from "@tauri-apps/api/core";

import type { Checker, SavedWork } from "./types";

/**
 * Everything kept from earlier launches.
 * @throws Why the database can't be read. Saves are then refused with the
 * same reason, so nothing in it is overwritten.
 */
export function readSavedWork(): Promise<SavedWork> {
  return invoke("read_saved_work");
}

/** Saves a pull request's workflow, or forgets it when it has no steps. */
export function savePullRequestWorkflow(pullRequest: string, graph: object, templateId: string | null): Promise<void> {
  return invoke("save_pull_request_workflow", { pullRequest, graph, templateId });
}

/** Saves a pull request's latest run in place of the one before it. */
export function saveWorkflowRun(pullRequest: string, run: object): Promise<void> {
  return invoke("save_workflow_run", { pullRequest, run });
}

/** What an agent choice is for; each is remembered on its own (`saved_work::ChoiceFor`). */
export type ChoiceFor = "doubleCheck" | "diagram";

export function saveCheckerChoice(checker: Checker, purpose: ChoiceFor): Promise<void> {
  return invoke("save_checker_choice", { checker, purpose });
}

export function saveSelectedRepositories(accountId: number, repositories: string[]): Promise<void> {
  return invoke("save_selected_repositories", { accountId, repositories });
}
