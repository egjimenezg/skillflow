//! Finds the skills of the user's enabled Claude Code plugins.
//!
//! It follows the rules Claude Code loads them by for a workflow step, which
//! reads only the user's settings (`--setting-sources user`):
//! - a plugin counts when `~/.claude/settings.json` sets it to `true` in
//!   `enabledPlugins` and `~/.claude/plugins/installed_plugins.json` has a
//!   user-scope install of it;
//! - its skills are the folders directly under `skills/`, plus the folders its
//!   manifest (`.claude-plugin/plugin.json`) lists under `skills`. Other
//!   folders, such as a plugin's unreleased `skills/in-progress/…`, aren't
//!   loaded, so they aren't listed;
//! - Claude Code runs each one as `/<plugin>:<skill>`.

use std::fs;
use std::path::{Component, Path, PathBuf};

use serde_json::Value;

use super::{read_skill, Skill};

pub struct PluginSkills {
    /// Names of the enabled plugins that provide skills, sorted.
    pub plugins: Vec<String>,
    pub skills: Vec<Skill>,
    /// What couldn't be read, for the inventory to show.
    pub problems: Vec<String>,
}

pub fn read(claude_dir: &Path) -> PluginSkills {
    let mut found = PluginSkills { plugins: Vec::new(), skills: Vec::new(), problems: Vec::new() };
    let settings = claude_dir.join("settings.json");
    let installed = claude_dir.join("plugins").join("installed_plugins.json");
    let (Some(settings), Some(installed)) = (
        read_json(&settings, &mut found.problems),
        read_json(&installed, &mut found.problems),
    ) else {
        return found;
    };

    for key in enabled_plugins(&settings) {
        let Some(install_path) = user_install_path(&installed, &key) else {
            continue;
        };
        if !install_path.is_dir() {
            found.problems.push(format!(
                "The plugin {key} is enabled, but its files are missing from {}. Reinstall it with `claude plugin install {key}`.",
                install_path.display()
            ));
            continue;
        }
        let manifest = read_manifest(&install_path, &mut found.problems);
        let plugin = plugin_name(&key, manifest.as_ref());
        let skills: Vec<Skill> = skill_files(&install_path, manifest.as_ref())
            .iter()
            .filter_map(|file| read_skill(file))
            .map(|mut skill| {
                skill.command = format!("{plugin}:{}", skill.name);
                skill.plugin = Some(plugin.clone());
                skill
            })
            .collect();
        // A plugin may add only hooks, servers or a language server.
        if !skills.is_empty() {
            found.skills.extend(skills);
            found.plugins.push(plugin);
        }
    }
    found.plugins.sort();
    found
}

/// A missing file means nothing is installed or configured, which is normal.
fn read_json(path: &Path, problems: &mut Vec<String>) -> Option<Value> {
    let contents = match fs::read_to_string(path) {
        Ok(contents) => contents,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return None,
        Err(error) => {
            problems.push(format!("Could not read {}, so plugin skills aren't listed: {error}", path.display()));
            return None;
        }
    };
    serde_json::from_str(&contents)
        .map_err(|error| {
            problems.push(format!("{} isn't valid JSON, so plugin skills aren't listed: {error}", path.display()))
        })
        .ok()
}

/// The `name@marketplace` keys set to `true`, sorted.
fn enabled_plugins(settings: &Value) -> Vec<String> {
    let mut keys: Vec<String> = settings
        .get("enabledPlugins")
        .and_then(Value::as_object)
        .map(|plugins| {
            plugins
                .iter()
                .filter(|(_, enabled)| enabled.as_bool() == Some(true))
                .map(|(key, _)| key.clone())
                .collect()
        })
        .unwrap_or_default();
    keys.sort();
    keys
}

/// Project and local installs load only inside their own project, never in a
/// step, so only a user-scope install counts.
fn user_install_path(installed: &Value, key: &str) -> Option<PathBuf> {
    installed
        .get("plugins")?
        .get(key)?
        .as_array()?
        .iter()
        .find(|install| install.get("scope").and_then(Value::as_str) == Some("user"))?
        .get("installPath")?
        .as_str()
        .map(PathBuf::from)
}

fn read_manifest(install_path: &Path, problems: &mut Vec<String>) -> Option<Value> {
    read_json(&install_path.join(".claude-plugin").join("plugin.json"), problems)
}

/// The manifest's `name`, which Claude Code prefixes the plugin's commands with.
fn plugin_name(key: &str, manifest: Option<&Value>) -> String {
    manifest
        .and_then(|manifest| manifest.get("name")?.as_str())
        .filter(|name| !name.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| key.split('@').next().unwrap_or(key).to_string())
}

fn skill_files(install_path: &Path, manifest: Option<&Value>) -> Vec<PathBuf> {
    let mut files = skills_in(&install_path.join("skills"));
    for listed in manifest_skill_paths(manifest) {
        let Some(directory) = inside(install_path, &listed) else {
            continue;
        };
        let file = directory.join("SKILL.md");
        if file.is_file() {
            files.push(file);
        } else {
            files.extend(skills_in(&directory));
        }
    }
    files.sort();
    files.dedup();
    files
}

/// `skills` may be one path or a list of them.
fn manifest_skill_paths(manifest: Option<&Value>) -> Vec<String> {
    match manifest.and_then(|manifest| manifest.get("skills")) {
        Some(Value::String(path)) => vec![path.clone()],
        Some(Value::Array(paths)) => paths.iter().filter_map(Value::as_str).map(str::to_string).collect(),
        _ => Vec::new(),
    }
}

/// The `SKILL.md` of each folder directly inside `directory`.
pub(super) fn skills_in(directory: &Path) -> Vec<PathBuf> {
    let Ok(entries) = fs::read_dir(directory) else {
        return Vec::new();
    };
    entries
        .flatten()
        .map(|entry| entry.path().join("SKILL.md"))
        .filter(|file| file.is_file())
        .collect()
}

/// A manifest path resolved inside the plugin. Paths that would leave it are
/// ignored, so a plugin can't point the scan elsewhere on disk.
fn inside(install_path: &Path, listed: &str) -> Option<PathBuf> {
    let relative = Path::new(listed);
    relative
        .components()
        .all(|component| matches!(component, Component::CurDir | Component::Normal(_)))
        .then(|| install_path.join(relative))
}

#[cfg(test)]
mod tests;
