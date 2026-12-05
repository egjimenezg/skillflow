import { describe, expect, it } from "vitest";

import type { PullRequest } from "../../lib/tauri/types";
import { filterByAuthor, filterPullRequests } from "./filters";

function pullRequestBy(login: string, number: number): PullRequest {
  return {
    id: number, number, title: `Change ${number}`, state: "open", draft: false, merged_at: null,
    created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z",
    html_url: `https://github.com/octo/app/pull/${number}`, repository_full_name: "octo/app",
    user: { login, avatar_url: "" }, head: { ref: "feature", repo: { full_name: "octo/app" } }, base: { ref: "main" },
  };
}

const pullRequests = [pullRequestBy("Octocat", 1), pullRequestBy("hubot", 2)];

describe("filterByAuthor", () => {
  it("keeps everyone's pull requests by default", () => {
    expect(filterByAuthor(pullRequests, "everyone", "octocat").map((pr) => pr.number)).toEqual([1, 2]);
  });

  it("keeps only the viewer's pull requests, ignoring login case", () => {
    expect(filterByAuthor(pullRequests, "mine", "octocat").map((pr) => pr.number)).toEqual([1]);
  });
});

describe("filterPullRequests", () => {
  it("matches the author's login in the search query", () => {
    expect(filterPullRequests(pullRequests, "all", "hub").map((pr) => pr.number)).toEqual([2]);
  });
});
