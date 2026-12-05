use std::fs;
use std::path::{Path, PathBuf};

use super::{inside, read};

/// A scratch `~/.claude` under the system temp dir, removed when dropped.
struct ScratchClaudeDirectory(PathBuf);

impl ScratchClaudeDirectory {
    fn new(label: &str) -> Self {
        let path = std::env::temp_dir().join(format!("skillflow-plugins-{label}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).unwrap();
        Self(path)
    }

    fn write(&self, relative_path: &str, contents: &str) {
        let path = self.0.join(relative_path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, contents).unwrap();
    }

    fn write_skill(&self, relative_directory: &str, name: &str) {
        self.write(&format!("{relative_directory}/SKILL.md"), &format!("---\nname: {name}\ndescription: {name}\n---\n"));
    }

    fn install(&self, key: &str, scope: &str) -> String {
        let path = self.0.join("plugins/cache").join(key.replace('@', "-"));
        fs::create_dir_all(&path).unwrap();
        format!(r#""{key}": [{{ "scope": "{scope}", "installPath": "{}" }}]"#, path.display())
    }
}

impl Drop for ScratchClaudeDirectory {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn lists_the_skills_claude_code_loads_for_enabled_user_plugins() {
    let claude = ScratchClaudeDirectory::new("loaded");
    let installs = [
        claude.install("alpha@market", "user"),
        claude.install("disabled@market", "user"),
        claude.install("project-only@market", "project"),
    ];
    claude.write("plugins/installed_plugins.json", &format!(r#"{{ "version": 2, "plugins": {{ {} }} }}"#, installs.join(",")));
    claude.write(
        "settings.json",
        r#"{ "enabledPlugins": { "alpha@market": true, "disabled@market": false, "project-only@market": true } }"#,
    );
    claude.write(
        "plugins/cache/alpha-market/.claude-plugin/plugin.json",
        r#"{ "name": "alpha-skills", "skills": ["./skills/engineering/tdd"] }"#,
    );
    claude.write_skill("plugins/cache/alpha-market/skills/top", "top");
    claude.write_skill("plugins/cache/alpha-market/skills/engineering/tdd", "tdd");
    claude.write_skill("plugins/cache/alpha-market/skills/in-progress/draft", "draft");
    claude.write_skill("plugins/cache/disabled-market/skills/hidden", "hidden");
    claude.write_skill("plugins/cache/project-only-market/skills/local", "local");

    let found = read(&claude.0);
    let commands: Vec<(&str, Option<&str>)> =
        found.skills.iter().map(|skill| (skill.command.as_str(), skill.plugin.as_deref())).collect();

    assert_eq!(
        (found.plugins, commands, found.problems),
        (
            vec!["alpha-skills".to_string()],
            vec![("alpha-skills:tdd", Some("alpha-skills")), ("alpha-skills:top", Some("alpha-skills"))],
            Vec::<String>::new(),
        )
    );
}

#[test]
fn names_a_plugin_without_a_manifest_after_its_key() {
    let claude = ScratchClaudeDirectory::new("no-manifest");
    let install = claude.install("beta@market", "user");
    claude.write("plugins/installed_plugins.json", &format!(r#"{{ "plugins": {{ {install} }} }}"#));
    claude.write("settings.json", r#"{ "enabledPlugins": { "beta@market": true } }"#);
    claude.write_skill("plugins/cache/beta-market/skills/one", "one");

    let commands: Vec<String> = read(&claude.0).skills.into_iter().map(|skill| skill.command).collect();

    assert_eq!(commands, vec!["beta:one".to_string()]);
}

#[test]
fn treats_missing_plugin_files_as_no_plugins() {
    let claude = ScratchClaudeDirectory::new("missing");

    let found = read(&claude.0);

    assert_eq!((found.skills.len(), found.problems.len()), (0, 0));
}

#[test]
fn reports_unreadable_settings_and_missing_installs() {
    let broken = ScratchClaudeDirectory::new("broken");
    broken.write("settings.json", "{ not json");
    broken.write("plugins/installed_plugins.json", r#"{ "plugins": {} }"#);

    let gone = ScratchClaudeDirectory::new("gone");
    gone.write("settings.json", r#"{ "enabledPlugins": { "gone@market": true } }"#);
    gone.write(
        "plugins/installed_plugins.json",
        r#"{ "plugins": { "gone@market": [{ "scope": "user", "installPath": "/definitely/not/installed" }] } }"#,
    );

    let broken_problems = read(&broken.0).problems;
    let gone_problems = read(&gone.0).problems;

    assert!(broken_problems.len() == 1 && broken_problems[0].contains("settings.json isn't valid JSON"), "{broken_problems:?}");
    assert_eq!(
        gone_problems,
        vec![
            "The plugin gone@market is enabled, but its files are missing from /definitely/not/installed. \
             Reinstall it with `claude plugin install gone@market`."
                .to_string()
        ]
    );
}

#[test]
fn ignores_manifest_paths_that_leave_the_plugin() {
    let root = Path::new("/plugins/alpha");

    assert_eq!(
        (inside(root, "./skills/tdd"), inside(root, "../other"), inside(root, "/etc")),
        (Some(PathBuf::from("/plugins/alpha/./skills/tdd")), None, None)
    );
}
