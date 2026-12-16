import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useMemo, useState } from "react";

import { ArrowLeftIcon, ExternalLinkIcon, PlayIcon, PullIcon } from "../../components/icons";
import { relativeDate } from "../../lib/date";
import type { PullRequest } from "../../lib/tauri/types";
import { FindingsReview } from "../workflow-runs/FindingsReview";
import { StepQuestions } from "../workflow-runs/StepQuestions";
import { totalCostUsd } from "../workflow-runs/runsReducer";
import { formatCost } from "../workflow-runs/StepDetails";
import type { RunStep, WorkflowRun } from "../workflow-runs/types";
import { useWorkflowRun } from "../workflow-runs/hooks/useWorkflowRun";
import { nodeCount } from "../workflows/model/graph";
import { SkillAssignment } from "../workflows/SkillAssignment";
import { WorkflowEditor } from "../workflows/WorkflowEditor";
import { WorkflowTemplates } from "../workflows/WorkflowTemplates";
import { useWorkflow } from "../workflows/hooks/useWorkflow";
import { ChangesSinceRunPanel } from "./ChangesSinceRun";
import { useChangesSinceRun } from "./hooks/useChangesSinceRun";
import { useCompletedRuns } from "./hooks/useCompletedRuns";
import { pullRequestKey } from "./identity";
import { sinceRun } from "./sinceRun";

export type WorkspaceTab = "skills" | "workflow" | "findings";

/** Configures, runs and reviews the skill workflow of one open pull request. */
export function PullRequestWorkspace({ pullRequest, accountId, initialTab = "skills", backLabel = "All pull requests", onBack }: {
  pullRequest: PullRequest;
  /** The account whose token fetches the pull request for a run. */
  accountId: number;
  initialTab?: WorkspaceTab;
  backLabel?: string;
  onBack: () => void;
}) {
  const key = pullRequestKey(pullRequest);
  const { workflow, templateId, ...workflowActions } = useWorkflow(key);
  const {
    run, running, applying, start, applyQueued, cancel, decide, doubleCheck, explain, planFinding, recordPublished, recordPush,
  } = useWorkflowRun(key);
  const [tab, setTab] = useState<WorkspaceTab>(initialTab);
  const { completedRuns, reload: reloadCompletedRuns } = useCompletedRuns();
  const since = sinceRun(pullRequest, completedRuns);
  const changes = useChangesSinceRun(pullRequest, since.kind === "newCommits" ? since.run : null);

  // A run that finishes here is the new point to compare with.
  useEffect(() => {
    if (!running) reloadCompletedRuns();
  }, [running, reloadCompletedRuns]);

  const stepsByNode = useMemo(
    () => new Map<string, RunStep>((run?.steps ?? []).map((step) => [step.nodeId, step])),
    [run?.steps],
  );
  const skillCount = nodeCount(workflow);
  const pendingFindings = run ? run.findings.filter((finding) => run.reviews[finding.id]?.decision === "pending").length : 0;

  function startRun() {
    start({ pullRequest, accountId }, workflow);
    setTab("workflow");
  }

  const tabs: { value: WorkspaceTab; label: string; count: number | null }[] = [
    { value: "skills", label: "Skills", count: skillCount },
    { value: "workflow", label: "Workflow", count: null },
    { value: "findings", label: "Findings", count: run ? pendingFindings : null },
  ];

  return (
    <section className="workspace" aria-labelledby="workspace-title">
      <button className="back-link" onClick={onBack} type="button"><ArrowLeftIcon />{backLabel}</button>

      <header className="workspace-header">
        <div className="pr-status open"><PullIcon size={18} /></div>
        <div className="workspace-title">
          <div className="pr-title-line"><h2 id="workspace-title">{pullRequest.title}</h2>{pullRequest.draft && <span className="draft-badge">Draft</span>}</div>
          <p>{pullRequest.repository_full_name} · #{pullRequest.number} · by @{pullRequest.user.login} · updated {relativeDate(pullRequest.updated_at)}</p>
          <div className="branch-line"><code>{pullRequest.head.ref}</code><span>→</span><code>{pullRequest.base.ref}</code></div>
        </div>
        <div className="workspace-actions">
          <button className="select-all-button with-icon" onClick={() => openUrl(pullRequest.html_url)} type="button"><ExternalLinkIcon />GitHub</button>
          {running && run ? (
            <button className="select-all-button" onClick={() => cancel(run.id)} type="button">Cancel run</button>
          ) : (
            <button
              className="load-button"
              disabled={!skillCount || applying}
              onClick={startRun}
              title={applying
                ? "Wait for Claude Code to finish applying findings."
                : run?.application?.changes && !run.application.pushed
                  ? "Runs each skill again in a fresh checkout. This discards the local changes from applying findings, which aren't pushed."
                  : "Runs each skill with Claude Code in a checkout of this pull request."}
              type="button"
            >
              <PlayIcon />Run workflow
            </button>
          )}
        </div>
      </header>

      <div className="workspace-tabs filter-tabs" role="tablist" aria-label="Workflow sections">
        {tabs.map((option) => (
          <button aria-selected={tab === option.value} className={tab === option.value ? "selected" : ""} key={option.value} onClick={() => setTab(option.value)} role="tab" type="button">
            {option.label}{option.count !== null && <span>{option.count}</span>}
          </button>
        ))}
        {run && <RunStatus run={run} running={running} />}
      </div>
      {run?.error && <p className="run-error" role="alert">{run.error}</p>}
      {run && running && <StepQuestions run={run} />}
      {!running && since.kind === "newCommits" && <ChangesSinceRunPanel pullRequest={pullRequest} run={since.run} state={changes} />}

      {(tab === "skills" || tab === "workflow") && <WorkflowTemplates
        onSaved={workflowActions.rememberTemplate}
        onUse={workflowActions.copyTemplate}
        sourceTemplateId={templateId}
        workflow={workflow}
      />}
      {tab === "skills" && <SkillAssignment actions={workflowActions} onOpenGraph={() => setTab("workflow")} workflow={workflow} />}
      {tab === "workflow" && <WorkflowEditor actions={workflowActions} stepsByNode={stepsByNode} workflow={workflow} />}
      {tab === "findings" && (run ? (
        <FindingsReview
          applying={applying}
          onApply={() => applyQueued(pullRequest, run)}
          onCancelApply={cancel}
          onCancelCheck={cancel}
          onDoubleCheck={(finding, checker) => doubleCheck(pullRequest, run, finding, checker)}
          onExplain={(finding, explanationId, checker) => explain(pullRequest, run, finding, explanationId, checker)}
          onDecide={decide}
          onPlan={planFinding}
          onPublished={(review) => recordPublished(run.id, review)}
          onPushed={(commit) => recordPush(run.id, commit)}
          pullRequest={pullRequest}
          run={run}
          running={running}
        />
      ) : (
        <div className="panel"><div className="no-repositories">
          <h3>No findings yet</h3>
          <p>{skillCount ? "Run the workflow to see what its review skills report." : "Assign skills to this pull request, then run its workflow."}</p>
        </div></div>
      ))}
    </section>
  );
}

function RunStatus({ run, running }: { run: WorkflowRun; running: boolean }) {
  const finishedSteps = run.steps.filter((step) => !["waiting", "running", "needsInput"].includes(step.status)).length;
  const cost = totalCostUsd(run);
  const parts = running
    ? [run.statusMessage ?? "Running…", `${finishedSteps} of ${run.steps.length} done`]
    : [`Last run finished ${relativeDate(run.finishedAt ?? run.startedAt)}`];
  if (run.startedByWatch) parts.unshift(`Started by a review watch (${run.startedByWatch.templateName})`);
  if (cost > 0) parts.push(formatCost(cost));
  return (
    <span className="run-status" title={run.worktreePath ? `Checked out at ${run.worktreePath}` : undefined}>
      {running && <span className="spinner" />}
      {parts.join(" · ")}
    </span>
  );
}
