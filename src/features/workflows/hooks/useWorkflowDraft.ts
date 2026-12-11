import { useMemo, useReducer, useState } from "react";

import { graphActions } from "../model/graphActions";
import { applyWorkflowChange } from "../model/workflowsReducer";
import type { Workflow } from "../types";

/**
 * A workflow edited on its own, outside any pull request, such as a saved
 * workflow in the Workflows view. Edits stay local until the caller saves
 * `workflow`; `changed` says whether there are any. Only the first `saved`
 * counts: remount the caller (with a `key`) to start from another.
 */
export function useWorkflowDraft(saved: Workflow) {
  const [initial] = useState(saved);
  const [workflow, apply] = useReducer(applyWorkflowChange, initial);
  const actions = useMemo(() => graphActions(apply), []);
  return { workflow, changed: workflow !== initial, actions };
}
