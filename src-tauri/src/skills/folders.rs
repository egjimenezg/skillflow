//! Skill folders the user adds besides `~/.claude/skills`, such as a team's
//! shared skills or a repository's `.claude/skills`.
//!
//! A workflow step can't load skills from just any folder: it reads only the
//! user's settings (`--setting-sources user`), and then `--add-dir` brings no
//! skills along. A plugin given with `--plugin-dir` does load, so each folder
//! runs as a small plugin that Skillflow writes into its data folder: a
//! manifest with the folder's name and a `skills` link to the folder. Only
//! skills come through that link, never hooks or MCP servers kept next to
//! them. Like a plugin's skills, a folder's skills are the folders directly
//! inside it, and each runs as `/<name>:<skill>`.

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::json;

use super::{plugins, read_skill, Skill, MAX_SKILLS};
use crate::store::{JsonFile, Versioned};

/// Where the plugins Skillflow writes for the folders live, in its data folder.
const PLUGINS_FOLDER: &str = "skill-folders";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SkillFolder {
    /// Absolute and resolved, so the same folder can't be added twice.
    pub path: String,
    /// The plugin name its skills run under: `/<name>:<skill>`. Unique among
    /// the folders and the enabled plugins when the folder was added.
    pub name: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct SkillFolders {
    #[serde(default)]
    version: u32,
    #[serde(default)]
    pub folders: Vec<SkillFolder>,
}

impl Versioned for SkillFolders {
    const CURRENT: u32 = 1;
    fn version(&self) -> u32 {
        self.version
    }
    fn set_version(&mut self, version: u32) {
        self.version = version;
    }
}

pub type SkillFoldersFile = JsonFile<SkillFolders>;

/// Adds `folder`, named after it, unless it is `~/.claude/skills` (always
/// read) or already added. `taken_names` are the enabled plugins' names, which
/// a folder's name must not shadow.
pub fn add(file: &SkillFoldersFile, folder: &Path, user_skills: &Path, taken_names: &[String]) -> Result<SkillFolder, String> {
    let resolved = folder
        .canonicalize()
        .map_err(|error| format!("Skillflow couldn't open {}: {error}", folder.display()))?;
    if !resolved.is_dir() {
        return Err(format!("{} isn't a folder.", resolved.display()));
    }
    if user_skills.canonicalize().is_ok_and(|user_skills| user_skills == resolved) {
        return Err(format!("{} is your own skills folder, which Skillflow always reads.", resolved.display()));
    }
    let path = resolved.to_string_lossy().into_owned();
    file.update(|stored| {
        if stored.folders.iter().any(|existing| existing.path == path) {
            return Err(format!("{path} is already in your skill folders."));
        }
        let mut taken: Vec<&str> = taken_names.iter().map(String::as_str).collect();
        taken.extend(stored.folders.iter().map(|existing| existing.name.as_str()));
        let added = SkillFolder { name: unique_name(&plugin_name(&resolved), &taken), path: path.clone() };
        stored.folders.push(added.clone());
        Ok(added)
    })
}

/// Forgets the folder with this path, and the plugin written for it. The
/// folder itself is never touched.
pub fn remove(file: &SkillFoldersFile, data_dir: &Path, path: &str) -> Result<(), String> {
    let removed = file.update(|stored| {
        let index = stored
            .folders
            .iter()
            .position(|folder| folder.path == path)
            .ok_or_else(|| format!("{path} isn't in your skill folders."))?;
        Ok(stored.folders.remove(index))
    })?;
    let plugin = data_dir.join(PLUGINS_FOLDER).join(&removed.name);
    // `remove_dir_all` removes the `skills` link, not the folder it points to.
    match fs::remove_dir_all(&plugin) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(format!(
            "{path} was removed from your skill folders, but Skillflow couldn't delete {}: {error}",
            plugin.display()
        )),
        _ => Ok(()),
    }
}

/// The skills directly inside each folder, as their plugin runs them, and a
/// problem for each folder that is gone.
pub fn read(folders: &[SkillFolder]) -> (Vec<Skill>, Vec<String>) {
    let mut skills = Vec::new();
    let mut problems = Vec::new();
    for folder in folders {
        let path = Path::new(&folder.path);
        if !path.is_dir() {
            problems.push(format!(
                "The skill folder {} is missing, so its skills aren't listed. Restore it, or remove it from your skill folders.",
                folder.path
            ));
            continue;
        }
        let mut files = plugins::skills_in(path);
        files.sort();
        files.truncate(MAX_SKILLS);
        skills.extend(files.iter().filter_map(|file| read_skill(file)).map(|mut skill| {
            skill.command = format!("{}:{}", folder.name, skill.name);
            skill.folder = Some(folder.name.clone());
            skill
        }));
    }
    (skills, problems)
}

/// Writes the plugin of each folder that still exists, and returns their
/// paths for `--plugin-dir`.
pub fn plugin_directories(folders: &[SkillFolder], data_dir: &Path) -> Result<Vec<PathBuf>, String> {
    folders
        .iter()
        .filter(|folder| Path::new(&folder.path).is_dir())
        .map(|folder| {
            let plugin = data_dir.join(PLUGINS_FOLDER).join(&folder.name);
            write_plugin(&plugin, folder).map_err(|error| {
                format!("Skillflow couldn't prepare the skill folder {} for Claude Code: {error}", folder.path)
            })?;
            Ok(plugin)
        })
        .collect()
}

fn write_plugin(plugin: &Path, folder: &SkillFolder) -> std::io::Result<()> {
    let manifest_folder = plugin.join(".claude-plugin");
    fs::create_dir_all(&manifest_folder)?;
    let manifest = json!({ "name": folder.name, "description": format!("The skills in {}, added in Skillflow.", folder.path) });
    fs::write(manifest_folder.join("plugin.json"), manifest.to_string())?;

    // Replaced every time, in case the folder was removed and added again.
    let link = plugin.join("skills");
    if fs::symlink_metadata(&link).is_ok() {
        fs::remove_file(&link)?;
    }
    link_folder(Path::new(&folder.path), &link)
}

#[cfg(unix)]
fn link_folder(folder: &Path, link: &Path) -> std::io::Result<()> {
    std::os::unix::fs::symlink(folder, link)
}

#[cfg(windows)]
fn link_folder(folder: &Path, link: &Path) -> std::io::Result<()> {
    std::os::windows::fs::symlink_dir(folder, link)
}

/// A name from the folder's path that reads well as a command prefix. Names
/// every skills folder shares, such as `.claude/skills`, are skipped, so a
/// repository's `.claude/skills` is named after the repository.
pub fn plugin_name(folder: &Path) -> String {
    folder
        .components()
        .rev()
        .filter_map(|component| match component {
            std::path::Component::Normal(name) => Some(slug(&name.to_string_lossy())),
            _ => None,
        })
        .find(|name| !name.is_empty() && name != "skills" && name != "claude")
        .unwrap_or_else(|| "skills".to_string())
}

/// Lowercase letters, digits and single dashes: always a valid command prefix.
fn slug(name: &str) -> String {
    let mut slug = String::new();
    for character in name.chars() {
        if character.is_ascii_alphanumeric() {
            slug.push(character.to_ascii_lowercase());
        } else if !slug.is_empty() && !slug.ends_with('-') {
            slug.push('-');
        }
    }
    slug.trim_end_matches('-').to_string()
}

/// `base`, or `base-2`, `base-3`… when it is taken (case ignored).
pub fn unique_name(base: &str, taken: &[&str]) -> String {
    let is_taken = |name: &str| taken.iter().any(|other| other.eq_ignore_ascii_case(name));
    if !is_taken(base) {
        return base.to_string();
    }
    (2..)
        .map(|suffix| format!("{base}-{suffix}"))
        .find(|name| !is_taken(name))
        .expect("some suffix is free")
}

#[cfg(test)]
mod tests;
