import { useEffect, useState } from "react";

import { commandErrorMessage } from "../../lib/tauri/github";
import type { PublishedReview, PullRequest, ReviewDraft } from "../../lib/tauri/types";
import { draftFindingsReview, publishFindingsReview } from "../../lib/tauri/workflowRuns";
import type { Finding, WorkflowRun } from "./types";

/**
 * Previews the review the findings become, exactly as it will be posted, and
 * posts it only when the user confirms. The summary and every inline comment
 * can be edited first; nothing says which skill reported a finding.
 */
export function PublishReviewDialog({ pullRequest, run, findings, onClose, onPublished }: {
  pullRequest: PullRequest;
  run: WorkflowRun;
  findings: Finding[];
  onClose: () => void;
  onPublished: (review: PublishedReview) => void;
}) {
  const [draft, setDraft] = useState<ReviewDraft | null>(null);
  const [body, setBody] = useState("");
  /** The text of each inline comment, by finding, as the user edited it. */
  const [commentBodies, setCommentBodies] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [posting, setPosting] = useState(false);

  useEffect(() => {
    let current = true;
    draftFindingsReview({
      repository: pullRequest.repository_full_name,
      baseRef: pullRequest.base.ref,
      headSha: run.headSha ?? "",
      findings: findings.map(({ id, severity, category, title, explanation, file, line, suggestedChange, trace }) =>
        ({ id, severity, category, title, explanation, file, line, suggestedChange, trace })),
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
  }, [findings, pullRequest, run.headSha]);

  async function publish() {
    if (!draft) return;
    setPosting(true);
    setError("");
    try {
      const comments = draft.comments.map((comment) => ({ ...comment, body: commentBodies[comment.findingId] ?? comment.body }));
      onPublished(await publishFindingsReview(pullRequest.repository_full_name, pullRequest.number, { ...draft, body, comments }));
    } catch (reason) {
      setError(commandErrorMessage(reason, "GitHub didn't accept the review."));
      setPosting(false);
    }
  }

  const hasDiagram = Boolean(draft && [draft.body, ...draft.comments.map((comment) => comment.body)].some((text) => text.includes("```mermaid")));
  const titleOf = (findingId: string) => findings.find((finding) => finding.id === findingId)?.title ?? findingId;

  return (
    <div className="dialog-backdrop" role="presentation">
      <section aria-labelledby="publish-title" aria-modal="true" className="dialog" role="dialog">
        <header className="dialog-header">
          <div>
            <p className="section-kicker">PUBLISH FOR THE AUTHOR</p>
            <h3 id="publish-title">Review on #{pullRequest.number} by @{pullRequest.user.login}</h3>
            <p className="application-note">
              Posted as a &ldquo;Comment&rdquo; review (not an approval or a change request) with your GitHub CLI login.
              {hasDiagram && <> A finding&rsquo;s <code>```mermaid</code> block shows on GitHub as a diagram of how the problem happens.</>}
            </p>
          </div>
          <button className="select-all-button" disabled={posting} onClick={onClose} type="button">Cancel</button>
        </header>

        {error && <div className="error-message" role="alert">{error}</div>}
        {!draft && !error && <p className="picker-note"><span className="spinner dark" />Placing the findings on the diff…</p>}

        {draft && (
          <div className="dialog-body">
            <label className="inspector-label" htmlFor="review-summary">Summary</label>
            <textarea id="review-summary" className="review-summary" onChange={(event) => setBody(event.target.value)} rows={draft.summaryFindingIds.length ? 10 : 3} value={body} />
            {draft.summaryFindingIds.length > 0 && (
              <p className="application-note">
                {draft.summaryFindingIds.length} finding{draft.summaryFindingIds.length === 1 ? " is" : "s are"} in the summary
                because GitHub only allows inline comments on lines the pull request changes.
              </p>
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
                    </li>
                  ))}
                </ol>
              </>
            )}
          </div>
        )}

        <footer className="dialog-footer">
          <button className="load-button" disabled={!draft || posting} onClick={publish} type="button">
            {posting ? <><span className="spinner" />Publishing…</> : `Publish review · ${findings.length} finding${findings.length === 1 ? "" : "s"}`}
          </button>
        </footer>
      </section>
    </div>
  );
}
