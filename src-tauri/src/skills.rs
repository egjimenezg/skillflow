//! Reads the user's Claude Code skills (`~/.claude/skills`), the skills of
//! their enabled plugins (`plugins.rs`) and those of the skill folders they
//! added in Skillflow (`folders.rs`) into an inventory.
//!
//! A skill is a directory containing a `SKILL.md` whose YAML frontmatter
//! carries at least a `name` and a `description`.

use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;

pub mod folders;
mod plugins;

/// Skills nest a few levels under a marketplace or plugin root; this bounds the
/// walk so picking a large directory cannot wander the whole filesystem.
const MAX_DEPTH: usize = 8;
const MAX_SKILLS: usize = 500;

#[derive(Debug, Serialize, PartialEq)]
pub struct Skill {
    /// Path to the SKILL.md, and the inventory's stable identity.
    pub id: String,
    pub name: String,
    pub description: String,
    /// Directory holding the skill, shown to disambiguate same-named skills.
    pub source: String,
    pub user_invocable: bool,
    pub allowed_tools: Vec<String>,
    /// The plugin that provides the skill; `None` for one in `~/.claude/skills`.
    pub plugin: Option<String>,
    /// The name of the added skill folder that provides it (`folders.rs`).
    pub folder: Option<String>,
    /// The skill's `argument-hint`: what it expects as arguments, such as
    /// `[issue-number]`, shown where a workflow step's input is typed.
    pub argument_hint: Option<String>,
    /// What a workflow step runs it as: `/<command>`. A plugin's or an added
    /// folder's skills are namespaced, as `<plugin>:<name>`.
    pub command: String,
}

/// Splits `---`-delimited YAML frontmatter from the body.
fn frontmatter(contents: &str) -> Option<&str> {
    let rest = contents.strip_prefix("---")?.trim_start_matches(['\r']);
    let rest = rest.strip_prefix('\n')?;
    let end = rest.find("\n---")?;
    Some(&rest[..end])
}

fn unquote(value: &str) -> String {
    let value = value.trim();
    for quote in ['"', '\''] {
        if value.len() >= 2 && value.starts_with(quote) && value.ends_with(quote) {
            return value[1..value.len() - 1].to_string();
        }
    }
    value.to_string()
}

/// Reads the handful of scalar and sequence keys a skill declares.
///
/// Deliberately not a general YAML parser: it handles `key: value` scalars and
/// `- item` sequences, which is the whole of the SKILL.md frontmatter
/// convention. Anything else is skipped rather than treated as an error, so an
/// unusual file yields a partial entry instead of failing the whole scan.
fn parse_frontmatter(frontmatter: &str) -> (Vec<(String, String)>, Vec<(String, Vec<String>)>) {
    let mut scalars = Vec::new();
    let mut sequences: Vec<(String, Vec<String>)> = Vec::new();
    let mut current_key: Option<String> = None;

    for line in frontmatter.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }

        // A `- item` line continues the most recent key's sequence.
        if let Some(item) = trimmed.strip_prefix("- ") {
            if let Some(key) = &current_key {
                let item = unquote(item);
                match sequences.iter_mut().find(|(name, _)| name == key) {
                    Some((_, items)) => items.push(item),
                    None => sequences.push((key.clone(), vec![item])),
                }
            }
            continue;
        }

        // Indented non-sequence lines are continuations we do not model.
        if line.starts_with(char::is_whitespace) {
            continue;
        }

        let Some((key, value)) = trimmed.split_once(':') else {
            continue;
        };
        let key = key.trim().to_string();
        let value = value.trim();
        if value.is_empty() {
            // `key:` on its own opens a sequence on the following lines.
            current_key = Some(key);
        } else {
            scalars.push((key.clone(), unquote(value)));
            current_key = Some(key);
        }
    }

    (scalars, sequences)
}

fn read_skill(path: &Path) -> Option<Skill> {
    let contents = fs::read_to_string(path).ok()?;
    let (scalars, sequences) = parse_frontmatter(frontmatter(&contents)?);
    let scalar = |key: &str| {
        scalars
            .iter()
            .find(|(name, _)| name == key)
            .map(|(_, value)| value.clone())
    };

    let directory = path.parent()?;
    // A skill without a `name` falls back to its directory name, which is what
    // the loader itself uses.
    let name = scalar("name").filter(|value| !value.is_empty()).or_else(|| {
        directory
            .file_name()
            .map(|name| name.to_string_lossy().to_string())
    })?;

    Some(Skill {
        id: path.to_string_lossy().to_string(),
        command: name.clone(),
        plugin: None,
        folder: None,
        argument_hint: scalar("argument-hint").filter(|hint| !hint.is_empty()),
        name,
        description: scalar("description").unwrap_or_default(),
        source: directory.to_string_lossy().to_string(),
        user_invocable: scalar("user-invocable").is_some_and(|value| value == "true"),
        allowed_tools: sequences
            .iter()
            .find(|(key, _)| key == "allowed-tools")
            .map(|(_, items)| items.clone())
            .unwrap_or_default(),
    })
}

fn walk(directory: &Path, depth: usize, found: &mut Vec<Skill>) {
    if depth > MAX_DEPTH || found.len() >= MAX_SKILLS {
        return;
    }
    let Ok(entries) = fs::read_dir(directory) else {
        return;
    };

    let mut subdirectories = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        // Skip symlinks: they can point outside the chosen directory and can
        // form cycles the depth limit would only partly contain.
        let Ok(metadata) = fs::symlink_metadata(&path) else {
            continue;
        };
        if metadata.is_symlink() {
            continue;
        }

        if metadata.is_dir() {
            let hidden = path
                .file_name()
                .is_some_and(|name| name.to_string_lossy().starts_with('.'));
            // `.claude` is where skills legitimately live, so it is not skipped.
            if !hidden || path.file_name().is_some_and(|name| name == ".claude") {
                subdirectories.push(path);
            }
        } else if path.file_name().is_some_and(|name| name == "SKILL.md") {
            if let Some(skill) = read_skill(&path) {
                found.push(skill);
            }
        }
    }

    subdirectories.sort();
    for subdirectory in subdirectories {
        walk(&subdirectory, depth + 1, found);
    }
}

/// The user's skills inventory: where it was read from and what it holds.
#[derive(Debug, Serialize)]
pub struct Inventory {
    pub root: String,
    /// The enabled plugins whose skills are included.
    pub plugins: Vec<String>,
    pub skills: Vec<Skill>,
    /// The skill folders the user added, whether or not they still exist.
    pub folders: Vec<folders::SkillFolder>,
    /// Plugin files that couldn't be read, and added folders that are gone.
    /// The rest of the skills are listed anyway.
    pub problems: Vec<String>,
}

/// Where Claude Code keeps the skills installed for this user.
pub fn user_skills_directory(home: &Path) -> PathBuf {
    home.join(".claude").join("skills")
}

/// Reads the skills under `root`, those of the plugins enabled in
/// `claude_dir` (`~/.claude`) and those of the added `folders`, sorted by name.
///
/// A missing directory means no skills have been installed yet, so it yields
/// an empty inventory rather than an error.
pub fn read_inventory(root: &Path, claude_dir: &Path, folders: Vec<folders::SkillFolder>) -> Result<Inventory, String> {
    let mut skills = if root.exists() { scan(root)? } else { Vec::new() };
    let mut plugins = plugins::read(claude_dir);
    skills.extend(plugins.skills);
    let (folder_skills, folder_problems) = folders::read(&folders);
    skills.extend(folder_skills);
    plugins.problems.extend(folder_problems);
    sort_by_name(&mut skills);
    Ok(Inventory {
        root: root.to_string_lossy().to_string(),
        plugins: plugins.plugins,
        skills,
        folders,
        problems: plugins.problems,
    })
}

/// The names of the enabled plugins that provide skills, which an added
/// folder's name must not shadow.
pub fn enabled_plugin_names(claude_dir: &Path) -> Vec<String> {
    plugins::read(claude_dir).plugins
}

fn sort_by_name(skills: &mut [Skill]) {
    skills.sort_by(|left, right| {
        left.name
            .to_lowercase()
            .cmp(&right.name.to_lowercase())
            .then_with(|| left.id.cmp(&right.id))
    });
}

fn scan(root: &Path) -> Result<Vec<Skill>, String> {
    if !root.is_dir() {
        return Err(format!("{} is not a directory.", root.display()));
    }

    let mut found = Vec::new();
    walk(root, 0, &mut found);
    sort_by_name(&mut found);
    Ok(found)
}

#[cfg(test)]
mod tests;
