import { useState } from "react";

import { commandErrorMessage } from "../../lib/tauri/github";
import { saveWatch } from "../../lib/tauri/watches";
import type { ConnectedAccount } from "../accounts/types";
import { formatCost } from "../workflow-runs/StepDetails";
import { useWorkflowTemplates } from "../workflows/hooks/useWorkflowTemplates";
import type { Watch, WatchDraft, WeekDay } from "./types";
import { weekDays } from "./watchSummaries";

const workdays: WeekDay[] = ["mon", "tue", "wed", "thu", "fri"];

function draftOf(watch: Watch | null, accounts: ConnectedAccount[]): WatchDraft {
  if (watch) {
    const { id, accountId, repository, enabled, schedule, templateId, batchSize } = watch;
    return { id, accountId, repository, enabled, schedule, templateId, batchSize };
  }
  return {
    id: null,
    accountId: accounts[0]?.id ?? 0,
    repository: "",
    enabled: true,
    schedule: { time: "09:00", days: workdays },
    templateId: "",
    batchSize: 3,
  };
}

/** Creates a review watch, or changes `watch`. A new or changed schedule starts from now. */
export function WatchEditor({ watch, accounts, onDone }: {
  watch: Watch | null;
  /** Connected accounts. A watch's own account stays selectable while it isn't connected. */
  accounts: ConnectedAccount[];
  onDone: () => void;
}) {
  const { templates, error: templatesError } = useWorkflowTemplates();
  const [draft, setDraft] = useState(() => draftOf(watch, accounts));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const account = accounts.find((each) => each.id === draft.accountId) ?? null;
  const repositoryNames = (account?.repositories ?? []).map((repository) => repository.full_name).sort((a, b) => a.localeCompare(b));
  const template = templates.find((each) => each.id === draft.templateId) ?? null;
  const update = (change: Partial<WatchDraft>) => setDraft((current) => ({ ...current, ...change }));

  function toggleDay(day: WeekDay) {
    const days = draft.schedule.days.includes(day)
      ? draft.schedule.days.filter((each) => each !== day)
      : weekDays.map((each) => each.value).filter((each) => each === day || draft.schedule.days.includes(each));
    update({ schedule: { ...draft.schedule, days } });
  }

  async function save() {
    setSaving(true);
    setError("");
    try {
      await saveWatch({ ...draft, repository: draft.repository.trim() });
      onDone();
    } catch (reason) {
      setError(commandErrorMessage(reason, "The watch couldn't be saved."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="panel watch-editor" aria-labelledby="watch-editor-title">
      <div className="panel-header">
        <div>
          <h3 id="watch-editor-title">{watch ? `Edit the watch on ${watch.repository}` : "New review watch"}</h3>
          <p>Finds open pull requests waiting on your review, directly or through a team, and runs a template on the oldest requests first. It never comments or pushes.</p>
        </div>
      </div>
      <div className="watch-form">
        <label>
          <span className="inspector-label">Account</span>
          <select onChange={(event) => update({ accountId: Number(event.target.value), repository: "" })} value={draft.accountId}>
            {!accounts.length && <option value={0}>Connect a GitHub account first</option>}
            {watch && !account && <option value={watch.accountId}>@{watch.accountLogin} (needs reconnecting)</option>}
            {accounts.map((each) => <option key={each.id} value={each.id}>@{each.login}</option>)}
          </select>
        </label>
        <label>
          <span className="inspector-label">Repository</span>
          <input list="watch-repositories" onChange={(event) => update({ repository: event.target.value })} placeholder="owner/name" value={draft.repository} />
          <datalist id="watch-repositories">{repositoryNames.map((name) => <option key={name} value={name} />)}</datalist>
        </label>
        <label>
          <span className="inspector-label">Time</span>
          <input onChange={(event) => update({ schedule: { ...draft.schedule, time: event.target.value } })} type="time" value={draft.schedule.time} />
        </label>
        <div>
          <span className="inspector-label">Days</span>
          <div className="kind-toggle day-toggle" role="group" aria-label="Days of the week">
            {weekDays.map((day) => (
              <button aria-pressed={draft.schedule.days.includes(day.value)} className={draft.schedule.days.includes(day.value) ? "selected" : ""} key={day.value} onClick={() => toggleDay(day.value)} type="button">{day.label}</button>
            ))}
          </div>
          {!draft.schedule.days.length && <small className="field-note">No days: it only checks when you press Check now.</small>}
        </div>
        <label>
          <span className="inspector-label">Workflow template</span>
          <select onChange={(event) => update({ templateId: event.target.value })} value={draft.templateId}>
            <option value="">{templates.length ? "Choose a template…" : "Save a workflow as a template first"}</option>
            {watch && !template && watch.templateId && <option value={watch.templateId}>(deleted template)</option>}
            {templates.map((each) => <option key={each.id} value={each.id}>{each.name} · {each.stepCount} skill{each.stepCount === 1 ? "" : "s"}</option>)}
          </select>
        </label>
        <label>
          <span className="inspector-label">Batch size</span>
          <input max={50} min={1} onChange={(event) => update({ batchSize: Number(event.target.value) })} type="number" value={draft.batchSize} />
          <small className="field-note">
            The most pull requests one check starts; the rest wait for the next check.
            {template && <> At most {formatCost(template.worstCaseCostUsd * draft.batchSize)} per check, at every step&rsquo;s budget cap.</>}
          </small>
        </label>
        <label className="watch-enabled">
          <input checked={draft.enabled} onChange={(event) => update({ enabled: event.target.checked })} type="checkbox" />
          <span>On</span>
        </label>
      </div>
      {(error || templatesError) && <div className="error-message watch-form-error" role="alert">{error || templatesError}</div>}
      <div className="watch-form-actions">
        <button className="select-all-button" onClick={onDone} type="button">Cancel</button>
        <button className="load-button small" disabled={saving || !draft.accountId || !draft.repository.trim() || !draft.templateId} onClick={save} type="button">
          {saving ? <><span className="spinner" />Saving…</> : watch ? "Save watch" : "Create watch"}
        </button>
      </div>
    </section>
  );
}
