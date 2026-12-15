import type { ReactNode } from "react";

import { changeChecker, checkerLabel, offeredChecker, usableAgents } from "./checker";
import { CodeExcerptView } from "./CodeExcerptView";
import { useCheckerChoice } from "./hooks/useCheckerChoice";
import { useCodeExcerpts } from "./hooks/useCodeExcerpts";
import { useDoubleCheckAgents } from "./hooks/useDoubleCheckAgents";
import type { Checker, CheckerOption, DoubleCheck, FindingCheck } from "./types";
import { RichText } from "../../components/RichText";

const verdictLabels: Record<DoubleCheck["verdict"], string> = {
  confirmed: "Confirmed", refuted: "Refuted", unsure: "Unsure",
};

const verdictHeadlines: Record<DoubleCheck["verdict"], string> = {
  confirmed: "The problem is real.",
  refuted: "The code prevents this problem.",
  unsure: "The code alone can't settle it.",
};

/**
 * Double-checking one finding: a fresh session of the agent the user picks
 * (Claude Code or Codex, whichever is installed), with the model and effort
 * they pick, reads the code at the reviewed commit and says whether the
 * problem is real. Shows the picker, the check while it runs, or what it
 * concluded with the lines that decide it. The choice is kept, so
 * the next finding starts from it.
 * @param blocker - Why it can't start now, if it can't.
 */
export function DoubleCheckPanel({ check, repository, commit, blocker, onStart, onCancel }: {
  check: FindingCheck | undefined;
  repository: string;
  /** The commit the review saw. */
  commit: string | null;
  blocker: string | null;
  onStart: (checker: Checker) => void;
  onCancel: (checkId: string) => void;
}) {
  const { agents, error, reload } = useDoubleCheckAgents();
  const { checker: chosen, setChecker } = useCheckerChoice();
  const checker = agents ? offeredChecker(agents, chosen) : null;

  const picker = (label: string) => (
    <CheckerPicker
      agents={agents}
      blocker={blocker}
      checker={checker}
      error={error}
      label={label}
      onChange={setChecker}
      onReload={reload}
      onStart={() => {
        if (!checker) return;
        setChecker(checker);
        onStart(checker);
      }}
    />
  );

  if (!check) {
    return (
      <section className="double-check" aria-label="Double-check">
        <p className="application-note">Not sure about this one? Another agent can check it on its own, read-only.</p>
        {picker("Double-check")}
      </section>
    );
  }

  const by = checkerLabel(agents ?? [], check.checker);
  if (check.status === "running") {
    return (
      <section className="double-check" aria-label="Double-check">
        <div className="double-check-header">
          <p className="application-note">
            <span className="spinner dark" />Double-checking with {by}… {check.activity[check.activity.length - 1] ?? "Starting"}
          </p>
          <button className="link-button" onClick={() => onCancel(check.id)} type="button">Cancel</button>
        </div>
      </section>
    );
  }

  if (check.status === "failed" || !check.result) {
    return (
      <section className="double-check" aria-label="Double-check">
        <p className="application-result not-addressed"><strong>The double-check with {by} gave no answer.</strong> {check.error}</p>
        {picker("Try again")}
      </section>
    );
  }

  return <DoubleCheckResult againPicker={picker("Check again")} by={by} commit={commit} repository={repository} result={check.result} />;
}

/** Agent, model and effort, then the button that starts the check. */
function CheckerPicker({ agents, checker, error, blocker, label, onChange, onReload, onStart }: {
  agents: CheckerOption[] | null;
  checker: Checker | null;
  error: string;
  blocker: string | null;
  label: string;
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
  const startHint = blocker ?? (checker.agent === "claude"
    ? "A fresh Claude Code session checks it at the reviewed commit, read-only. It costs up to $2."
    : "A fresh Codex session checks it at the reviewed commit, in its read-only sandbox. It counts against your Codex usage.");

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
      <button className="select-all-button" disabled={Boolean(blocker)} onClick={onStart} title={startHint} type="button">{label}</button>
      {unusable.map((candidate) => candidate.installed && candidate.problem && (
        <p className="excerpt-unavailable checker-problem" key={candidate.agent}>{candidate.name}: {candidate.problem}</p>
      ))}
    </div>
  );
}

function DoubleCheckResult({ result, by, repository, commit, againPicker }: {
  result: DoubleCheck;
  /** Which agent, model and effort checked it. */
  by: string;
  repository: string;
  commit: string | null;
  againPicker: ReactNode;
}) {
  const { excerptAt, error } = useCodeExcerpts(repository, commit, result.evidence);
  const spent = result.costUsd !== null ? `Cost $${result.costUsd.toFixed(2)}.`
    : result.tokens !== null ? `Used ${result.tokens.toLocaleString()} tokens.`
    : "";
  return (
    <section className={`double-check done ${result.verdict}`} aria-label="Double-check">
      <div className="double-check-header">
        <p className="inspector-label">Double-check</p>
        <span className={`check-verdict ${result.verdict}`}>{verdictLabels[result.verdict]}</span>
      </div>
      <p className="check-headline">{verdictHeadlines[result.verdict]}</p>
      <p className="finding-explanation"><RichText text={result.reasoning} /></p>
      {result.evidence.length > 0 && (
        <ol className="check-evidence">
          {result.evidence.map((step) => (
            <li key={`${step.file}:${step.line}`}>
              <p className="trace-note"><RichText text={step.note} /></p>
              <code className="finding-location">{step.file}:{step.line}</code>
              {error ? <p className="excerpt-unavailable">{error}</p> : <CodeExcerptView excerpt={excerptAt(step)} />}
            </li>
          ))}
        </ol>
      )}
      <p className="application-note">Checked by {by}. {spent}</p>
      {againPicker}
    </section>
  );
}
