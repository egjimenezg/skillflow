import { useCallback, useEffect, useState } from "react";

import { commandErrorMessage } from "../../../lib/tauri/github";
import { deleteWorkflowTemplate, listWorkflowTemplates, saveWorkflowTemplate } from "../../../lib/tauri/templates";
import type { WorkflowTemplate } from "../../../lib/tauri/types";
import { onWatchesChanged } from "../../../lib/tauri/watches";
import type { Workflow } from "../types";

/**
 * The saved workflow templates, kept current while mounted: Rust announces
 * template changes with the watches' change event. `save` and `remove`
 * reject with Rust's message, unchanged.
 */
export function useWorkflowTemplates() {
  const [templates, setTemplates] = useState<WorkflowTemplate[]>([]);
  const [error, setError] = useState("");

  const reload = useCallback(async () => {
    try {
      setTemplates(await listWorkflowTemplates());
      setError("");
    } catch (reason) {
      setError(commandErrorMessage(reason, "The workflow templates couldn't be read."));
    }
  }, []);

  useEffect(() => {
    void reload();
    const unlisten = onWatchesChanged(() => void reload());
    return () => void unlisten.then((stop) => stop());
  }, [reload]);

  const save = useCallback(async (name: string, workflow: Workflow, overwriteId: string | null) => {
    const saved = await saveWorkflowTemplate({ id: overwriteId, name, workflow });
    await reload();
    return saved;
  }, [reload]);

  const remove = useCallback(async (templateId: string) => {
    await deleteWorkflowTemplate(templateId);
    await reload();
  }, [reload]);

  return { templates, error, save, remove };
}
