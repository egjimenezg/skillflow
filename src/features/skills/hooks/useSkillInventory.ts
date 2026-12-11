import { useCallback, useEffect, useState } from "react";

import { commandErrorMessage } from "../../../lib/tauri/github";
import { addSkillFolder, readSkillInventory, removeSkillFolder } from "../../../lib/tauri/skills";
import type { SkillInventory } from "../../../lib/tauri/types";

// Stable stand-ins until the first scan, so memos over them don't rerun every render.
const notScanned: SkillInventory = { root: "", plugins: [], skills: [], folders: [], problems: [] };

/**
 * Owns the inventory of the user's skills: `~/.claude/skills`, their enabled
 * plugins' skills, and the skill folders they added. Adding or removing a
 * folder answers with the new inventory, so it never needs a rescan.
 */
export function useSkillInventory() {
  const [inventory, setInventory] = useState<SkillInventory | null>(null);
  const [scanning, setScanning] = useState(false);
  const [changingFolders, setChangingFolders] = useState(false);
  const [error, setError] = useState("");

  const scan = useCallback(async () => {
    setScanning(true);
    setError("");
    try {
      setInventory(await readSkillInventory());
    } catch (reason) {
      setInventory(null);
      setError(commandErrorMessage(reason, "Could not read your skills folder."));
    } finally {
      setScanning(false);
    }
  }, []);

  useEffect(() => {
    void scan();
  }, [scan]);

  const changeFolders = useCallback(async (change: () => Promise<SkillInventory | null>, fallback: string) => {
    setChangingFolders(true);
    setError("");
    try {
      const changed = await change();
      if (changed) setInventory(changed);
    } catch (reason) {
      setError(commandErrorMessage(reason, fallback));
    } finally {
      setChangingFolders(false);
    }
  }, []);

  /** Asks for a folder with the system's folder picker; cancelling it changes nothing. */
  const addFolder = useCallback(
    () => changeFolders(addSkillFolder, "The folder couldn't be added."),
    [changeFolders],
  );
  const removeFolder = useCallback(
    (path: string) => changeFolders(() => removeSkillFolder(path), "The folder couldn't be removed."),
    [changeFolders],
  );

  const { plugins, skills, folders, problems } = inventory ?? notScanned;
  return {
    root: inventory?.root ?? null,
    plugins,
    skills,
    folders,
    problems,
    scanning,
    changingFolders,
    error,
    hasScanned: inventory !== null,
    rescan: scan,
    addFolder,
    removeFolder,
  };
}
