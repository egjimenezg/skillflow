import { useContext } from "react";

import { SavedWorkContext } from "../SavedWorkProvider";

/** What earlier launches saved, and how to save what changes. */
export function useSavedWork() {
  const context = useContext(SavedWorkContext);
  if (!context) throw new Error("useSavedWork must be used inside <SavedWorkProvider>.");
  return context;
}
