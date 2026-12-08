import { useState } from "react";

import { commandErrorMessage } from "../../lib/tauri/github";
import type { WorkflowTemplate } from "../../lib/tauri/types";
import { useWorkflowTemplates } from "./hooks/useWorkflowTemplates";
import { nodeCount } from "./model/graph";
import type { Workflow } from "./types";

function skills(count: number) {
  return `${count} skill${count === 1 ? "" : "s"}`;
}

/** "Used by the watch on octo/app: its next check runs the updated version." */
function usedByNote(template: WorkflowTemplate) {
  if (!template.usedBy.length) return null;
  const watches = template.usedBy.length === 1
    ? `the watch on ${template.usedBy[0]}`
    : `the watches on ${template.usedBy.join(", ")}`;
  return `Used by ${watches}: ${template.usedBy.length === 1 ? "its" : "their"} next check runs the latest version.`;
}

/**
 * Copies a template into a pull request's workflow, updates a template from
 * the workflow, renames or deletes one, or saves the workflow as a new one.
 * A template and the workflows copied from it stay separate: a change to one
 * reaches the other only through "Use template" or "Update".
 */
export function WorkflowTemplates({ workflow, sourceTemplateId, onUse, onSaved }: {
  workflow: Workflow;
  /** The template this workflow was copied from or saved as, if it was. */
  sourceTemplateId: string | null;
  onUse: (workflow: Workflow, templateId: string) => void;
  /** Called with a template the workflow was just saved as. */
  onSaved: (templateId: string) => void;
}) {
  const { templates, error: loadError, save, remove } = useWorkflowTemplates();
  const [chosenId, setChosenId] = useState(sourceTemplateId ?? "");
  const [confirming, setConfirming] = useState<"use" | "update" | null>(null);
  const [newName, setNewName] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const chosen = templates.find((template) => template.id === chosenId) ?? null;
  const sameName = templates.find((template) => template.name.toLowerCase() === name.trim().toLowerCase()) ?? null;
  const stepCount = nodeCount(workflow);

  async function act(action: () => Promise<string>) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      setMessage(await action());
    } catch (reason) {
      setError(commandErrorMessage(reason, "The template couldn't be saved."));
    } finally {
      setBusy(false);
      setConfirming(null);
    }
  }

  function choose(templateId: string) {
    setChosenId(templateId);
    setConfirming(null);
    setNewName(null);
  }

  function use() {
    if (!chosen) return;
    if (stepCount > 0 && confirming !== "use") {
      setConfirming("use");
      return;
    }
    onUse(chosen.workflow as Workflow, chosen.id);
    setConfirming(null);
    setMessage(`Copied “${chosen.name}” into this pull request's workflow.`);
  }

  function update() {
    if (!chosen) return;
    if (confirming !== "update") {
      setConfirming("update");
      return;
    }
    void act(async () => {
      await save(chosen.name, workflow, chosen.id);
      onSaved(chosen.id);
      return `Updated “${chosen.name}” with this workflow's ${skills(stepCount)}.`;
    });
  }

  function rename() {
    if (!chosen || newName === null) return;
    void act(async () => {
      const saved = await save(newName, chosen.workflow as Workflow, chosen.id);
      setNewName(null);
      return `Renamed “${chosen.name}” to “${saved.name}”.`;
    });
  }

  return (
    <section className="panel workflow-templates" aria-label="Workflow templates">
      <div className="template-row">
        <label className="inspector-label" htmlFor="template-choice">Template</label>
        {newName === null ? (
          <select id="template-choice" onChange={(event) => choose(event.target.value)} value={chosenId}>
            <option value="">{templates.length ? "Choose a template…" : "No templates saved yet"}</option>
            {templates.map((template) => (
              <option key={template.id} value={template.id}>
                {template.name} · {skills(template.stepCount)}{template.id === sourceTemplateId ? " · this workflow's" : ""}
              </option>
            ))}
          </select>
        ) : (
          <input
            aria-label="New name"
            autoFocus
            id="template-choice"
            maxLength={80}
            onChange={(event) => setNewName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") rename();
              if (event.key === "Escape") setNewName(null);
            }}
            value={newName}
          />
        )}
        {chosen && newName === null && (
          <>
            <button className="select-all-button" disabled={busy} onClick={use} type="button">
              {confirming === "use" ? "Replace this workflow?" : "Use template"}
            </button>
            <button
              className="select-all-button"
              disabled={busy || stepCount === 0}
              onClick={update}
              title={stepCount ? `Replaces the template's steps with this workflow's.` : "Add skills to the workflow first."}
              type="button"
            >
              {confirming === "update"
                ? `Replace its ${skills(chosen.stepCount)} with this workflow's ${stepCount}?`
                : `Update “${chosen.name}”`}
            </button>
            <button className="link-button" disabled={busy} onClick={() => setNewName(chosen.name)} type="button">Rename</button>
            <button
              className="link-button"
              disabled={busy}
              onClick={() => act(async () => { await remove(chosen.id); choose(""); return `Deleted “${chosen.name}”.`; })}
              type="button"
            >
              Delete
            </button>
          </>
        )}
        {chosen && newName !== null && (
          <>
            <button className="select-all-button" disabled={busy || !newName.trim()} onClick={rename} type="button">Rename</button>
            <button className="link-button" onClick={() => setNewName(null)} type="button">Cancel</button>
          </>
        )}
      </div>
      {chosen && usedByNote(chosen) && <p className="field-note template-used-by">{usedByNote(chosen)}</p>}
      <div className="template-row">
        <label className="inspector-label" htmlFor="template-name">Save as</label>
        <input id="template-name" maxLength={80} onChange={(event) => setName(event.target.value)} placeholder="Template name" value={name} />
        <button
          className="select-all-button"
          disabled={!stepCount || !name.trim() || busy}
          onClick={() => act(async () => {
            const saved = await save(name, workflow, sameName?.id ?? null);
            setName("");
            setChosenId(saved.id);
            onSaved(saved.id);
            return `Saved “${saved.name}”.`;
          })}
          title={stepCount ? undefined : "Add skills to the workflow first."}
          type="button"
        >
          {sameName ? `Overwrite “${sameName.name}”` : "Save as template"}
        </button>
      </div>
      {(error || loadError) && <div className="error-message" role="alert">{error || loadError}</div>}
      {message && <p className="application-note">{message}</p>}
    </section>
  );
}
