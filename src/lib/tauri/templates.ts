import { invoke } from "@tauri-apps/api/core";

import type { TemplateWorkflow, WorkflowTemplate } from "./types";

/** Saved workflow templates, by name. */
export async function listWorkflowTemplates(): Promise<WorkflowTemplate[]> {
  return invoke("list_workflow_templates");
}

/**
 * Saves a workflow as a template. Without `id` it's a new template, and a
 * name already in use is refused; with the id of an existing one, it is
 * overwritten.
 */
export async function saveWorkflowTemplate(draft: { id: string | null; name: string; workflow: TemplateWorkflow }): Promise<WorkflowTemplate> {
  return invoke("save_workflow_template", { draft });
}

/** @throws While a review watch runs the template, naming the watches. */
export async function deleteWorkflowTemplate(templateId: string): Promise<void> {
  return invoke("delete_workflow_template", { templateId });
}
