import { useMemo, useState } from "react";

import { SearchIcon } from "../../../components/icons";
import type { Skill } from "../../../lib/tauri/types";
import { filterSkills } from "../../skills/filters";
import { useSharedSkillInventory } from "../../skills/hooks/useSharedSkillInventory";
import { inferSkillKind, skillKindLabels } from "../model/skillKind";
import type { Workflow } from "../model/types";

function assignmentCounts(workflow: Workflow) {
  const counts = new Map<string, number>();
  for (const node of Object.values(workflow.nodes)) counts.set(node.skillId, (counts.get(node.skillId) ?? 0) + 1);
  return counts;
}

/** Searchable list of the user's skills, each with an Add button. */
export function SkillPicker({ workflow, onPick, autoFocus = false }: {
  workflow: Workflow;
  onPick: (skill: Skill) => void;
  autoFocus?: boolean;
}) {
  const { skills, scanning, error, hasScanned } = useSharedSkillInventory();
  const [query, setQuery] = useState("");
  const visibleSkills = useMemo(() => filterSkills(skills, query), [query, skills]);
  const counts = useMemo(() => assignmentCounts(workflow), [workflow]);

  return (
    <div className="skill-picker">
      <div className="repo-search skill-picker-search">
        <SearchIcon />
        <input aria-label="Search skills to add" autoFocus={autoFocus} onChange={(event) => setQuery(event.target.value)} placeholder="Search your skills…" value={query} />
      </div>
      {error && <div className="error-message" role="alert">{error}</div>}
      <div className="skill-picker-list">
        {scanning && !hasScanned && <p className="picker-note"><span className="spinner dark" />Reading your skills…</p>}
        {hasScanned && !visibleSkills.length && (
          <p className="picker-note">{skills.length ? "No matching skills." : "No skills found in ~/.claude/skills or your enabled plugins."}</p>
        )}
        {visibleSkills.map((skill) => {
          const timesAssigned = counts.get(skill.id) ?? 0;
          const kind = inferSkillKind(skill);
          return (
            <div className="picker-row" key={skill.id}>
              <div className="picker-info">
                <div className="picker-title">
                  <strong>{skill.name}</strong>
                  {skill.plugin && <span className="plugin-badge" title={`From the ${skill.plugin} plugin`}>{skill.plugin}</span>}
                  <span className={`kind-badge ${kind}`}>{skillKindLabels[kind]}</span>
                </div>
                <p title={skill.description}>{skill.description || "No description"}</p>
              </div>
              <button aria-label={`Add ${skill.command} to the workflow`} className="add-skill-button" onClick={() => onPick(skill)} type="button">
                {timesAssigned ? `Add again · ${timesAssigned}` : "Add"}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
