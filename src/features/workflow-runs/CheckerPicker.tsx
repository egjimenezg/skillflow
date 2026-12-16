import { changeChecker, usableAgents } from "./checker";
import type { Checker, CheckerOption } from "./types";

/**
 * Agent, model and effort, then the button that starts what they're for: a
 * double-check or a drawing. Agents that can't be used are listed with why.
 * @param blocker - Why it can't start now, shown on the button in place of `startHint`.
 * @param startHint - What starting does and costs, shown on the button.
 */
export function CheckerPicker({ agents, checker, error, blocker, label, startHint, onChange, onReload, onStart }: {
  agents: CheckerOption[] | null;
  checker: Checker | null;
  error: string;
  blocker: string | null;
  label: string;
  startHint: string;
  onChange: (checker: Checker) => void;
  onReload: () => void;
  onStart: () => void;
}) {
  if (error) {
    return <p className="excerpt-unavailable">{error} <button className="link-button" onClick={onReload} type="button">Try again</button></p>;
  }
  if (!agents) return <p className="excerpt-unavailable"><span className="spinner dark" />Looking for Claude Code and Codex…</p>;
  if (!checker) {
    return (
      <div className="checker-missing">
        {agents.map((option) => <p className="excerpt-unavailable" key={option.agent}>{option.name}: {option.problem ?? "it offers no models."}</p>)}
        <button className="link-button" onClick={onReload} type="button">Look again</button>
      </div>
    );
  }

  const option = agents.find((candidate) => candidate.agent === checker.agent);
  const model = option?.models.find((candidate) => candidate.id === checker.model);
  const change = (part: Partial<Checker>) => onChange(changeChecker(agents, checker, part));
  const unusable = agents.filter((candidate) => !usableAgents([candidate]).length);

  return (
    <div className="checker-picker">
      <label>
        <span>Agent</span>
        <select onChange={(event) => change({ agent: event.target.value as Checker["agent"] })} value={checker.agent}>
          {agents.map((candidate) => (
            <option disabled={!usableAgents([candidate]).length} key={candidate.agent} value={candidate.agent}>
              {candidate.name}{candidate.installed ? "" : " (not installed)"}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span>Model</span>
        <select onChange={(event) => change({ model: event.target.value })} title={model?.description ?? undefined} value={checker.model}>
          {option?.models.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}
        </select>
      </label>
      <label>
        <span>Effort</span>
        <select onChange={(event) => change({ effort: event.target.value })} value={checker.effort}>
          {model?.efforts.map((effort) => <option key={effort} value={effort}>{effort}</option>)}
        </select>
      </label>
      <button className="select-all-button" disabled={Boolean(blocker)} onClick={onStart} title={blocker ?? startHint} type="button">{label}</button>
      {unusable.map((candidate) => candidate.installed && candidate.problem && (
        <p className="excerpt-unavailable checker-problem" key={candidate.agent}>{candidate.name}: {candidate.problem}</p>
      ))}
    </div>
  );
}
