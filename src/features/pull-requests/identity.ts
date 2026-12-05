import type { PullRequest } from "../../lib/tauri/types";
import type { PullRequestKey } from "../workflows/model/types";

export function pullRequestKey(pullRequest: PullRequest): PullRequestKey {
  return `${pullRequest.repository_full_name}#${pullRequest.number}` as PullRequestKey;
}

/** Workflows are configured only for pull requests that can still change. */
export function acceptsWorkflow(pullRequest: PullRequest) {
  return pullRequest.state === "open" && !pullRequest.merged_at;
}
