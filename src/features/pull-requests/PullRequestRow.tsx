import { ChevronRightIcon, PullIcon, WatchIcon } from "../../components/icons";
import { relativeDate } from "../../lib/date";
import type { CompletedRun, PullRequest } from "../../lib/tauri/types";
import type { WatchedRun } from "../watches/types";
import { ChangesSinceRunLine } from "./ChangesSinceRun";
import { isAuthoredBy, isReviewRequested, pullRequestStatus } from "./filters";
import { useChangesSinceRun } from "./hooks/useChangesSinceRun";
import { acceptsWorkflow } from "./identity";
import { sinceRun } from "./sinceRun";

/** One pull request on the dashboard. One with commits pushed since its workflow last finished stands out. */
export function PullRequestRow({ pullRequest: pr, viewerLogin, reviewRequests, completedRuns, assignedSkills, watchedRun, onOpen }: {
  pullRequest: PullRequest;
  viewerLogin: string;
  reviewRequests: ReadonlySet<string>;
  completedRuns: Readonly<Record<string, CompletedRun>>;
  assignedSkills: number;
  watchedRun: WatchedRun | undefined;
  onOpen: () => void;
}) {
  const status = pullRequestStatus(pr);
  const since = sinceRun(pr, completedRuns);
  const changes = useChangesSinceRun(pr, since.kind === "newCommits" ? since.run : null);

  return (
    <button
      className={`pr-row ${since.kind === "newCommits" ? "new-commits" : ""}`}
      onClick={onOpen}
      title={acceptsWorkflow(pr) ? "Configure this pull request's skill workflow" : "Open on GitHub"}
      type="button"
    >
      <div className={`pr-status ${status}`}><PullIcon size={18} /></div>
      <div className="pr-details">
        <div className="pr-title-line">
          <h3>{pr.title}</h3>
          {pr.draft && <span className="draft-badge">Draft</span>}
          {assignedSkills > 0 && <span className="workflow-badge">{assignedSkills} skill{assignedSkills === 1 ? "" : "s"}</span>}
          {watchedRun && (
            <span className={`watch-badge ${watchedRun.state}`} title={`A review watch ran ${watchedRun.templateName ?? "a template"} on it ${relativeDate(watchedRun.startedAt)}`}>
              <WatchIcon size={10} />Watch
            </span>
          )}
          {since.kind === "newCommits" && (
            <span className="new-commits-badge" title={`Pushed to after its workflow finished ${relativeDate(since.run.finishedAt)}`}>New commits since your run</span>
          )}
          {since.kind === "unchanged" && (
            <span className="ran-badge" title={`Nothing was pushed since its workflow finished ${relativeDate(since.run.finishedAt)}`}>✓ Ran {relativeDate(since.run.finishedAt)}</span>
          )}
        </div>
        <p>
          {pr.repository_full_name} · #{pr.number} · <span className="pr-author"><img alt="" src={pr.user.avatar_url} />{isAuthoredBy(pr, viewerLogin) ? "you" : `@${pr.user.login}`}</span> · opened {relativeDate(pr.created_at)}
          {isReviewRequested(pr, reviewRequests) && <> · <span className="review-requested">your review requested</span></>}
        </p>
        {since.kind === "newCommits" && <p className="changes-since-line">Since your run: <ChangesSinceRunLine state={changes} /></p>}
        <div className="branch-line"><code>{pr.head.ref}</code><span>→</span><code>{pr.base.ref}</code></div>
      </div>
      <span className={`state-label ${status}`}><span />{status}</span>
      <span className="updated">Updated {relativeDate(pr.updated_at)}</span>
      <ChevronRightIcon />
    </button>
  );
}
