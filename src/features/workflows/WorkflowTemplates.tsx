import { useState } from "react";

import { commandErrorMessage } from "../../lib/tauri/github";
import { useWorkflowTemplates } from "./hooks/useWorkflowTemplates";
import { nodeCount } from "./model/graph";
import type { Workflow } from "./types";

/**
 * Saves a pull request's workflow as a template, or replaces it with a copy
 * of one. A template and the workflows made from it stay separate: editing
 * one never changes the other.
 */
export function WorkflowTemplates({ workflow, onUse }: { workflow: Workflow; onUse: (workflow: Workflow) => void }) {
  const { templates, error: loadError, save, remove } = useWorkflowTemplates();
  const [chosenId, setChosenId] = useState("");
  const [confirmingReplace, setConfirmingReplace] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const chosen = templates.find((template) => template.id === chosenId) ?? null;
  const sameName = templates.find((template) => template.name.toLowerCase() === name.trim().toLowerCase()) ?? null;
  const hasSteps = nodeCount(workflow) > 0;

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
    }
  }

  function use() {
    if (!chosen) return;
    if (hasSteps && !confirmingReplace) {
      setConfirmingReplace(true);
      return;
    }
    onUse(chosen.workflow as Workflow);
    setConfirmingReplace(false);
    setMessage(`Copied “${chosen.name}” into this pull request's workflow.`);
  }

  return (
    <section className="panel workflow-templates" aria-label="Workflow templates">
      <div className="template-row">
        <label className="inspector-label" htmlFor="template-choice">Template</label>
        <select
          id="template-choice"
          onChange={(event) => { setChosenId(event.target.value); setConfirmingReplace(false); }}
          value={chosenId}
        >
          <option value="">{templates.length ? "Choose a template…" : "No templates saved yet"}</option>
          {templates.map((template) => (
            <option key={template.id} value={template.id}>{template.name} · {template.stepCount} skill{template.stepCount === 1 ? "" : "s"}</option>
          ))}
        </select>
        <button className="select-all-button" disabled={!chosen || busy} onClick={use} type="button">
          {confirmingReplace ? "Replace this workflow?" : "Use template"}
        </button>
        {chosen && (
          <button
            className="link-button"
            disabled={busy}
            onClick={() => act(async () => { await remove(chosen.id); setChosenId(""); return `Deleted “${chosen.name}”.`; })}
            type="button"
          >
            Delete
          </button>
        )}
      </div>
      <div className="template-row">
        <label className="inspector-label" htmlFor="template-name">Save as</label>
        <input id="template-name" maxLength={80} onChange={(event) => setName(event.target.value)} placeholder="Template name" value={name} />
        <button
          className="select-all-button"
          disabled={!hasSteps || !name.trim() || busy}
          onClick={() => act(async () => {
            const saved = await save(name, workflow, sameName?.id ?? null);
            setName("");
            return `Saved “${saved.name}”.`;
          })}
          title={hasSteps ? undefined : "Add skills to the workflow first."}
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
