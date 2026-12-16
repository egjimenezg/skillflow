import type { ReactNode } from "react";

import { checkerLabel, offeredChecker } from "./checker";
import { CheckerPicker } from "./CheckerPicker";
import { CodeExcerptView } from "./CodeExcerptView";
import { useCheckerChoice } from "./hooks/useCheckerChoice";
import { useCodeExcerpts } from "./hooks/useCodeExcerpts";
import { useDoubleCheckAgents } from "./hooks/useDoubleCheckAgents";
import type { Checker, DoubleCheck, FindingCheck } from "./types";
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
  const { checker: chosen, setChecker } = useCheckerChoice("doubleCheck");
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
      startHint={checker?.agent === "codex"
        ? "A fresh Codex session checks it at the reviewed commit, in its read-only sandbox. It counts against your Codex usage."
        : "A fresh Claude Code session checks it at the reviewed commit, read-only. It costs up to $2."}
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
