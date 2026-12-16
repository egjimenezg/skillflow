import { openUrl } from "@tauri-apps/plugin-opener";

import type { Finding, PublishedDecision, RunStep, VerdictDecision } from "./types";
import { decisionLabels, runVerdict, severityCounts, severityLabels, verdictConflict } from "./verdict";
import { RichText } from "../../components/RichText";

const publishedWording: Record<VerdictDecision, string> = {
  approve: "You approved this pull request on GitHub",
  comment: "You commented on this pull request on GitHub",
  requestChanges: "You requested changes on GitHub",
};

/**
 * The run's verdict on the pull request, above its findings: the strictest
 * its review steps gave, why, and how many findings of each severity there
 * are. With several review steps, each one's verdict is listed too. Nothing
 * is posted until the user opens the review with `onReview` and confirms it
 * there; the last review they sent is shown.
 */
export function VerdictSummary({ steps, findings, running, published, reviewBlocker, onReview }: {
  steps: RunStep[];
  findings: Finding[];
  running: boolean;
  published: PublishedDecision | null;
  /** Why the review can't be opened now, if it can't. */
  reviewBlocker: string | null;
  onReview: () => void;
}) {
  const verdict = runVerdict(steps);
  if (!verdict) return null;
  const conflict = verdictConflict(verdict, findings);
  const counts = severityCounts(findings);
  const single = verdict.steps.length === 1 ? verdict.steps[0] : null;
  const missingNote = verdict.missing > 0
    && `${verdict.missing} review step${verdict.missing === 1 ? " hasn't" : "s haven't"} reported${running ? " yet" : ""}, so this verdict leaves ${verdict.missing === 1 ? "it" : "them"} out.`;

  return (
    <section className={`panel verdict-summary ${verdict.decision}`} aria-label="Verdict">
      <div className="verdict-headline">
        <span className={`verdict-chip ${verdict.decision}`}>{decisionLabels[verdict.decision]}</span>
        <p><RichText text={verdict.reason} /></p>
        {counts.length > 0 && (
          <span className="severity-counts">
            {counts.map(({ severity, count }) => (
              <span key={severity}><span className={`severity-dot ${severity}`} />{count} {severityLabels[severity].toLowerCase()}</span>
            ))}
          </span>
        )}
        <button
          className="select-all-button"
          disabled={Boolean(reviewBlocker)}
          onClick={onReview}
          title={reviewBlocker ?? "Approve, request changes or comment, after a preview."}
          type="button"
        >
          Review on GitHub…
        </button>
      </div>
      {published && (
        <p className={`verdict-published ${published.decision}`}>
          {publishedWording[published.decision]} on {new Date(published.publishedAt).toLocaleString()}.{" "}
          <button className="link-button" onClick={() => void openUrl(published.url)} type="button">Open the review</button>
        </p>
      )}
      {single ? (
        <p className="verdict-source">{single.verdict.fromSkill ? `The verdict ${single.skillName} gave.` : `${single.skillName} gave no verdict, so it follows from its findings.`}</p>
      ) : (
        <ul className="step-verdicts">
          {verdict.steps.map(({ nodeId, skillName, verdict: stepVerdict }) => (
            <li key={nodeId}>
              <span className={`verdict-chip small ${stepVerdict.decision}`}>{decisionLabels[stepVerdict.decision]}</span>
              <strong>{skillName}</strong>
              <span>{stepVerdict.reason}{stepVerdict.fromSkill ? "" : " (from its findings)"}</span>
            </li>
          ))}
        </ul>
      )}
      {conflict && <p className="verdict-warning">{conflict}</p>}
      {missingNote && <p className="verdict-source">{missingNote}</p>}
    </section>
  );
}
