import type { Skill } from "../../../lib/tauri/types";
import type { SkillKind } from "../types";

const REVIEW_NAME = /review|audit|lint/i;
const REVIEW_DESCRIPTION = /\bfindings?\b/i;

/**
 * Guesses whether a skill reports findings. SKILL.md has no field that says
 * so, so this is only the default for a new node; the user can change it.
 */
export function inferSkillKind(skill: Pick<Skill, "name" | "description">): SkillKind {
  return REVIEW_NAME.test(skill.name) || REVIEW_DESCRIPTION.test(skill.description) ? "review" : "transform";
}

export const skillKindLabels: Record<SkillKind, string> = {
  review: "Review",
  transform: "Transform",
};
