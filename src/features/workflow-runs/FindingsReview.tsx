import { openUrl } from "@tauri-apps/plugin-opener";
import { useMemo, useRef, useState } from "react";

import type { PublishedReview, PullRequest, PushedCommit } from "../../lib/tauri/types";
import { ApplicationDetails } from "./ApplicationDetails";
import { BugDiagramView } from "./BugDiagramView";
import { ExplainFindingPanel } from "./ExplainFindingPanel";
import { CodeExcerptView } from "./CodeExcerptView";
import { DiffView } from "./DiffView";
import { DoubleCheckPanel } from "./DoubleCheckPanel";
import { FailureTrace } from "./FailureTrace";
import { clickFinding, toggleAllShown, type FindingSelection } from "./findingSelection";
import { useCodeExcerpts } from "./hooks/useCodeExcerpts";
import { PublishReviewDialog } from "./PublishReviewDialog";
import { checkoutSha, pendingReview, plannedFindings } from "./runsReducer";
import type {
  Checker, Finding, FindingCheck, FindingDecision, FindingPlan, FindingResult, FindingReview, WorkflowRun,
} from "./types";
import { severityLabels, severityOrder } from "./verdict";
import { VerdictSummary } from "./VerdictSummary";
import { RichText } from "../../components/RichText";

type DecisionFilter = "all" | "pending" | "fix" | "comment" | "later" | "rejected";

const decisionFilters: { value: DecisionFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "pending", label: "To review" },
  { value: "fix", label: "To fix" },
  { value: "comment", label: "To comment" },
  { value: "later", label: "Later" },
  { value: "rejected", label: "Rejected" },
];

const planOptions: { value: FindingPlan; label: string; hint: string }[] = [
  { value: "fix", label: "Fix with Claude", hint: "Claude Code edits the checkout to address it." },
  { value: "comment", label: "Comment for author", hint: "Published on the pull request for its author to address." },
  { value: "later", label: "Later", hint: "Kept accepted, with nothing planned yet." },
];

function filterOf(review: FindingReview): Exclude<DecisionFilter, "all"> {
  return review.decision === "accepted" ? review.plan : review.decision;
}

function triageCounts(findings: Finding[], reviews: Record<string, FindingReview>) {
  const counts: Record<DecisionFilter, number> = { all: findings.length, pending: 0, fix: 0, comment: 0, later: 0, rejected: 0 };
  for (const finding of findings) counts[filterOf(reviews[finding.id] ?? pendingReview)] += 1;
  return counts;
}

/** Findings grouped by the review skill that reported them, most severe first. */
function groupBySkill(findings: Finding[]) {
  const groups = new Map<string, { skillName: string; findings: Finding[] }>();
  for (const finding of findings) {
    const group = groups.get(finding.nodeId) ?? { skillName: finding.skillName, findings: [] };
    group.findings.push(finding);
    groups.set(finding.nodeId, group);
  }
  for (const group of groups.values()) {
    group.findings.sort((left, right) => severityOrder.indexOf(left.severity) - severityOrder.indexOf(right.severity));
  }
  return [...groups.entries()];
}

/** The chip a finding shows in the list: what happened to it, or what is planned. */
function chipFor(review: FindingReview, result: FindingResult | undefined, published: boolean) {
  if (review.decision === "pending") return { className: "pending", label: "To review" };
  if (review.decision === "rejected") return { className: "rejected", label: "Rejected" };
  if (published) return { className: "published", label: "Commented" };
  if (result?.addressed) return { className: "addressed", label: "Addressed" };
  const labels: Record<FindingPlan, string> = { fix: "To fix", comment: "To comment", later: "Later" };
  return { className: `accepted plan-${review.plan}`, label: labels[review.plan] };
}

/**
 * How the bug happens and where it is in the reviewed code: the diagram
 * explaining it when the review gave one, then its trace (drawn too when
 * there's no such diagram), otherwise the lines around the finding itself.
 */
function FindingCode({ finding, repository, commit }: { finding: Finding; repository: string; commit: string | null }) {
  const locations = finding.trace.length ? finding.trace : finding.line > 0 ? [{ file: finding.file, line: finding.line }] : [];
  const { excerptAt, error } = useCodeExcerpts(repository, commit, locations);
  const explained = finding.diagram ? <BugDiagramView diagram={finding.diagram} /> : null;

  if (!locations.length) return explained;
  if (error) return <>{explained}<p className="excerpt-unavailable">{error}</p></>;
  if (finding.trace.length) return <>{explained}<FailureTrace excerptAt={excerptAt} trace={finding.trace} withDiagram={!explained} /></>;
  return (
    <>
      {explained}
      <section aria-label="Code">
        <p className="inspector-label">Code</p>
        <CodeExcerptView excerpt={excerptAt(locations[0])} failing />
      </section>
    </>
  );
}

/** The skill's own word for the finding, when it says more than the severity does. */
function skillLabel(finding: Finding) {
  const label = finding.label?.trim();
  return label && label.toLowerCase() !== severityLabels[finding.severity].toLowerCase() ? label : null;
}

function FindingDetail({ finding, repository, commit, review, result, publishedIn, check, checkBlocker, onDecide, onPlan, onDoubleCheck, onCancelCheck, onExplain }: {
  finding: Finding;
  repository: string;
  /** The commit the review saw, which the finding's lines refer to. */
  commit: string | null;
  review: FindingReview;
  result: FindingResult | undefined;
  publishedIn: string | undefined;
  check: FindingCheck | undefined;
  /** Why it can't be double-checked now, if it can't. */
  checkBlocker: string | null;
  onDecide: (decision: FindingDecision) => void;
  onPlan: (plan: FindingPlan) => void;
  onDoubleCheck: (checker: Checker) => void;
  onCancelCheck: (checkId: string) => void;
  onExplain: (explanationId: string, checker: Checker) => Promise<unknown>;
}) {
  const label = skillLabel(finding);
  return (
    <article className="finding-detail" aria-labelledby="finding-title">
      <div className="finding-meta">
        <span className={`severity-badge ${finding.severity}`}>{severityLabels[finding.severity]}</span>
        {label && <span className="label-badge" title={`What ${finding.skillName} called it`}>{label}</span>}
        <span className="category-badge">{finding.category}</span>
        <span className="finding-source">from {finding.skillName}</span>
      </div>
      <h3 id="finding-title"><RichText text={finding.title} /></h3>
      <code className="finding-location">{finding.file}:{finding.line}</code>
      <p className="finding-explanation"><RichText text={finding.explanation} /></p>
      {!finding.diagram && (
        <ExplainFindingPanel
          blocker={commit ? null : "The run never checked the pull request out."}
          key={`explain-${finding.id}`}
          onCancel={onCancelCheck}
          onExplain={onExplain}
        />
      )}
      <FindingCode commit={commit} finding={finding} key={finding.id} repository={repository} />
      <DoubleCheckPanel
        blocker={checkBlocker}
        check={check}
        commit={commit}
        key={`check-${finding.id}`}
        onCancel={onCancelCheck}
        onStart={onDoubleCheck}
        repository={repository}
      />
      {result && (
        <p className={`application-result ${result.addressed ? "addressed" : "not-addressed"}`}>
          <strong>{result.addressed ? "Addressed by Claude Code:" : "Not addressed:"}</strong> <RichText text={result.note} />
        </p>
      )}
      {publishedIn && (
        <p className="application-result addressed">
          <strong>Published for the author.</strong>{" "}
          <button className="link-button" onClick={() => void openUrl(publishedIn)} type="button">Open the review</button>
        </p>
      )}

      {finding.suggestedChange ? (
        <section className="suggested-change">
          <p className="inspector-label">Suggested change</p>
          <p className="suggestion-description">{finding.suggestedChange.description}</p>
          <DiffView diff={finding.suggestedChange.diff} />
        </section>
      ) : (
        <p className="no-suggestion">No suggested change: Claude Code would decide how to address this.</p>
      )}

      <div className="decision-bar">
        <div className="decision-buttons" role="group" aria-label="Decision">
          <button aria-pressed={review.decision === "accepted"} className={`decision accept ${review.decision === "accepted" ? "active" : ""}`} onClick={() => onDecide("accepted")} type="button">Accept</button>
          <button aria-pressed={review.decision === "rejected"} className={`decision reject ${review.decision === "rejected" ? "active" : ""}`} onClick={() => onDecide("rejected")} type="button">Reject</button>
          {review.decision !== "pending" && <button className="link-button" onClick={() => onDecide("pending")} type="button">Undo</button>}
        </div>
        {review.decision === "accepted" && (
          <div className="plan-options" role="radiogroup" aria-label="What to do with it">
            {planOptions.map((option) => (
              <button aria-checked={review.plan === option.value} className={review.plan === option.value ? "selected" : ""} key={option.value} onClick={() => onPlan(option.value)} role="radio" title={option.hint} type="button">
                {option.label}
              </button>
            ))}
          </div>
        )}
      </div>
    </article>
  );
}

const nothingTicked: FindingSelection = new Set();

/**
 * Lets the user triage each finding of the latest run, then have Claude Code
 * fix the ones planned for a fix, or publish the others for the author.
 * Findings can be ticked in the list (shift-click for a range) to triage or
 * publish several at once; clicking a row only shows that finding.
 */
export function FindingsReview({
  pullRequest, run, running, applying, onDecide, onPlan, onApply, onCancelApply, onPublished, onPushed, onDoubleCheck, onCancelCheck, onExplain,
}: {
  pullRequest: PullRequest;
  run: WorkflowRun;
  running: boolean;
  applying: boolean;
  onDecide: (findingIds: string[], decision: FindingDecision) => void;
  onPlan: (findingId: string, plan: FindingPlan) => void;
  onApply: () => void;
  onCancelApply: (applicationId: string) => void;
  onPublished: (review: PublishedReview) => void;
  onPushed: (commit: PushedCommit) => void;
  onDoubleCheck: (finding: Finding, checker: Checker) => void;
  onCancelCheck: (checkId: string) => void;
  /** Draws the diagram explaining a finding whose review gave none; settles once it's kept. */
  onExplain: (finding: Finding, explanationId: string, checker: Checker) => Promise<unknown>;
}) {
  const [filter, setFilter] = useState<DecisionFilter>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  /** The findings the open review preview publishes; `null` while it's closed. */
  const [publishing, setPublishing] = useState<Finding[] | null>(null);
  // Kept with its run's id, so a new run starts with nothing ticked.
  const [selection, setSelection] = useState<{ runId: string; ids: FindingSelection }>({ runId: run.id, ids: nothingTicked });
  const ticked = selection.runId === run.id ? selection.ids : nothingTicked;
  const setTicked = (ids: FindingSelection) => setSelection({ runId: run.id, ids });
  /** The finding whose box was clicked last, where a shift-click's range starts. */
  const anchor = useRef<string | null>(null);

  const reviewOf = (id: string) => run.reviews[id] ?? pendingReview;
  const resultOf = (id: string) => run.application?.results[id];
  const counts = useMemo(() => triageCounts(run.findings, run.reviews), [run.findings, run.reviews]);
  const toComment = useMemo(() => plannedFindings(run, "comment"), [run]);
  const visibleFindings = run.findings.filter((finding) => filter === "all" || filterOf(reviewOf(finding.id)) === filter);
  const groups = groupBySkill(visibleFindings);
  const selected = run.findings.find((finding) => finding.id === selectedId) ?? groups[0]?.[1].findings[0] ?? null;
  const visiblePendingIds = visibleFindings.filter((finding) => reviewOf(finding.id).decision === "pending").map((finding) => finding.id);
  const shownIds = groups.flatMap(([, group]) => group.findings.map((finding) => finding.id));
  const tickedFindings = run.findings.filter((finding) => ticked.has(finding.id));
  const tickedIds = tickedFindings.map((finding) => finding.id);
  const allShownTicked = shownIds.length > 0 && shownIds.every((id) => ticked.has(id));
  const someShownTicked = shownIds.some((id) => ticked.has(id));
  const tickFinding = (id: string, range: boolean) => {
    setTicked(clickFinding(ticked, shownIds, id, { range, anchor: anchor.current }));
    anchor.current = id;
  };
  const acceptTicked = () => {
    const notAccepted = tickedIds.filter((id) => reviewOf(id).decision !== "accepted");
    if (notAccepted.length) onDecide(notAccepted, "accepted");
  };
  const planTicked = (findingPlan: FindingPlan) => {
    acceptTicked();
    for (const id of tickedIds) onPlan(id, findingPlan);
  };
  const reviewSteps = run.steps.filter((step) => step.kind === "review");

  const busy = running ? "Wait for the run to finish."
    : applying ? "Wait for Claude Code to finish applying findings."
    : !checkoutSha(run) ? "The run never checked the pull request out."
    : null;
  const applyBlocker = busy ?? (counts.fix ? null : "Accept findings and plan them as \"Fix with Claude\" first.");
  const publishBlocker = busy ?? (toComment.length ? null : "Accept findings and plan them as \"Comment for author\" first.");

  if (!reviewSteps.length) {
    return (
      <div className="panel"><div className="no-repositories">
        <h3>No review skills in the last run</h3>
        <p>Mark a skill as Review in the Skills or Workflow tab, then run the workflow again.</p>
      </div></div>
    );
  }

  const verdict = (
    <VerdictSummary
      findings={run.findings}
      onReview={() => setPublishing(toComment)}
      published={run.lastPublishedReview}
      reviewBlocker={busy}
      running={running}
      steps={run.steps}
    />
  );
  const publishDialog = publishing && (
    <PublishReviewDialog
      findings={publishing}
      onClose={() => setPublishing(null)}
      onPublished={(review) => {
        onPublished(review);
        setTicked(new Set([...ticked].filter((id) => !review.findingIds.includes(id))));
        setPublishing(null);
      }}
      pullRequest={pullRequest}
      run={run}
    />
  );

  if (!run.findings.length) {
    return (
      <div className="findings-layout">
        {verdict}
        <div className="panel findings-empty"><div className="no-repositories">
          <h3>{running ? "Waiting for review skills…" : "No findings"}</h3>
          <p>{running ? "Findings appear here as each review skill finishes." : "The review skills in this run reported nothing."}</p>
        </div></div>
        {publishDialog}
      </div>
    );
  }

  return (
    <div className="findings-layout">
      {verdict}
      <section className="panel findings-list-panel" aria-label="Findings">
        <div className="findings-toolbar">
          <div className="filter-tabs" role="tablist" aria-label="Filter findings">
            {decisionFilters.map((option) => (
              <button aria-selected={filter === option.value} className={filter === option.value ? "selected" : ""} key={option.value} onClick={() => setFilter(option.value)} role="tab" type="button">
                {option.label}<span>{counts[option.value]}</span>
              </button>
            ))}
          </div>
          <div className="bulk-actions">
            <input
              aria-label={allShownTicked ? "Untick every finding shown" : "Tick every finding shown"}
              checked={allShownTicked}
              className="finding-check"
              disabled={!shownIds.length}
              onChange={() => setTicked(toggleAllShown(ticked, shownIds))}
              ref={(box) => {
                if (box) box.indeterminate = someShownTicked && !allShownTicked;
              }}
              title={allShownTicked ? "Untick every finding shown" : "Tick every finding shown"}
              type="checkbox"
            />
            {tickedIds.length ? (
              <>
                <span className="ticked-count">{tickedIds.length} selected</span>
                <button className="select-all-button" onClick={acceptTicked} type="button">Accept</button>
                <button className="select-all-button" onClick={() => onDecide(tickedIds, "rejected")} type="button">Reject</button>
                <button className="select-all-button" onClick={() => planTicked("fix")} type="button">Fix with Claude</button>
                <button className="select-all-button" onClick={() => planTicked("comment")} type="button">Comment for author</button>
                <button
                  className="select-all-button primary"
                  disabled={Boolean(busy)}
                  onClick={() => setPublishing(tickedFindings)}
                  title={busy ?? "Preview the review of the selected findings before anything is posted."}
                  type="button"
                >
                  Publish {tickedIds.length}…
                </button>
                <button className="link-button" onClick={() => setTicked(nothingTicked)} type="button">Clear</button>
              </>
            ) : (
              <>
                <button className="select-all-button" disabled={!visiblePendingIds.length} onClick={() => onDecide(visiblePendingIds, "accepted")} type="button">Accept {visiblePendingIds.length} pending</button>
                <button className="select-all-button" disabled={!visiblePendingIds.length} onClick={() => onDecide(visiblePendingIds, "rejected")} type="button">Reject {visiblePendingIds.length} pending</button>
              </>
            )}
          </div>
        </div>
        <div className="findings-list">
          {groups.length ? groups.map(([nodeId, group]) => (
            <div className="finding-group" key={nodeId}>
              <p className="stage-label">{group.skillName}</p>
              {group.findings.map((finding) => {
                const review = reviewOf(finding.id);
                const chip = chipFor(review, resultOf(finding.id), Boolean(run.publishedIn[finding.id]));
                return (
                  <div className={`finding-row-wrap ${ticked.has(finding.id) ? "ticked" : ""}`} key={finding.id}>
                    <input
                      aria-label={`Select ${finding.title}`}
                      checked={ticked.has(finding.id)}
                      className="finding-check"
                      // A checkbox's change comes from a click, which says whether shift was held.
                      onChange={(event) => tickFinding(finding.id, (event.nativeEvent as MouseEvent).shiftKey === true)}
                      type="checkbox"
                    />
                    <button aria-current={selected?.id === finding.id} className={`finding-row ${selected?.id === finding.id ? "selected" : ""} ${review.decision}`} onClick={() => setSelectedId(finding.id)} type="button">
                      <span className={`severity-dot ${finding.severity}`} title={[severityLabels[finding.severity], skillLabel(finding)].filter(Boolean).join(" · ")} />
                      <span className="finding-row-text">
                        <strong>{finding.title}</strong>
                        <small>{finding.file}:{finding.line}</small>
                      </span>
                      <span className={`decision-chip ${chip.className}`}>{chip.label}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          )) : <div className="no-repositories"><h3>Nothing here</h3><p>No findings match this filter.</p></div>}
        </div>
      </section>

      <section className="panel finding-detail-panel">
        {selected ? (
          <FindingDetail
            commit={run.headSha}
            finding={selected}
            onDecide={(decision) => onDecide([selected.id], decision)}
            onPlan={(findingPlan) => onPlan(selected.id, findingPlan)}
            publishedIn={run.publishedIn[selected.id]}
            repository={pullRequest.repository_full_name}
            result={resultOf(selected.id)}
            review={reviewOf(selected.id)}
            check={run.checks[selected.id]}
            checkBlocker={run.headSha ? null : "The run never checked the pull request out."}
            onDoubleCheck={(checker) => onDoubleCheck(selected, checker)}
            onCancelCheck={onCancelCheck}
            onExplain={(explanationId, checker) => onExplain(selected, explanationId, checker)}
          />
        ) : <div className="no-repositories"><h3>Select a finding</h3></div>}
      </section>

      <footer className="update-bar">
        <p>
          <strong>{counts.fix}</strong> to fix · <strong>{counts.comment}</strong> to comment
          {counts.pending > 0 && <> · {counts.pending} still to review</>}
        </p>
        <div className="update-actions">
          <button
            className="load-button"
            disabled={Boolean(publishBlocker)}
            onClick={() => setPublishing(toComment)}
            title={publishBlocker ?? "Preview the review before anything is posted."}
            type="button"
          >
            Publish {toComment.length || ""} for the author…
          </button>
          <button
            className="load-button"
            disabled={Boolean(applyBlocker)}
            onClick={onApply}
            title={applyBlocker ?? "Claude Code edits the pull request's local checkout. You review the changes before anything is pushed."}
            type="button"
          >
            {applying ? <><span className="spinner" />Applying…</> : "Apply with Claude Code"}
          </button>
        </div>
      </footer>

      {run.application && (
        <ApplicationDetails
          application={run.application}
          findings={run.findings}
          lastPush={run.lastPush}
          onCancel={() => run.application && onCancelApply(run.application.id)}
          onPushed={onPushed}
          pullRequest={pullRequest}
          pushBlocker={busy}
          run={run}
        />
      )}

      {publishDialog}
    </div>
  );
}
