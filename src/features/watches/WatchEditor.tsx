import { useState } from "react";

import { commandErrorMessage } from "../../lib/tauri/github";
import { saveWatch } from "../../lib/tauri/watches";
import type { ConnectedAccount } from "../accounts/types";
import { RepositoryPicker } from "../repositories/RepositoryPicker";
import { formatCost } from "../workflow-runs/StepDetails";
import { useWorkflowTemplates } from "../workflows/hooks/useWorkflowTemplates";
import {
  dailyCeiling, defaultWindow, intervalLabel, intervalPresets, MAX_INTERVAL_MINUTES, MIN_INTERVAL_MINUTES, weekDays, workdays,
} from "./model/schedules";
import type { ScheduleWindow, Watch, WatchDraft, WatchSchedule, WeekDay } from "./types";

type DailyDraft = { time: string; days: WeekDay[] };
type IntervalDraft = { minutes: number; window: ScheduleWindow | null; days: WeekDay[] };

const scheduleKinds: { value: WatchSchedule["kind"]; label: string }[] = [
  { value: "daily", label: "Daily at a time" },
  { value: "every", label: "Every…" },
  { value: "manual", label: "Only when I press Check now" },
];

function draftOf(watch: Watch | null, accounts: ConnectedAccount[], templateId: string): WatchDraft {
  if (watch) {
    const { id, accountId, repository, enabled, schedule, templateId, batchSize } = watch;
    return { id, accountId, repository, enabled, schedule, templateId, batchSize };
  }
  return {
    id: null,
    accountId: accounts[0]?.id ?? 0,
    repository: "",
    enabled: true,
    schedule: { kind: "daily", time: "09:00", days: workdays },
    templateId,
    batchSize: 3,
  };
}

/** Creates a review watch, or changes `watch`. A new or changed schedule starts from now. */
export function WatchEditor({ watch, accounts, initialTemplateId = "", onDone }: {
  watch: Watch | null;
  /** The template a new watch starts with, such as one scheduled from the Workflows view. */
  initialTemplateId?: string;
  /** Connected accounts. A watch's own account stays selectable while it isn't connected. */
  accounts: ConnectedAccount[];
  onDone: () => void;
}) {
  const { templates, error: templatesError } = useWorkflowTemplates();
  const [draft, setDraft] = useState(() => draftOf(watch, accounts, initialTemplateId));
  // One draft per kind of schedule, so switching kinds and back loses nothing.
  const [kind, setKind] = useState<WatchSchedule["kind"]>(draft.schedule.kind);
  const [daily, setDaily] = useState<DailyDraft>(() =>
    draft.schedule.kind === "daily" ? { time: draft.schedule.time, days: draft.schedule.days } : { time: "09:00", days: workdays });
  const [interval, setIntervalDraft] = useState<IntervalDraft>(() =>
    draft.schedule.kind === "every"
      ? { minutes: draft.schedule.minutes, window: draft.schedule.window, days: draft.schedule.days }
      : { minutes: 30, window: { ...defaultWindow }, days: workdays });
  const [customInterval, setCustomInterval] = useState(() => !intervalPresets.includes(interval.minutes));
  const [lastWindow, setLastWindow] = useState<ScheduleWindow>(() => interval.window ?? { ...defaultWindow });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const account = accounts.find((each) => each.id === draft.accountId) ?? null;
  const template = templates.find((each) => each.id === draft.templateId) ?? null;
  const update = (change: Partial<WatchDraft>) => setDraft((current) => ({ ...current, ...change }));
  const schedule: WatchSchedule = kind === "manual" ? { kind } : kind === "daily" ? { kind, ...daily } : { kind, ...interval };
  const ceiling = dailyCeiling(schedule, draft.batchSize, template?.worstCaseCostUsd ?? 0);
  const updateInterval = (change: Partial<IntervalDraft>) => setIntervalDraft((current) => ({ ...current, ...change }));

  function updateWindow(change: Partial<ScheduleWindow>) {
    const nextWindow = { ...lastWindow, ...change };
    setLastWindow(nextWindow);
    updateInterval({ window: nextWindow });
  }

  async function save() {
    setSaving(true);
    setError("");
    try {
      await saveWatch({ ...draft, schedule });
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
        <div className="watch-repository">
          <span className="inspector-label">Repository</span>
          <RepositoryPicker
            onSelect={(repository) => update({ repository })}
            repositories={account?.repositories ?? []}
            selected={draft.repository}
            unavailableMessage={account ? null : watch
              ? `Reconnect @${watch.accountLogin} to choose from its repositories.`
              : "Connect a GitHub account to choose from its repositories."}
          />
        </div>
        <fieldset className="watch-schedule">
          <legend className="inspector-label">How often</legend>
          <div className="kind-toggle schedule-kinds" role="radiogroup" aria-label="How often">
            {scheduleKinds.map((option) => (
              <button aria-checked={kind === option.value} className={kind === option.value ? "selected" : ""} key={option.value} onClick={() => setKind(option.value)} role="radio" type="button">
                {option.label}
              </button>
            ))}
          </div>

          {kind === "daily" && (
            <div className="schedule-fields">
              <label>
                <span className="inspector-label">Time</span>
                <input onChange={(event) => setDaily({ ...daily, time: event.target.value })} type="time" value={daily.time} />
              </label>
              <DayToggles days={daily.days} onChange={(days) => setDaily({ ...daily, days })} />
            </div>
          )}

          {kind === "every" && (
            <div className="schedule-fields">
              <label>
                <span className="inspector-label">Every</span>
                <select
                  onChange={(event) => {
                    const custom = event.target.value === "custom";
                    setCustomInterval(custom);
                    if (!custom) updateInterval({ minutes: Number(event.target.value) });
                  }}
                  value={customInterval ? "custom" : interval.minutes}
                >
                  {intervalPresets.map((minutes) => <option key={minutes} value={minutes}>{intervalLabel(minutes) === "hour" ? "1 hour" : intervalLabel(minutes)}</option>)}
                  <option value="custom">Custom…</option>
                </select>
              </label>
              {customInterval && (
                <label>
                  <span className="inspector-label">Minutes</span>
                  <input
                    max={MAX_INTERVAL_MINUTES}
                    min={MIN_INTERVAL_MINUTES}
                    onChange={(event) => updateInterval({ minutes: Number(event.target.value) })}
                    type="number"
                    value={interval.minutes}
                  />
                  <small className="field-note">At least {MIN_INTERVAL_MINUTES}, at most {MAX_INTERVAL_MINUTES}.</small>
                </label>
              )}
              <div className="schedule-window">
                <label className="watch-enabled">
                  <input checked={interval.window !== null} onChange={(event) => updateInterval({ window: event.target.checked ? lastWindow : null })} type="checkbox" />
                  <span>Only between</span>
                </label>
                <input aria-label="From" disabled={!interval.window} onChange={(event) => updateWindow({ start: event.target.value })} type="time" value={lastWindow.start} />
                <span>and</span>
                <input aria-label="To" disabled={!interval.window} onChange={(event) => updateWindow({ end: event.target.value })} type="time" value={lastWindow.end} />
              </div>
              <DayToggles days={interval.days} onChange={(days) => updateInterval({ days })} />
              <small className="field-note">
                Checks line up with the clock from {interval.window ? interval.window.start : "midnight"}: {interval.window ? `${interval.window.start}, then every ${intervalLabel(interval.minutes)}` : `every ${intervalLabel(interval.minutes)} from 00:00`}.
              </small>
            </div>
          )}

          {kind === "manual" && <small className="field-note">It never checks by itself. Use Check now on its card.</small>}

          {kind !== "manual" && (
            <p className="schedule-cost">
              Up to {ceiling.checks} check{ceiling.checks === 1 ? "" : "s"} a day → up to {ceiling.runs} run{ceiling.runs === 1 ? "" : "s"} a day (batch of {draft.batchSize}).
              {template && <> At most {formatCost(ceiling.costUsd)} a day, at every step&rsquo;s budget cap.</>}
              {" "}Pull requests that already ran are skipped, so most checks start fewer.
            </p>
          )}
        </fieldset>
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
        <button className="load-button small" disabled={saving || !draft.accountId || !draft.repository || !draft.templateId} onClick={save} type="button">
          {saving ? <><span className="spinner" />Saving…</> : watch ? "Save watch" : "Create watch"}
        </button>
      </div>
    </section>
  );
}

/** The days a schedule checks on, as toggles in week order. */
function DayToggles({ days, onChange }: { days: WeekDay[]; onChange: (days: WeekDay[]) => void }) {
  function toggle(day: WeekDay) {
    onChange(days.includes(day)
      ? days.filter((each) => each !== day)
      : weekDays.map((each) => each.value).filter((each) => each === day || days.includes(each)));
  }
  return (
    <div>
      <span className="inspector-label">Days</span>
      <div className="kind-toggle day-toggle" role="group" aria-label="Days of the week">
        {weekDays.map((day) => (
          <button aria-pressed={days.includes(day.value)} className={days.includes(day.value) ? "selected" : ""} key={day.value} onClick={() => toggle(day.value)} type="button">{day.label}</button>
        ))}
      </div>
      {!days.length && <small className="field-note">Choose at least one day.</small>}
    </div>
  );
}
