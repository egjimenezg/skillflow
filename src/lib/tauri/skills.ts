import { invoke } from "@tauri-apps/api/core";

import type { SkillInventory } from "./types";

/** Reads the skills in the user's `~/.claude/skills`. */
export async function readSkillInventory(): Promise<SkillInventory> {
  return invoke<SkillInventory>("read_skill_inventory");
}
