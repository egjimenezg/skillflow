import type { ReactNode } from "react";

import { CodeExcerptView } from "./CodeExcerptView";
import { useCodeExcerpts } from "./hooks/useCodeExcerpts";
import type { DoubleCheck, FindingCheck } from "./types";

const verdictLabels: Record<DoubleCheck["verdict"], string> = {
  confirmed: "Confirmed", refuted: "Refuted", unsure: "Unsure",
};

const verdictHeadlines: Record<DoubleCheck["verdict"], string> = {
  confirmed: "The problem is real.",
  refuted: "The code prevents this problem.",
  unsure: "The code alone can't settle it.",
};

/**
 * Double-checking one finding: a fresh Claude Code session, which never saw
 * the review, reads the code at the reviewed commit and says whether the
 * problem is real. Shows the button, the check while it runs, or what it
 * concluded with the lines that decide it.
 * @param blocker - Why it can't start now, if it can't.
 */
export function DoubleCheckPanel({ check, repository, commit, blocker, onStart, onCancel }: {
  check: FindingCheck | undefined;
  repository: string;
  /** The commit the review saw. */
  commit: string | null;
  blocker: string | null;
  onStart: () => void;
  onCancel: (checkId: string) => void;
}) {
  const startButton = (label: string) => (
    <button
      className="select-all-button"
      disabled={Boolean(blocker)}
      onClick={onStart}
      title={blocker ?? "A fresh Claude Code session checks this finding at the reviewed commit, read-only. It costs up to $2."}
      type="button"
    >
      {label}
    </button>
  );

  if (!check) {
    return (
      <section className="double-check" aria-label="Double-check">
        <div className="double-check-header">
          <p className="application-note">Not sure about this one? A fresh Claude Code session can check it on its own.</p>
          {startButton("Double-check")}
        </div>
      </section>
    );
  }

  if (check.status === "running") {
    return (
      <section className="double-check" aria-label="Double-check">
        <div className="double-check-header">
          <p className="application-note"><span className="spinner dark" />Double-checking… {check.activity[check.activity.length - 1] ?? "Starting Claude Code"}</p>
          <button className="link-button" onClick={() => onCancel(check.id)} type="button">Cancel</button>
        </div>
      </section>
    );
  }

  if (check.status === "failed" || !check.result) {
    return (
      <section className="double-check" aria-label="Double-check">
        <p className="application-result not-addressed"><strong>The double-check gave no answer.</strong> {check.error}</p>
        <div className="double-check-header">{startButton("Try again")}</div>
      </section>
    );
  }

  return <DoubleCheckResult againButton={startButton("Check again")} commit={commit} repository={repository} result={check.result} />;
}

function DoubleCheckResult({ result, repository, commit, againButton }: {
  result: DoubleCheck;
  repository: string;
  commit: string | null;
  againButton: ReactNode;
}) {
  const { excerptAt, error } = useCodeExcerpts(repository, commit, result.evidence);
  return (
    <section className={`double-check done ${result.verdict}`} aria-label="Double-check">
      <div className="double-check-header">
        <p className="inspector-label">Double-check</p>
        <span className={`check-verdict ${result.verdict}`}>{verdictLabels[result.verdict]}</span>
      </div>
      <p className="check-headline">{verdictHeadlines[result.verdict]}</p>
      <p className="finding-explanation">{result.reasoning}</p>
      {result.evidence.length > 0 && (
        <ol className="check-evidence">
          {result.evidence.map((step) => (
            <li key={`${step.file}:${step.line}`}>
              <p className="trace-note">{step.note}</p>
              <code className="finding-location">{step.file}:{step.line}</code>
              {error ? <p className="excerpt-unavailable">{error}</p> : <CodeExcerptView excerpt={excerptAt(step)} />}
            </li>
          ))}
        </ol>
      )}
      <div className="double-check-header">
        <p className="application-note">{result.costUsd !== null ? `Cost $${result.costUsd.toFixed(2)}.` : ""}</p>
        {againButton}
      </div>
    </section>
  );
}
