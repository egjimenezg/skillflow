import { useMemo, useState } from "react";

import { pendingReview } from "./runsReducer";
import type { Finding, FindingDecision, FindingReview, FindingSeverity, WorkflowRun } from "./types";

type DecisionFilter = "all" | FindingDecision | "queued";

const decisionFilters: { value: DecisionFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "pending", label: "To review" },
  { value: "accepted", label: "Accepted" },
  { value: "queued", label: "Next update" },
  { value: "rejected", label: "Rejected" },
];

const severityOrder: FindingSeverity[] = ["important", "minor", "nit"];

const severityLabels: Record<FindingSeverity, string> = { important: "Important", minor: "Minor", nit: "Nit" };

function matchesDecisionFilter(review: FindingReview, filter: DecisionFilter) {
  if (filter === "all") return true;
  if (filter === "queued") return review.addressInNextUpdate;
  return review.decision === filter;
}

function triageCounts(findings: Finding[], reviews: Record<string, FindingReview>) {
  const counts: Record<DecisionFilter, number> = { all: findings.length, pending: 0, accepted: 0, rejected: 0, queued: 0 };
  for (const finding of findings) {
    const review = reviews[finding.id] ?? pendingReview;
    counts[review.decision] += 1;
    if (review.addressInNextUpdate) counts.queued += 1;
  }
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

function DiffView({ diff }: { diff: string }) {
  return (
    <pre className="diff-view">
      {diff.split("\n").map((line, index) => {
        const kind = line.startsWith("+") ? "added" : line.startsWith("-") ? "removed" : "context";
        return <span className={`diff-line ${kind}`} key={index}>{line}{"\n"}</span>;
      })}
    </pre>
  );
}

function FindingDetail({ finding, review, onDecide, onSchedule }: {
  finding: Finding;
  review: FindingReview;
  onDecide: (decision: FindingDecision) => void;
  onSchedule: (addressInNextUpdate: boolean) => void;
}) {
  return (
    <article className="finding-detail" aria-labelledby="finding-title">
      <div className="finding-meta">
        <span className={`severity-badge ${finding.severity}`}>{severityLabels[finding.severity]}</span>
        <span className="category-badge">{finding.category}</span>
        <span className="finding-source">from {finding.skillName}</span>
      </div>
      <h3 id="finding-title">{finding.title}</h3>
      <code className="finding-location">{finding.file}:{finding.line}</code>
      <p className="finding-explanation">{finding.explanation}</p>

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
          <label className="schedule-toggle">
            <input checked={review.addressInNextUpdate} onChange={(event) => onSchedule(event.target.checked)} type="checkbox" />
            <span>{review.addressInNextUpdate ? "Address in the next update" : "Deferred — kept accepted for later"}</span>
          </label>
        )}
      </div>
    </article>
  );
}

/** Lets the user inspect each finding of the latest run and decide what the next update addresses. */
export function FindingsReview({ run, running, onDecide, onSchedule }: {
  run: WorkflowRun;
  running: boolean;
  onDecide: (findingIds: string[], decision: FindingDecision) => void;
  onSchedule: (findingId: string, addressInNextUpdate: boolean) => void;
}) {
  const [filter, setFilter] = useState<DecisionFilter>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const reviewOf = (id: string) => run.reviews[id] ?? pendingReview;
  const counts = useMemo(() => triageCounts(run.findings, run.reviews), [run.findings, run.reviews]);
  const visibleFindings = run.findings.filter((finding) => matchesDecisionFilter(reviewOf(finding.id), filter));
  const groups = groupBySkill(visibleFindings);
  const selected = run.findings.find((finding) => finding.id === selectedId) ?? groups[0]?.[1].findings[0] ?? null;
  const visiblePendingIds = visibleFindings.filter((finding) => reviewOf(finding.id).decision === "pending").map((finding) => finding.id);
  const reviewSteps = run.steps.filter((step) => step.kind === "review");

  if (!reviewSteps.length) {
    return (
      <div className="panel"><div className="no-repositories">
        <h3>No review skills in the last run</h3>
        <p>Mark a skill as Review in the Skills or Workflow tab, then run the workflow again.</p>
      </div></div>
    );
  }

  if (!run.findings.length) {
    return (
      <div className="panel"><div className="no-repositories">
        <h3>{running ? "Waiting for review skills…" : "No findings"}</h3>
        <p>{running ? "Findings appear here as each review skill finishes." : "The review skills in this run reported nothing."}</p>
      </div></div>
    );
  }

  return (
    <div className="findings-layout">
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
            <button className="select-all-button" disabled={!visiblePendingIds.length} onClick={() => onDecide(visiblePendingIds, "accepted")} type="button">Accept {visiblePendingIds.length} pending</button>
            <button className="select-all-button" disabled={!visiblePendingIds.length} onClick={() => onDecide(visiblePendingIds, "rejected")} type="button">Reject {visiblePendingIds.length} pending</button>
          </div>
        </div>
        <div className="findings-list">
          {groups.length ? groups.map(([nodeId, group]) => (
            <div className="finding-group" key={nodeId}>
              <p className="stage-label">{group.skillName}</p>
              {group.findings.map((finding) => {
                const review = reviewOf(finding.id);
                return (
                  <button aria-current={selected?.id === finding.id} className={`finding-row ${selected?.id === finding.id ? "selected" : ""} ${review.decision}`} key={finding.id} onClick={() => setSelectedId(finding.id)} type="button">
                    <span className={`severity-dot ${finding.severity}`} title={severityLabels[finding.severity]} />
                    <span className="finding-row-text">
                      <strong>{finding.title}</strong>
                      <small>{finding.file}:{finding.line}</small>
                    </span>
                    <span className={`decision-chip ${review.decision} ${review.decision === "accepted" && !review.addressInNextUpdate ? "deferred" : ""}`}>
                      {review.decision === "pending" ? "To review" : review.decision === "rejected" ? "Rejected" : review.addressInNextUpdate ? "Next update" : "Deferred"}
                    </span>
                  </button>
                );
              })}
            </div>
          )) : <div className="no-repositories"><h3>Nothing here</h3><p>No findings match this filter.</p></div>}
        </div>
      </section>

      <section className="panel finding-detail-panel">
        {selected
          ? <FindingDetail finding={selected} onDecide={(decision) => onDecide([selected.id], decision)} onSchedule={(value) => onSchedule(selected.id, value)} review={reviewOf(selected.id)} />
          : <div className="no-repositories"><h3>Select a finding</h3></div>}
      </section>

      <footer className="update-bar">
        <p>
          <strong>{counts.queued}</strong> finding{counts.queued === 1 ? "" : "s"} queued for the next update
          {counts.accepted - counts.queued > 0 && <> · {counts.accepted - counts.queued} deferred</>}
          {counts.pending > 0 && <> · {counts.pending} still to review</>}
        </p>
        <button className="load-button" disabled title="Applying findings with Claude Code is not built yet." type="button">Apply with Claude Code</button>
      </footer>
    </div>
  );
}
