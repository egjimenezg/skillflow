import { invoke } from "@tauri-apps/api/core";

import type { ConnectionResponse, PullRequest, RestoredAccount } from "./types";

/**
 * Wraps the GitHub commands. Command names are stringly typed against Rust, so
 * every `invoke` lives in `src/lib/tauri/` and a rename in
 * `src-tauri/src/lib.rs` has exactly one place to follow it.
 *
 * The token is passed once, on connect, and is then owned by Rust. Every later
 * call addresses the account by id.
 */

export async function connectGitHubAccount(token: string): Promise<ConnectionResponse> {
  return invoke<ConnectionResponse>("connect_github_account", { token: token.trim() });
}

/**
 * Connects the account the GitHub CLI is logged in to (`gh auth login`). Every
 * later call for it runs through `gh`, so no token exists on Skillflow's side.
 */
export async function connectGitHubCliAccount(): Promise<ConnectionResponse> {
  return invoke<ConnectionResponse>("connect_github_cli_account");
}

/**
 * The accounts saved at earlier launches. Rust reconnects those connected
 * with the GitHub CLI if `gh` is still logged in as them; the rest need
 * reconnecting, with the reason. Done once per launch.
 */
export async function restoreGitHubAccounts(): Promise<RestoredAccount[]> {
  return invoke<RestoredAccount[]>("restore_github_accounts");
}

/** Forgets the account, and stops reconnecting it at launch. */
export async function disconnectGitHubAccount(accountId: number): Promise<void> {
  return invoke("disconnect_github_account", { accountId });
}

/** The open pull requests, drafts included, in the given repositories, whoever opened them. */
export async function listPullRequests(params: {
  accountId: number;
  repositories: string[];
}): Promise<PullRequest[]> {
  return invoke<PullRequest[]>("list_pull_requests", params);
}

/**
 * The open pull requests in the given repositories that wait on the account's
 * review, asked of it directly or of one of its teams, as `owner/name#number`.
 */
export async function listReviewRequests(params: {
  accountId: number;
  repositories: string[];
}): Promise<string[]> {
  return invoke<string[]>("list_review_requests", params);
}

/** One pull request, shaped like those `listPullRequests` gives, such as one a review watch ran on. */
export async function readPullRequest(params: { accountId: number; repository: string; number: number }): Promise<PullRequest> {
  return invoke("read_pull_request", params);
}

/** Commands reject with a plain string; anything else is unexpected. */
export function commandErrorMessage(reason: unknown, fallback: string) {
  return typeof reason === "string" ? reason : fallback;
}
