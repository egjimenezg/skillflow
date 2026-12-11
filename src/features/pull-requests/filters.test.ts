import { describe, expect, it } from "vitest";

import type { PullRequest } from "../../lib/tauri/types";
import { countByFilter, filterByInvolvement, filterPullRequests, reviewRequestSet } from "./filters";

function pullRequestBy(login: string, number: number, draft = false): PullRequest {
  return {
    id: number, number, title: `Change ${number}`, state: "open", draft, merged_at: null,
    created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z",
    html_url: `https://github.com/octo/app/pull/${number}`, repository_full_name: "octo/app",
    user: { login, avatar_url: "" }, head: { ref: "feature", sha: "abc", repo: { full_name: "octo/app" } }, base: { ref: "main" },
  };
}

const pullRequests = [pullRequestBy("Octocat", 1), pullRequestBy("hubot", 2, true), pullRequestBy("monalisa", 3)];
const noReviewRequests = reviewRequestSet([]);

describe("filterByInvolvement", () => {
  it("keeps everyone's pull requests by default", () => {
    expect(filterByInvolvement(pullRequests, "everyone", "octocat", noReviewRequests).map((pr) => pr.number)).toEqual([1, 2, 3]);
  });

  it("keeps only the viewer's pull requests, ignoring login case", () => {
    expect(filterByInvolvement(pullRequests, "mine", "octocat", noReviewRequests).map((pr) => pr.number)).toEqual([1]);
  });

  it("keeps the pull requests waiting on the viewer's review, ignoring repository case", () => {
    const requested = reviewRequestSet(["Octo/App#2", "octo/app#3"]);
    expect(filterByInvolvement(pullRequests, "reviewRequested", "octocat", requested).map((pr) => pr.number)).toEqual([2, 3]);
  });
});

describe("filterPullRequests", () => {
  it("matches the author's login in the search query", () => {
    expect(filterPullRequests(pullRequests, "all", "hub").map((pr) => pr.number)).toEqual([2]);
  });

  it("tells drafts from pull requests ready for review", () => {
    expect({
      ready: filterPullRequests(pullRequests, "ready", "").map((pr) => pr.number),
      draft: filterPullRequests(pullRequests, "draft", "").map((pr) => pr.number),
    }).toEqual({ ready: [1, 3], draft: [2] });
  });
});

describe("countByFilter", () => {
  it("counts drafts and ready pull requests", () => {
    expect(countByFilter(pullRequests)).toEqual({ all: 3, ready: 2, draft: 1 });
  });
});
