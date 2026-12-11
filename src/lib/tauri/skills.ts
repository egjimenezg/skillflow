import { invoke } from "@tauri-apps/api/core";

import type { SkillInventory } from "./types";

/** Reads the skills in `~/.claude/skills`, the enabled plugins and the added skill folders. */
export async function readSkillInventory(): Promise<SkillInventory> {
  return invoke<SkillInventory>("read_skill_inventory");
}

/**
 * Opens the system's folder picker (from Rust, so this window never names a
 * path) and adds the chosen folder. Resolves with the new inventory, or `null`
 * when the picker is cancelled.
 * @throws When the folder is already listed or can't be read.
 */
export async function addSkillFolder(): Promise<SkillInventory | null> {
  return invoke<SkillInventory | null>("add_skill_folder");
}

/** Stops reading an added folder; the folder itself is left alone. Resolves with the new inventory. */
export async function removeSkillFolder(path: string): Promise<SkillInventory> {
  return invoke<SkillInventory>("remove_skill_folder", { path });
}
