import { createContext, type ReactNode } from "react";

import { useSkillInventory } from "./hooks/useSkillInventory";

type SkillInventoryState = ReturnType<typeof useSkillInventory>;

/** Read it through `useSharedSkillInventory`, not directly. */
export const SkillInventoryContext = createContext<SkillInventoryState | null>(null);

/**
 * Reads the user's skills once for the whole app, so the Skills view and the
 * workflow skill picker show the same inventory.
 */
export function SkillInventoryProvider({ children }: { children: ReactNode }) {
  const inventory = useSkillInventory();
  return <SkillInventoryContext.Provider value={inventory}>{children}</SkillInventoryContext.Provider>;
}
