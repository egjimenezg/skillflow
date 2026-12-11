import type { ChangesSinceRun, CompletedRun, PullRequest } from "../../lib/tauri/types";
import { pullRequestKey } from "./identity";

/**
 * Where a pull request stands against its workflow's last finished run:
 * never finished one, unchanged since, or with commits pushed after it.
 */
export type SinceRun =
  | { kind: "neverRan" }
  | { kind: "unchanged"; run: CompletedRun }
  | { kind: "newCommits"; run: CompletedRun };

export function sinceRun(pullRequest: PullRequest, completedRuns: Readonly<Record<string, CompletedRun>>): SinceRun {
  const run = completedRuns[pullRequestKey(pullRequest)];
  if (!run) return { kind: "neverRan" };
  return run.headSha === pullRequest.head.sha ? { kind: "unchanged", run } : { kind: "newCommits", run };
}

export function countWithNewCommits(pullRequests: PullRequest[], completedRuns: Readonly<Record<string, CompletedRun>>) {
  return pullRequests.filter((pullRequest) => sinceRun(pullRequest, completedRuns).kind === "newCommits").length;
}

/** "2 commits · 3 files · +14 −3", or "force-pushed · …" when the branch was rewritten. */
export function changesSummary(changes: ChangesSinceRun) {
  const additions = changes.files.reduce((total, file) => total + (file.additions ?? 0), 0);
  const deletions = changes.files.reduce((total, file) => total + (file.deletions ?? 0), 0);
  const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
  return [
    changes.rewritten ? "force-pushed" : plural(changes.commitCount, "commit"),
    plural(changes.files.length, "file"),
    `+${additions} −${deletions}`,
  ].join(" · ");
}

/** GitHub's view of the pull request's changes between the two commits. */
export function changesUrl(pullRequest: PullRequest, changes: Pick<ChangesSinceRun, "ranAt" | "headSha">) {
  return `${pullRequest.html_url}/files/${changes.ranAt}..${changes.headSha}`;
}
