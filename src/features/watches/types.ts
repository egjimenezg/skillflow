/**
 * Review watches: for a repository, Skillflow regularly finds the open pull
 * requests waiting on the account's review and runs a workflow template on
 * some of them. Watches live in Rust (`src-tauri/src/watches.rs`); the
 * webview shows and edits them.
 */
import type { WatchRunState } from "../../lib/tauri/types";

export type {
  AlreadyRan, CheckTrigger, PickAgain, NeedsAttention, ScheduleWindow, Watch, WatchCheck, WatchDraft, WatchesView, WatchRunState, WatchSchedule,
  WatchStartedRun, WeekDay,
} from "../../lib/tauri/types";

/** The latest run a watch started for one pull request, for the dashboard. */
export type WatchedRun = {
  watchId: string;
  repository: string;
  templateName: string | null;
  /** When the run started, or its check did while the run waited for a slot. */
  startedAt: string;
  state: WatchRunState;
};
