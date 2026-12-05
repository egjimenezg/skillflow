import { useMemo } from "react";

import { useSharedSkillInventory } from "../../skills/hooks/useSharedSkillInventory";
import type { Workflow } from "../model/types";

/** Ids of nodes whose skill is no longer in `~/.claude/skills` (after a rescan, say). */
export function useMissingSkillNodes(workflow: Workflow) {
  const { skills, hasScanned } = useSharedSkillInventory();
  return useMemo(() => {
    if (!hasScanned) return new Set<string>();
    const installed = new Set(skills.map((skill) => skill.id));
    return new Set(Object.values(workflow.nodes).filter((node) => !installed.has(node.skillId)).map((node) => node.id));
  }, [hasScanned, skills, workflow]);
}
