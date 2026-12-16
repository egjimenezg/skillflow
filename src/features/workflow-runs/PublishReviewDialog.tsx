import { useEffect, useState } from "react";

import { RichText } from "../../components/RichText";
import { commandErrorMessage } from "../../lib/tauri/github";
import type { PublishedReview, PullRequest, ReviewDraft } from "../../lib/tauri/types";
import { draftFindingsReview, publishFindingsReview } from "../../lib/tauri/workflowRuns";
import type { Finding, VerdictDecision, WorkflowRun } from "./types";
import { blocksMerging, decisionLabels, runVerdict, severityLabels } from "./verdict";

const decisionHints: Record<VerdictDecision, string> = {
  comment: "Feedback only: the pull request is neither approved nor held back.",
  approve: "Approves the pull request at the commit the run reviewed.",
  requestChanges: "Asks the author for changes before it can merge. Needs a summary.",
};

const decisionOrder: VerdictDecision[] = ["comment", "approve", "requestChanges"];

/**
 * Previews the review exactly as it will be posted, and posts it only when the
 * user confirms: the findings planned as comments, if any, and whether it
 * comments, approves or requests changes, starting from the run's verdict.
 * The summary starts from the verdict's reason when there are no findings,
 * so nothing has to be written. The summary and every inline comment can be
 * edited first, and each finding's diagram is left out unless the user adds
 * it; nothing says which skill reported a finding. Approving while critical
 * or important findings haven't been rejected takes one more confirmation.
 */
export function PublishReviewDialog({ pullRequest, run, findings, onClose, onPublished }: {
  pullRequest: PullRequest;
  run: WorkflowRun;
  /** The findings to publish; none for a review that only approves or requests changes. */
  findings: Finding[];
  onClose: () => void;
  onPublished: (review: PublishedReview) => void;
}) {
  const [draft, setDraft] = useState<ReviewDraft | null>(null);
  const [body, setBody] = useState("");
  /** The text of each inline comment, by finding, as the user edited it. */
  const [commentBodies, setCommentBodies] = useState<Record<string, string>>({});
  const [decision, setDecision] = useState<VerdictDecision>(() => runVerdict(run.steps)?.decision ?? "comment");
  /** The findings whose diagram goes in the review, by id. */
  const [keptDiagrams, setKeptDiagrams] = useState<ReadonlySet<string>>(new Set());
  const [approveDespiteBlockers, setApproveDespiteBlockers] = useState(false);
  const [error, setError] = useState("");
  const [posting, setPosting] = useState(false);

  useEffect(() => {
    if (!findings.length) {
      setDraft({ commitSha: run.headSha ?? "", body: "", comments: [], summaryFindingIds: [], diagrams: [] });
      setBody(runVerdict(run.steps)?.reason ?? "");
      return;
    }
    let current = true;
    draftFindingsReview({
      repository: pullRequest.repository_full_name,
      baseRef: pullRequest.base.ref,
      headSha: run.headSha ?? "",
      findings: findings.map(({ id, severity, category, title, explanation, file, line, suggestedChange, trace, diagram }) =>
        ({ id, severity, category, title, explanation, file, line, suggestedChange, trace, diagram: diagram ?? null })),
    })
      .then((drafted) => {
        if (!current) return;
        setDraft(drafted);
        setBody(drafted.body);
        setCommentBodies(Object.fromEntries(drafted.comments.map((comment) => [comment.findingId, comment.body])));
      })
      .catch((reason) => current && setError(commandErrorMessage(reason, "The review couldn't be prepared.")));
    return () => {
      current = false;
    };
  }, [findings, pullRequest, run.headSha, run.steps]);

  async function publish() {
    if (!draft) return;
    setPosting(true);
    setError("");
    try {
      const comments = draft.comments.map((comment) => ({ ...comment, body: commentBodies[comment.findingId] ?? comment.body }));
      const diagrams = draft.diagrams.filter((diagram) => keptDiagrams.has(diagram.findingId));
      onPublished(await publishFindingsReview(pullRequest.repository_full_name, pullRequest.number, { ...draft, body, comments, diagrams }, decision));
    } catch (reason) {
      setError(commandErrorMessage(reason, "GitHub didn't accept the review."));
      setPosting(false);
    }
  }

  const blocking = run.findings.filter((finding) => blocksMerging(finding.severity) && run.reviews[finding.id]?.decision !== "rejected");
  const approvingPastBlockers = decision === "approve" && blocking.length > 0;
  const blocker = !draft ? "The review is still being prepared."
    : decision === "requestChanges" && !body.trim() ? "Write in the summary what the author should change."
    : decision === "comment" && !body.trim() && !draft.comments.length ? "Write a summary to comment."
    : approvingPastBlockers && !approveDespiteBlockers ? "Confirm that you approve despite the blocking findings."
    : null;
  const diagramOf = (findingId: string) => draft?.diagrams.find((diagram) => diagram.findingId === findingId);
  const summaryDiagrams = draft?.diagrams.filter((diagram) => draft.summaryFindingIds.includes(diagram.findingId)) ?? [];
  const toggleDiagram = (findingId: string, kept: boolean) => setKeptDiagrams((current) => {
    const next = new Set(current);
    if (kept) next.add(findingId);
    else next.delete(findingId);
    return next;
  });
  /** What a finding's diagram shows: the bug explained, or else its trace's steps. */
  const diagramWording = (findingId: string) => {
    const finding = findings.find((each) => each.id === findingId);
    return finding?.diagram ? "the diagram explaining it" : `a diagram of its ${finding?.trace.length ?? 0} steps`;
  };
  const diagramToggle = (findingId: string, label: string) => (
    <label className="diagram-toggle">
      <input checked={keptDiagrams.has(findingId)} disabled={posting} onChange={(event) => toggleDiagram(findingId, event.target.checked)} type="checkbox" />
      {label}
    </label>
  );
  const titleOf = (findingId: string) => findings.find((finding) => finding.id === findingId)?.title ?? findingId;
  const findingCount = findings.length ? ` · ${findings.length} finding${findings.length === 1 ? "" : "s"}` : "";
  const actionLabel = decision === "comment" ? `Publish comment${findingCount}` : `${decisionLabels[decision]}${findingCount}`;

  return (
    <div className="dialog-backdrop" role="presentation">
      <section aria-labelledby="publish-title" aria-modal="true" className="dialog" role="dialog">
        <header className="dialog-header">
          <div>
            <p className="section-kicker">REVIEW ON GITHUB</p>
            <h3 id="publish-title">Review on #{pullRequest.number} by @{pullRequest.user.login}</h3>
            <p className="application-note">
              Posted with your GitHub CLI login. GitHub doesn&rsquo;t let anyone approve or request changes on their own pull request.
              {keptDiagrams.size > 0 && <> GitHub draws each diagram you add from its <code>```mermaid</code> block.</>}
            </p>
          </div>
          <button className="select-all-button" disabled={posting} onClick={onClose} type="button">Cancel</button>
        </header>

        {error && <div className="error-message" role="alert">{error}</div>}
        {!draft && !error && <p className="picker-note"><span className="spinner dark" />Placing the findings on the diff…</p>}

        {draft && (
          <div className="dialog-body">
            <p className="inspector-label">Submit as</p>
            <div className="review-decisions" role="radiogroup" aria-label="Submit as">
              {decisionOrder.map((option) => (
                <button
                  aria-checked={decision === option}
                  className={`review-decision ${option} ${decision === option ? "selected" : ""}`}
                  disabled={posting}
                  key={option}
                  onClick={() => setDecision(option)}
                  role="radio"
                  type="button"
                >
                  <strong>{decisionLabels[option]}</strong>
                  <span>{decisionHints[option]}</span>
                </button>
              ))}
            </div>

            {approvingPastBlockers && (
              <div className="approval-warning" role="alert">
                <p>
                  {blocking.length} finding{blocking.length === 1 ? " is" : "s are"} critical or important and
                  {blocking.length === 1 ? " hasn't" : " haven't"} been rejected:
                </p>
                <ul>
                  {blocking.map((finding) => (
                    <li key={finding.id}><span className={`severity-dot ${finding.severity}`} />{severityLabels[finding.severity]}: <RichText text={finding.title} /></li>
                  ))}
                </ul>
                <label>
                  <input checked={approveDespiteBlockers} disabled={posting} onChange={(event) => setApproveDespiteBlockers(event.target.checked)} type="checkbox" />
                  Approve anyway
                </label>
              </div>
            )}

            <label className="inspector-label" htmlFor="review-summary">Summary{decision === "approve" ? " (optional)" : ""}</label>
            <textarea id="review-summary" className="review-summary" onChange={(event) => setBody(event.target.value)} rows={draft.summaryFindingIds.length ? 10 : 3} value={body} />
            {draft.summaryFindingIds.length > 0 && (
              <p className="application-note">
                {draft.summaryFindingIds.length} finding{draft.summaryFindingIds.length === 1 ? " is" : "s are"} in the summary
                because GitHub only allows inline comments on lines the pull request changes.
              </p>
            )}
            {summaryDiagrams.length > 0 && (
              <div className="diagram-toggles">
                {summaryDiagrams.map((diagram) => (
                  <div key={diagram.findingId}>
                    {diagramToggle(diagram.findingId, `Add ${diagramWording(diagram.findingId)} (${diagram.location})`)}
                  </div>
                ))}
              </div>
            )}

            {draft.comments.length > 0 && (
              <>
                <p className="inspector-label">Inline comments ({draft.comments.length})</p>
                <ol className="draft-comments">
                  {draft.comments.map((comment) => (
                    <li key={comment.findingId}>
                      <code className="finding-location">{comment.path}:{comment.line}</code>
                      <span className="draft-comment-title">{titleOf(comment.findingId)}</span>
                      <textarea
                        aria-label={`Comment on ${comment.path}:${comment.line}`}
                        className="draft-comment-body"
                        onChange={(event) => setCommentBodies((bodies) => ({ ...bodies, [comment.findingId]: event.target.value }))}
                        rows={Math.min(14, Math.max(4, (commentBodies[comment.findingId] ?? comment.body).split("\n").length + 1))}
                        value={commentBodies[comment.findingId] ?? comment.body}
                      />
                      {diagramOf(comment.findingId) && diagramToggle(comment.findingId, `Add ${diagramWording(comment.findingId)}`)}
                    </li>
                  ))}
                </ol>
              </>
            )}
          </div>
        )}

        <footer className="dialog-footer">
          {blocker && draft && <p className="dialog-footer-note">{blocker}</p>}
          <button
            className={`load-button submit-${decision}`}
            disabled={Boolean(blocker) || posting}
            onClick={publish}
            title={blocker ?? undefined}
            type="button"
          >
            {posting ? <><span className="spinner" />Publishing…</> : actionLabel}
          </button>
        </footer>
      </section>
    </div>
  );
}
