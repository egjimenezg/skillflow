import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

import type { WatchDraft, WatchesView, WatchRunEvent, WatchRunStarted } from "./types";

/** Event names mirror the constants in `src-tauri/src/watches.rs` and `watches/check.rs`. */
const CHANGED_EVENT = "watches-changed";
const RUN_STARTED_EVENT = "watch-run-started";
const RUN_EVENT = "watch-run-event";

export async function listWatches(): Promise<WatchesView> {
  return invoke("list_watches");
}

/** Creates a watch (`id: null`) or changes one. A new or changed schedule starts from now. */
export async function saveWatch(draft: WatchDraft): Promise<void> {
  return invoke("save_watch", { draft });
}

export async function setWatchEnabled(watchId: string, enabled: boolean): Promise<void> {
  return invoke("set_watch_enabled", { watchId, enabled });
}

/** @throws While the watch is checking. */
export async function deleteWatch(watchId: string): Promise<void> {
  return invoke("delete_watch", { watchId });
}

/** Starts a check now. Resolves once it is under way; its progress shows in the watch's history. */
export async function checkWatchNow(watchId: string): Promise<void> {
  return invoke("check_watch_now", { watchId });
}

/**
 * Has the next check pick a pull request that already finished a workflow
 * (`pick: true`), or not. With `reviewSince`, its review steps look only at
 * the changes since that commit.
 * @throws With `reviewSince`, when the watch's workflow has no review skill.
 */
export async function setPickAgain(watchId: string, number: number, pick: boolean, reviewSince: string | null = null): Promise<void> {
  return invoke("set_pick_again", { watchId, number, pick, reviewSince });
}

/** How many runs all watches together keep going at once. */
export async function setWatchRunLimit(limit: number): Promise<void> {
  return invoke("set_watch_run_limit", { limit });
}

/** Lets scheduled checks start, once the screen listens for the runs they start. */
export async function watchScreenReady(): Promise<void> {
  return invoke("watch_screen_ready");
}

/** Called whenever a watch, one of its checks or a template changes. */
export function onWatchesChanged(handler: () => void): Promise<UnlistenFn> {
  return listen(CHANGED_EVENT, () => handler());
}

export function onWatchRunStarted(handler: (started: WatchRunStarted) => void): Promise<UnlistenFn> {
  return listen<WatchRunStarted>(RUN_STARTED_EVENT, (event) => handler(event.payload));
}

export function onWatchRunEvent(handler: (event: WatchRunEvent) => void): Promise<UnlistenFn> {
  return listen<WatchRunEvent>(RUN_EVENT, (event) => handler(event.payload));
}
