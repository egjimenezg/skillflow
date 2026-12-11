import { useMemo, useState, type ReactNode } from "react";

import type { Skill, SkillFolder } from "../../lib/tauri/types";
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
          {skill.folder && <span className="plugin-badge folder" title={`From your ${skill.folder} skill folder`}>{skill.folder}</span>}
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

/**
 * Where skills are read from: `~/.claude/skills` always, and the folders the
 * user added with the system's folder picker.
 */
function SkillFolders({ root, folders, skills, busy, onAdd, onRemove }: {
  root: string | null;
  folders: SkillFolder[];
  skills: Skill[];
  busy: boolean;
  onAdd: () => void;
  onRemove: (path: string) => void;
}) {
  const countIn = (folder: SkillFolder) => skills.filter((skill) => skill.folder === folder.name).length;
  return (
    <div className="skill-folders" aria-label="Skill folders">
      <div className="skill-folder-row">
        <span className="skill-folder-info">
          <strong>Your skills</strong>
          <code className="skill-path">{root ? shortPath(root) : "~/.claude/skills"}</code>
        </span>
        <small>Always read</small>
      </div>
      {folders.map((folder) => (
        <div className="skill-folder-row" key={folder.path}>
          <span className="skill-folder-info">
            <strong>{folder.name}</strong>
            <code className="skill-path" title={folder.path}>{shortPath(folder.path)}</code>
          </span>
          <small title={`Workflow steps run these skills as /${folder.name}:<skill>`}>
            {countIn(folder)} skill{countIn(folder) === 1 ? "" : "s"} · /{folder.name}:…
          </small>
          <button className="link-button" disabled={busy} onClick={() => onRemove(folder.path)} type="button">Remove</button>
        </div>
      ))}
      <div className="skill-folder-actions">
        <button className="select-all-button" disabled={busy} onClick={onAdd} type="button">
          {busy ? <><span className="spinner dark" />Waiting for the folder…</> : "Add skill folder…"}
        </button>
        <small>Skills directly inside an added folder are listed, and workflow steps run them as <code>/&lt;folder&gt;:&lt;skill&gt;</code>.</small>
      </div>
    </div>
  );
}

export function SkillInventory({ searchIcon }: { searchIcon: ReactNode }) {
  const {
    root, plugins, skills, folders, problems, scanning, changingFolders, error, hasScanned, rescan, addFolder, removeFolder,
  } = useSharedSkillInventory();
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
              ? <>Reading <code className="skill-path">{shortPath(root)}</code>{folders.length > 0 && <>, {folders.length} added folder{folders.length === 1 ? "" : "s"}</>}{plugins.length > 0 && <> and the {plugins.join(", ")} plugin{plugins.length === 1 ? "" : "s"}</>}</>
              : "Reading your installed skills."}
          </p>
        </div>
        <div className="skill-header-actions">
          <button className="select-all-button" disabled={scanning} onClick={rescan} type="button">
            {scanning ? <><span className="spinner" />Reading…</> : "Rescan"}
          </button>
        </div>
      </div>

      <SkillFolders busy={changingFolders} folders={folders} onAdd={addFolder} onRemove={removeFolder} root={root} skills={skills} />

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
                  : "No SKILL.md files were found in your ~/.claude/skills folder, your skill folders or your enabled plugins."}
              </p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
