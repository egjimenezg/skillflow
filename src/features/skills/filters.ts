import type { Skill } from "../../lib/tauri/types";

export function filterSkills(skills: Skill[], query: string) {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return skills;
  return skills.filter(
    (skill) =>
      skill.name.toLowerCase().includes(normalized)
      || skill.description.toLowerCase().includes(normalized)
      || Boolean(skill.plugin?.toLowerCase().includes(normalized)),
  );
}
