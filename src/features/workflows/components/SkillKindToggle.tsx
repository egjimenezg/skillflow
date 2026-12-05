import { skillKindLabels } from "../model/skillKind";
import type { SkillKind } from "../model/types";

const kinds: SkillKind[] = ["transform", "review"];

export function SkillKindToggle({ kind, onChange }: { kind: SkillKind; onChange: (kind: SkillKind) => void }) {
  return (
    <div aria-label="What this skill produces" className="kind-toggle" role="radiogroup">
      {kinds.map((option) => (
        <button aria-checked={kind === option} className={kind === option ? `selected ${option}` : ""} key={option} onClick={() => onChange(option)} role="radio" type="button">
          {skillKindLabels[option]}
        </button>
      ))}
    </div>
  );
}
