import type { PullRequest } from "../../lib/tauri/types";
import { pullRequestKey } from "./identity";

/** Only open pull requests are loaded, so the list tells drafts from the rest. */
export type Filter = "all" | "ready" | "draft";

export const filters: { label: string; value: Filter }[] = [
  { label: "All", value: "all" },
  { label: "Ready", value: "ready" },
  { label: "Draft", value: "draft" },
];

/** Whose pull requests the list shows; status counts follow this choice. */
export type InvolvementFilter = "everyone" | "mine" | "reviewRequested";

export const involvementFilters: { label: string; value: InvolvementFilter }[] = [
  { label: "Everyone", value: "everyone" },
  { label: "Mine", value: "mine" },
  { label: "Review requested", value: "reviewRequested" },
];

/**
 * The pull requests waiting on the viewer's review, from `listReviewRequests`.
 * GitHub names are case-insensitive, so the keys are kept lowercase.
 */
export function reviewRequestSet(keys: string[]): ReadonlySet<string> {
  return new Set(keys.map((key) => key.toLowerCase()));
}

export function isReviewRequested(pullRequest: PullRequest, reviewRequests: ReadonlySet<string>) {
  return reviewRequests.has(pullRequestKey(pullRequest).toLowerCase());
}

/** GitHub logins are case-insensitive. */
export function isAuthoredBy(pullRequest: PullRequest, login: string) {
  return pullRequest.user.login.toLowerCase() === login.toLowerCase();
}

export function filterByInvolvement(
  pullRequests: PullRequest[],
  involvement: InvolvementFilter,
  viewerLogin: string,
  reviewRequests: ReadonlySet<string>,
) {
  switch (involvement) {
    case "everyone":
      return pullRequests;
    case "mine":
      return pullRequests.filter((pullRequest) => isAuthoredBy(pullRequest, viewerLogin));
    case "reviewRequested":
      return pullRequests.filter((pullRequest) => isReviewRequested(pullRequest, reviewRequests));
  }
}

export function pullRequestStatus(pullRequest: PullRequest) {
  return pullRequest.merged_at ? "merged" : pullRequest.state;
}

export function matchesFilter(pullRequest: PullRequest, filter: Filter) {
  switch (filter) {
    case "all":
      return true;
    case "ready":
      return !pullRequest.draft;
    case "draft":
      return pullRequest.draft;
  }
}

export function matchesQuery(pullRequest: PullRequest, query: string) {
  const normalized = query.trim().toLowerCase();
  return !normalized
    || pullRequest.title.toLowerCase().includes(normalized)
    || pullRequest.repository_full_name.toLowerCase().includes(normalized)
    || pullRequest.user.login.toLowerCase().includes(normalized)
    || String(pullRequest.number).includes(normalized);
}

export function filterPullRequests(pullRequests: PullRequest[], filter: Filter, query: string) {
  return pullRequests.filter(
    (pullRequest) => matchesFilter(pullRequest, filter) && matchesQuery(pullRequest, query),
  );
}

export function countByFilter(pullRequests: PullRequest[]): Record<Filter, number> {
  const drafts = pullRequests.filter((pullRequest) => pullRequest.draft).length;
  return { all: pullRequests.length, ready: pullRequests.length - drafts, draft: drafts };
}
