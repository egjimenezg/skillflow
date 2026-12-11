import { describe, expect, it } from "vitest";

import type { ChangesSinceRun, CompletedRun, PullRequest } from "../../lib/tauri/types";
import { changesSummary, countWithNewCommits, sinceRun } from "./sinceRun";

function pullRequest(number: number, sha: string) {
  return { number, repository_full_name: "octo/app", head: { ref: "fix", sha, repo: null } } as unknown as PullRequest;
}

const ran: CompletedRun = { headSha: "aaa", finishedAt: "2026-12-10T09:00:00Z", startedBy: "you" };

describe("sinceRun", () => {
  it("compares the pull request's head with the commit its last run finished at", () => {
    const runs = { "octo/app#1": ran, "octo/app#2": ran };

    expect([sinceRun(pullRequest(1, "aaa"), runs), sinceRun(pullRequest(2, "bbb"), runs), sinceRun(pullRequest(3, "ccc"), runs)])
      .toEqual([{ kind: "unchanged", run: ran }, { kind: "newCommits", run: ran }, { kind: "neverRan" }]);
    expect(countWithNewCommits([pullRequest(1, "aaa"), pullRequest(2, "bbb"), pullRequest(3, "ccc")], runs)).toBe(1);
  });
});

describe("changesSummary", () => {
  const changes: ChangesSinceRun = {
    ranAt: "aaa", headSha: "bbb", rewritten: false, commits: [], commitCount: 2, diff: "",
    files: [{ path: "cart.ts", additions: 12, deletions: 3 }, { path: "logo.png", additions: null, deletions: null }, { path: "a.md", additions: 2, deletions: 0 }],
  };

  it("counts commits, files and lines", () => {
    expect([changesSummary(changes), changesSummary({ ...changes, rewritten: true, commitCount: 1, files: changes.files.slice(0, 1) })])
      .toEqual(["2 commits · 3 files · +14 −3", "force-pushed · 1 file · +12 −3"]);
  });
});
