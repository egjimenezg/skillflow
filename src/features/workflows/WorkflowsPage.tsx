import { useEffect, useState } from "react";

import { commandErrorMessage } from "../../lib/tauri/github";
import type { WorkflowTemplate } from "../../lib/tauri/types";
import { relativeDate } from "../../lib/date";
import { formatCost } from "../workflow-runs/StepDetails";
import type { RunStep } from "../workflow-runs/types";
import { useWorkflowDraft } from "./hooks/useWorkflowDraft";
import { useWorkflowTemplates } from "./hooks/useWorkflowTemplates";
import { emptyWorkflow, nodeCount } from "./model/graph";
import { SkillAssignment } from "./SkillAssignment";
import type { Workflow } from "./types";
import { WorkflowEditor } from "./WorkflowEditor";

type Selection = { kind: "new" } | { kind: "saved"; id: string } | null;

/** A saved workflow has no runs, so the graph shows no step results. */
const noRunSteps = new Map<string, RunStep>();

function skills(count: number) {
  return `${count} skill${count === 1 ? "" : "s"}`;
}

/**
 * Saved workflows (templates), made and edited without a pull request. A pull
 * request copies one into its own workflow with "Use template", and a review
 * watch runs one on a schedule.
 */
export function WorkflowsPage({ onSchedule }: {
  /** Opens a new review watch that runs this template. */
  onSchedule: (templateId: string) => void;
}) {
  const { templates, error: loadError, save, remove } = useWorkflowTemplates();
  const [selection, setSelection] = useState<Selection>(null);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [pendingSelection, setPendingSelection] = useState<Selection | undefined>(undefined);
  // Raised by "Discard changes", so the editor starts again from what is saved.
  const [revision, setRevision] = useState(0);

  const selected = selection?.kind === "saved" ? templates.find((template) => template.id === selection.id) ?? null : null;

  function select(next: Selection) {
    if (hasUnsavedChanges) {
      setPendingSelection(next);
      return;
    }
    show(next);
  }

  function show(next: Selection) {
    setPendingSelection(undefined);
    setHasUnsavedChanges(false);
    setSelection(next);
    setRevision((current) => current + 1);
  }

  return (
    <section className="workflows-page" aria-label="Saved workflows">
      <div className="watches-toolbar">
        <div><p>Build a workflow once, then use it as a template in any pull request, or run it on a schedule with a review watch.</p></div>
        <button className="load-button small" disabled={selection?.kind === "new"} onClick={() => select({ kind: "new" })} type="button">New workflow</button>
      </div>
      {loadError && <div className="error-message" role="alert">{loadError}</div>}

      {pendingSelection !== undefined && (
        <div className="branch-notice" role="alert">
          This workflow has unsaved changes.
          <button className="link-button" onClick={() => show(pendingSelection)} type="button">Discard them</button>
          <button className="link-button" onClick={() => setPendingSelection(undefined)} type="button">Keep editing</button>
        </div>
      )}

      {templates.length > 0 && (
        <div className="panel saved-workflow-list" role="list">
          {templates.map((template) => (
            <button
              aria-pressed={selected?.id === template.id}
              className={`saved-workflow-row ${selected?.id === template.id ? "selected" : ""}`}
              key={template.id}
              onClick={() => select({ kind: "saved", id: template.id })}
              role="listitem"
              type="button"
            >
              <strong>{template.name}</strong>
              <small>{skills(template.stepCount)} · updated {relativeDate(template.updatedAt)}</small>
              {template.usedBy.length > 0 && (
                <span className="workflow-badge" title={`Run by the watches on ${template.usedBy.join(", ")}`}>
                  {template.usedBy.length} watch{template.usedBy.length === 1 ? "" : "es"}
                </span>
              )}
            </button>
          ))}
        </div>
      )}

      {selection === null && !templates.length && (
        <div className="empty-state">
          <h2>No saved workflows yet</h2>
          <p>Create a workflow from your skills. Pull requests can then use it as a template, and review watches can run it on a schedule.</p>
        </div>
      )}

      {(selection?.kind === "new" || selected) && (
        <SavedWorkflowEditor
          key={`${selected?.id ?? "new"}:${selected?.updatedAt ?? ""}:${revision}`}
          onChangesKnown={setHasUnsavedChanges}
          onDeleted={() => show(null)}
          onDiscard={() => show(selected ? selection : null)}
          onSaved={(saved) => show({ kind: "saved", id: saved.id })}
          onSchedule={onSchedule}
          remove={remove}
          save={save}
          template={selected}
        />
      )}
    </section>
  );
}

function SavedWorkflowEditor({ template, save, remove, onSaved, onDeleted, onDiscard, onSchedule, onChangesKnown }: {
  /** `null` for a workflow that isn't saved yet. */
  template: WorkflowTemplate | null;
  save: (name: string, workflow: Workflow, overwriteId: string | null) => Promise<WorkflowTemplate>;
  remove: (templateId: string) => Promise<void>;
  onSaved: (template: WorkflowTemplate) => void;
  onDeleted: () => void;
  onDiscard: () => void;
  onSchedule: (templateId: string) => void;
  /** Told whether the editor holds changes that aren't saved. */
  onChangesKnown: (hasUnsavedChanges: boolean) => void;
}) {
  const { workflow, changed, actions } = useWorkflowDraft((template?.workflow as Workflow | undefined) ?? emptyWorkflow);
  const [name, setName] = useState(template?.name ?? "");
  const [tab, setTab] = useState<"steps" | "graph">("steps");
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const stepCount = nodeCount(workflow);
  const renamed = name.trim() !== (template?.name ?? "");
  const unsaved = changed || renamed;

  useEffect(() => onChangesKnown(unsaved), [onChangesKnown, unsaved]);

  async function act(action: () => Promise<void>, fallback: string) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (reason) {
      setError(commandErrorMessage(reason, fallback));
    } finally {
      setBusy(false);
    }
  }

  const saveTitle = !name.trim()
    ? "Name the workflow first."
    : !stepCount
      ? "Add at least one skill first."
      : undefined;

  return (
    <div className="workspace saved-workflow-editor">
      <header className="workspace-header saved-workflow-header">
        <div className="workspace-title">
          <label className="inspector-label" htmlFor="saved-workflow-name">Name</label>
          <input
            id="saved-workflow-name"
            maxLength={80}
            onChange={(event) => setName(event.target.value)}
            placeholder="Workflow name"
            value={name}
          />
          <p>
            {skills(stepCount)}
            {template && <> · {formatCost(template.worstCaseCostUsd)} at most per run</>}
            {template?.usedBy.length ? <> · run by the watch{template.usedBy.length === 1 ? "" : "es"} on {template.usedBy.join(", ")}</> : null}
          </p>
        </div>
        <div className="workspace-actions">
          {unsaved && (
            <button className="link-button" disabled={busy} onClick={onDiscard} type="button">{template ? "Discard changes" : "Discard"}</button>
          )}
          <button
            className="load-button"
            disabled={busy || !unsaved || Boolean(saveTitle)}
            onClick={() => act(async () => onSaved(await save(name, workflow, template?.id ?? null)), "The workflow couldn't be saved.")}
            title={saveTitle}
            type="button"
          >
            {template ? "Save changes" : "Save workflow"}
          </button>
          {template && (
            <button
              className="select-all-button"
              disabled={busy || unsaved}
              onClick={() => onSchedule(template.id)}
              title={unsaved ? "Save the workflow first: a watch runs the saved version." : "Create a review watch that runs this workflow on a schedule."}
              type="button"
            >
              Schedule…
            </button>
          )}
        </div>
      </header>

      <div className="workspace-tabs filter-tabs" role="tablist" aria-label="Workflow sections">
        <button aria-selected={tab === "steps"} className={tab === "steps" ? "selected" : ""} onClick={() => setTab("steps")} role="tab" type="button">Skills<span>{stepCount}</span></button>
        <button aria-selected={tab === "graph"} className={tab === "graph" ? "selected" : ""} onClick={() => setTab("graph")} role="tab" type="button">Workflow</button>
      </div>

      {error && <div className="error-message" role="alert">{error}</div>}
      {tab === "steps" && <SkillAssignment actions={actions} onOpenGraph={() => setTab("graph")} workflow={workflow} />}
      {tab === "graph" && <WorkflowEditor actions={actions} stepsByNode={noRunSteps} workflow={workflow} />}

      {template && (
        <div className="saved-workflow-footer">
          <button
            className="link-button danger"
            disabled={busy}
            onClick={() => {
              if (!confirmingDelete) {
                setConfirmingDelete(true);
                return;
              }
              void act(async () => {
                await remove(template.id);
                onDeleted();
              }, "The workflow couldn't be deleted.");
            }}
            type="button"
          >
            {confirmingDelete ? `Delete “${template.name}” for good?` : "Delete workflow"}
          </button>
          {confirmingDelete && <button className="link-button" onClick={() => setConfirmingDelete(false)} type="button">Keep it</button>}
        </div>
      )}
    </div>
  );
}
