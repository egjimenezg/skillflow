import { useMemo, useState, type ReactNode } from "react";

import type { Skill } from "../../lib/tauri/types";
import { filterSkills } from "./filters";
import { useSharedSkillInventory } from "./hooks/useSharedSkillInventory";

/** Shortens a long absolute path for display, keeping the meaningful tail. */
export function shortPath(path: string, home = "") {
  const withoutHome = home && path.startsWith(home) ? `~${path.slice(home.length)}` : path;
  const segments = withoutHome.split("/");
  return segments.length > 4 ? `…/${segments.slice(-3).join("/")}` : withoutHome;
}

function SkillRow({ skill }: { skill: Skill }) {
  return (
    <div className="skill-row">
      <div className="skill-info">
        <div className="skill-title-line">
          <strong>{skill.name}</strong>
          {skill.plugin && <span className="plugin-badge" title={`From the ${skill.plugin} plugin`}>{skill.plugin}</span>}
          {skill.user_invocable && <span className="invocable-badge">/{skill.command}</span>}
        </div>
        <p>{skill.description || "No description"}</p>
        <code className="skill-path">{shortPath(skill.source)}</code>
      </div>
      {skill.allowed_tools.length > 0 && (
        <span className="tool-count" title={skill.allowed_tools.join(", ")}>
          {skill.allowed_tools.length} tool{skill.allowed_tools.length === 1 ? "" : "s"}
        </span>
      )}
    </div>
  );
}

export function SkillInventory({ searchIcon }: { searchIcon: ReactNode }) {
  const { root, plugins, skills, problems, scanning, error, hasScanned, rescan } = useSharedSkillInventory();
  const [query, setQuery] = useState("");
  const visibleSkills = useMemo(() => filterSkills(skills, query), [query, skills]);

  return (
    <section className="repository-card" aria-labelledby="skills-title">
      <div className="repository-header">
        <div>
          <p className="section-kicker">SKILLS</p>
          <h2 id="skills-title">Skill inventory</h2>
          <p>
            {root
              ? <>Reading <code className="skill-path">{shortPath(root)}</code>{plugins.length > 0 && <> and the {plugins.join(", ")} plugin{plugins.length === 1 ? "" : "s"}</>}</>
              : "Reading your installed skills."}
          </p>
        </div>
        <div className="skill-header-actions">
          <button className="select-all-button" disabled={scanning} onClick={rescan} type="button">
            {scanning ? <><span className="spinner" />Reading…</> : "Rescan"}
          </button>
        </div>
      </div>

      {error && <div className="error-message" role="alert">{error}</div>}
      {problems.map((problem) => <div className="error-message" key={problem} role="alert">{problem}</div>)}

      {hasScanned && skills.length > 0 && (
        <div className="repository-toolbar">
          <div className="repo-search">
            {searchIcon}
            <input
              aria-label="Search skills"
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search skills…"
              value={query}
            />
          </div>
          <span className="selection-count">
            {visibleSkills.length} of {skills.length} skill{skills.length === 1 ? "" : "s"}
          </span>
        </div>
      )}

      {hasScanned && (
        <div className="repository-list" aria-live="polite">
          {visibleSkills.length ? (
            visibleSkills.map((skill) => <SkillRow key={skill.id} skill={skill} />)
          ) : (
            <div className="no-repositories">
              <h3>{skills.length ? "No matching skills" : "No skills found"}</h3>
              <p>
                {skills.length
                  ? "Try a different search term."
                  : "No SKILL.md files were found in your ~/.claude/skills folder or your enabled plugins."}
              </p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
