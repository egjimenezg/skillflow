import { createContext, useContext, type ReactNode } from "react";

import { useSkillInventory } from "./useSkillInventory";

type SkillInventoryState = ReturnType<typeof useSkillInventory>;

const SkillInventoryContext = createContext<SkillInventoryState | null>(null);

/**
 * Scans `~/.claude/skills` once for the whole app, so the Skills view and the
 * workflow skill picker show the same inventory.
 */
export function SkillInventoryProvider({ children }: { children: ReactNode }) {
  const inventory = useSkillInventory();
  return <SkillInventoryContext.Provider value={inventory}>{children}</SkillInventoryContext.Provider>;
}

export function useSharedSkillInventory() {
  const inventory = useContext(SkillInventoryContext);
  if (!inventory) throw new Error("useSharedSkillInventory must be used inside <SkillInventoryProvider>.");
  return inventory;
}
