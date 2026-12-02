import { useCallback, useEffect, useMemo, useState } from "react";

import { commandErrorMessage } from "../../lib/tauri/github";
import { readSkillInventory } from "../../lib/tauri/skills";
import type { Skill } from "../../lib/tauri/types";

/** Owns the inventory read from the user's `~/.claude/skills`. */
export function useSkillInventory() {
  const [root, setRoot] = useState<string | null>(null);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [query, setQuery] = useState("");
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState("");
  const [hasScanned, setHasScanned] = useState(false);

  const scan = useCallback(async () => {
    setScanning(true);
    setError("");
    try {
      const inventory = await readSkillInventory();
      setSkills(inventory.skills);
      setRoot(inventory.root);
      setHasScanned(true);
    } catch (reason) {
      setSkills([]);
      setHasScanned(false);
      setError(commandErrorMessage(reason, "Could not read your skills folder."));
    } finally {
      setScanning(false);
    }
  }, []);

  useEffect(() => {
    void scan();
  }, [scan]);

  const visibleSkills = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) return skills;
    return skills.filter(
      (skill) =>
        skill.name.toLowerCase().includes(normalized)
        || skill.description.toLowerCase().includes(normalized),
    );
  }, [query, skills]);

  return {
    root, skills, visibleSkills, query, setQuery,
    scanning, error, hasScanned, rescan: scan,
  };
}
