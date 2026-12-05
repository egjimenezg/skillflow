import { useCallback, useEffect, useState } from "react";

import { commandErrorMessage } from "../../../lib/tauri/github";
import { readSkillInventory } from "../../../lib/tauri/skills";
import type { Skill } from "../../../lib/tauri/types";

/** Owns the inventory of the user's `~/.claude/skills` and their enabled plugins' skills. */
export function useSkillInventory() {
  const [root, setRoot] = useState<string | null>(null);
  const [plugins, setPlugins] = useState<string[]>([]);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [problems, setProblems] = useState<string[]>([]);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState("");
  const [hasScanned, setHasScanned] = useState(false);

  const scan = useCallback(async () => {
    setScanning(true);
    setError("");
    try {
      const inventory = await readSkillInventory();
      setSkills(inventory.skills);
      setPlugins(inventory.plugins);
      setProblems(inventory.problems);
      setRoot(inventory.root);
      setHasScanned(true);
    } catch (reason) {
      setSkills([]);
      setPlugins([]);
      setProblems([]);
      setHasScanned(false);
      setError(commandErrorMessage(reason, "Could not read your skills folder."));
    } finally {
      setScanning(false);
    }
  }, []);

  useEffect(() => {
    void scan();
  }, [scan]);

  return { root, plugins, skills, problems, scanning, error, hasScanned, rescan: scan };
}
