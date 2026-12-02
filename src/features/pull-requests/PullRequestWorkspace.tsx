import { openUrl } from "@tauri-apps/plugin-opener";
import { useMemo, useState } from "react";

import { ArrowLeftIcon, ExternalLinkIcon, PlayIcon, PullIcon } from "../../components/icons";
import { relativeDate } from "../../lib/date";
import type { PullRequest } from "../../lib/tauri/types";
import { FindingsReview } from "../workflow-runs/FindingsReview";
import type { StepStatus } from "../workflow-runs/types";
import { useWorkflowRun } from "../workflow-runs/WorkflowRunsProvider";
import { nodeCount } from "../workflows/graph";
import { SkillAssignment } from "../workflows/SkillAssignment";
import { WorkflowEditor } from "../workflows/WorkflowEditor";
import { useWorkflow } from "../workflows/WorkflowsProvider";
import { pullRequestKey } from "./identity";

type Tab = "skills" | "workflow" | "findings";

/** Configures, runs (mocked) and reviews the skill workflow of one open pull request. */
export function PullRequestWorkspace({ pullRequest, onBack }: { pullRequest: PullRequest; onBack: () => void }) {
  const key = pullRequestKey(pullRequest);
  const { workflow, ...workflowActions } = useWorkflow(key);
  const { run, running, start, decide, setAddressInNextUpdate } = useWorkflowRun(key);
  const [tab, setTab] = useState<Tab>("skills");

  const statusByNode = useMemo(
    () => new Map<string, StepStatus>((run?.steps ?? []).map((step) => [step.nodeId, step.status])),
    [run?.steps],
  );
  const skillCount = nodeCount(workflow);
  const pendingFindings = run ? run.findings.filter((finding) => run.reviews[finding.id]?.decision === "pending").length : 0;
  const completedSteps = run?.steps.filter((step) => step.status === "succeeded" || step.status === "failed").length ?? 0;

  function startRun() {
    start(workflow);
    setTab("workflow");
  }

  const tabs: { value: Tab; label: string; count: number | null }[] = [
    { value: "skills", label: "Skills", count: skillCount },
    { value: "workflow", label: "Workflow", count: null },
    { value: "findings", label: "Findings", count: run ? pendingFindings : null },
  ];

  return (
    <section className="workspace" aria-labelledby="workspace-title">
      <button className="back-link" onClick={onBack} type="button"><ArrowLeftIcon />All pull requests</button>

      <header className="workspace-header">
        <div className="pr-status open"><PullIcon size={18} /></div>
        <div className="workspace-title">
          <div className="pr-title-line"><h2 id="workspace-title">{pullRequest.title}</h2>{pullRequest.draft && <span className="draft-badge">Draft</span>}</div>
          <p>{pullRequest.repository_full_name} · #{pullRequest.number} · updated {relativeDate(pullRequest.updated_at)}</p>
          <div className="branch-line"><code>{pullRequest.head.ref}</code><span>→</span><code>{pullRequest.base.ref}</code></div>
        </div>
        <div className="workspace-actions">
          <button className="select-all-button with-icon" onClick={() => openUrl(pullRequest.html_url)} type="button"><ExternalLinkIcon />GitHub</button>
          <button className="load-button" disabled={!skillCount || running} onClick={startRun} title="Simulates a run with mock results; no skill is executed." type="button">
            {running ? <><span className="spinner" />Running {completedSteps + 1} of {run?.steps.length}…</> : <><PlayIcon />Run workflow <span className="mock-tag">mock</span></>}
          </button>
        </div>
      </header>

      <div className="workspace-tabs filter-tabs" role="tablist" aria-label="Workflow sections">
        {tabs.map((option) => (
          <button aria-selected={tab === option.value} className={tab === option.value ? "selected" : ""} key={option.value} onClick={() => setTab(option.value)} role="tab" type="button">
            {option.label}{option.count !== null && <span>{option.count}</span>}
          </button>
        ))}
        {run && (
          <span className="run-status">
            {running ? "Run in progress" : `Last run finished ${relativeDate(run.finishedAt ?? run.startedAt)}`} · mock results
          </span>
        )}
      </div>

      {tab === "skills" && <SkillAssignment actions={workflowActions} onOpenGraph={() => setTab("workflow")} workflow={workflow} />}
      {tab === "workflow" && <WorkflowEditor actions={workflowActions} statusByNode={statusByNode} workflow={workflow} />}
      {tab === "findings" && (run ? (
        <FindingsReview onDecide={decide} onSchedule={setAddressInNextUpdate} run={run} running={running} />
      ) : (
        <div className="panel"><div className="no-repositories">
          <h3>No findings yet</h3>
          <p>{skillCount ? "Run the workflow to see what its review skills report. Results are mock data for now." : "Assign skills to this pull request, then run its workflow."}</p>
        </div></div>
      ))}
    </section>
  );
}
