import { useContext } from "react";

import { SkillInventoryContext } from "../SkillInventoryProvider";

/** The app-wide skill inventory that `<SkillInventoryProvider>` scans once. */
export function useSharedSkillInventory() {
  const inventory = useContext(SkillInventoryContext);
  if (!inventory) throw new Error("useSharedSkillInventory must be used inside <SkillInventoryProvider>.");
  return inventory;
}
