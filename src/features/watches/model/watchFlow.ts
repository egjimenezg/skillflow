import type { Watch } from "../types";
import { sinceLastRun } from "./watchSummaries";

/** The steps a pull request goes through in a review watch. */
export type WatchStageId = "waiting" | "run" | "alreadyRan" | "needsAttention" | "newCommits" | "secondReview" | "pickedAgain";

export type WatchStage = {
  id: WatchStageId;
  title: string;
  detail: string;
  /** The pull requests on this step after the latest check, by number. */
  pullRequests: number[];
  /** `idle` for a step that doesn't apply to this watch, such as a second review without a review skill. */
  tone: "neutral" | "running" | "good" | "warning" | "idle";
};

export type WatchFlowEdge = { from: WatchStageId; to: WatchStageId; label: string };

/**
 * How the watch treats a pull request, step by step, with the pull requests
 * its latest check left on each step. A pull request that already ran and got
 * new commits is eligible for a second review when the check's template has a
 * review skill; the user then picks it again for the next check.
 */
export function watchFlow(watch: Watch): { stages: WatchStage[]; edges: WatchFlowEdge[] } {
  const check = watch.checks[0];
  const template = watch.templateName ? `“${watch.templateName}”` : "its workflow";
  const changed = check?.alreadyRan.filter((pull) => sinceLastRun(pull, check).kind === "newCommits") ?? [];
  const unchanged = check?.alreadyRan.filter((pull) => !changed.includes(pull)) ?? [];
  const reviews = check?.templateReviews ?? false;
  const numbers = (pulls: { number: number }[] = []) => pulls.map((pull) => pull.number);

  const stages: WatchStage[] = [
    {
      id: "waiting",
      title: "Waiting on your review",
      detail: !check || check.waitingOnReview === null ? "Found at each check" : `${check.waitingOnReview} at the last check`,
      pullRequests: numbers([...(check?.started ?? []), ...(check?.alreadyRan ?? []), ...(check?.notStarted ?? []), ...(check?.needsAttention ?? [])]),
      tone: "neutral",
    },
    {
      id: "run",
      title: `Runs ${template}`,
      detail: `Oldest request first, up to ${watch.batchSize} per check`,
      pullRequests: numbers(check?.started),
      tone: "running",
    },
    {
      id: "alreadyRan",
      title: "Already ran",
      detail: "Skipped while nothing changes",
      pullRequests: numbers(unchanged),
      tone: "good",
    },
    {
      id: "needsAttention",
      title: "Needs attention",
      detail: "Failed twice at the same commit",
      pullRequests: numbers(check?.needsAttention),
      tone: "warning",
    },
    {
      id: "newCommits",
      title: "New commits",
      detail: "Changed since its last run",
      pullRequests: numbers(changed),
      tone: "neutral",
    },
    {
      id: "secondReview",
      title: reviews ? "Eligible for a second review" : "No second review",
      detail: reviews ? `${template} has a review skill` : `${template} has no review skill`,
      pullRequests: reviews ? numbers(changed) : [],
      tone: reviews ? "good" : "idle",
    },
    {
      id: "pickedAgain",
      title: "Picked again",
      detail: "Runs at the next check",
      pullRequests: watch.pickAgain.map((pick) => pick.number),
      tone: "running",
    },
  ];

  const edges: WatchFlowEdge[] = [
    { from: "waiting", to: "run", label: "a check picks it" },
    { from: "run", to: "alreadyRan", label: "every step succeeded" },
    { from: "run", to: "needsAttention", label: "failed twice" },
    { from: "alreadyRan", to: "newCommits", label: "new commits pushed" },
    { from: "newCommits", to: "secondReview", label: "review skill?" },
    { from: "secondReview", to: "pickedAgain", label: "you pick it" },
    { from: "needsAttention", to: "pickedAgain", label: "you pick it" },
    { from: "pickedAgain", to: "run", label: "next check" },
  ];
  return { stages, edges };
}
