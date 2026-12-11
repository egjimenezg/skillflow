use std::fs;
use std::path::{Path, PathBuf};

use super::{add, plugin_directories, plugin_name, read, remove, unique_name, SkillFolder, SkillFoldersFile};

/// A scratch directory under the system temp dir, removed when dropped.
struct Scratch(PathBuf);

impl Scratch {
    fn new(label: &str) -> Self {
        let path = std::env::temp_dir().join(format!("skillflow-folders-{label}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).unwrap();
        Scratch(path.canonicalize().unwrap())
    }

    fn write_skill(&self, relative_directory: &str, name: &str) -> PathBuf {
        let directory = self.0.join(relative_directory);
        fs::create_dir_all(&directory).unwrap();
        fs::write(directory.join("SKILL.md"), format!("---\nname: {name}\ndescription: Checks things.\n---\n")).unwrap();
        directory
    }

    fn folders_file(&self) -> SkillFoldersFile {
        SkillFoldersFile::load(self.0.join("data").join("skill-folders.json"))
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn names_a_folder_after_its_path_skipping_the_names_every_skills_folder_shares() {
    assert_eq!(plugin_name(Path::new("/work/payments-api/.claude/skills")), "payments-api");
    assert_eq!(plugin_name(Path::new("/Users/someone/Team Skills")), "team-skills");
    assert_eq!(plugin_name(Path::new("/skills")), "skills");
}

#[test]
fn numbers_a_name_that_is_already_taken_ignoring_case() {
    assert_eq!(unique_name("review", &[]), "review");
    assert_eq!(unique_name("review", &["Review", "review-2"]), "review-3");
}

#[test]
fn adds_a_folder_once_with_a_name_no_plugin_or_other_folder_uses() {
    let scratch = Scratch::new("add");
    let file = scratch.folders_file();
    let team = scratch.0.join("one").join("tools");
    let other = scratch.0.join("two").join("tools");
    fs::create_dir_all(&team).unwrap();
    fs::create_dir_all(&other).unwrap();
    let user_skills = scratch.0.join("home").join(".claude").join("skills");

    let first = add(&file, &team, &user_skills, &[]).unwrap();
    let second = add(&file, &other, &user_skills, &["tools-2".to_string()]).unwrap();

    assert_eq!(
        vec![first, second],
        vec![
            SkillFolder { path: team.to_string_lossy().into_owned(), name: "tools".into() },
            SkillFolder { path: other.to_string_lossy().into_owned(), name: "tools-3".into() },
        ]
    );
    assert_eq!(add(&file, &team, &user_skills, &[]), Err(format!("{} is already in your skill folders.", team.display())));
}

#[test]
fn refuses_the_users_own_skills_folder() {
    let scratch = Scratch::new("own");
    let user_skills = scratch.0.join(".claude").join("skills");
    fs::create_dir_all(&user_skills).unwrap();

    let refused = add(&scratch.folders_file(), &user_skills, &user_skills, &[]);

    assert_eq!(refused, Err(format!("{} is your own skills folder, which Skillflow always reads.", user_skills.display())));
}

#[test]
fn lists_the_skills_directly_inside_a_folder_under_its_name_and_reports_missing_folders() {
    let scratch = Scratch::new("read");
    scratch.write_skill("shared/audit", "audit");
    scratch.write_skill("shared/drafts/unfinished", "unfinished");
    let folders = vec![
        SkillFolder { path: scratch.0.join("shared").to_string_lossy().into_owned(), name: "team".into() },
        SkillFolder { path: "/definitely/not/a/real/directory".into(), name: "gone".into() },
    ];

    let (skills, problems) = read(&folders);

    let listed: Vec<(&str, Option<&str>)> = skills.iter().map(|skill| (skill.command.as_str(), skill.folder.as_deref())).collect();
    assert_eq!(listed, vec![("team:audit", Some("team"))]);
    assert_eq!(
        problems,
        vec!["The skill folder /definitely/not/a/real/directory is missing, so its skills aren't listed. Restore it, or remove it from your skill folders."]
    );
}

#[test]
fn writes_a_plugin_that_links_to_the_folder_and_removing_it_keeps_the_folder() {
    let scratch = Scratch::new("plugin");
    let shared = scratch.write_skill("shared/audit", "audit").parent().unwrap().to_path_buf();
    let data_dir = scratch.0.join("data");
    let file = scratch.folders_file();
    let folder = add(&file, &shared, &scratch.0.join("no-skills"), &[]).unwrap();

    let plugins = plugin_directories(&[folder.clone()], &data_dir).unwrap();
    // Twice, as every run does: the link is replaced, not refused.
    assert_eq!(plugin_directories(&[folder.clone()], &data_dir).unwrap(), plugins);

    let plugin = data_dir.join("skill-folders").join("shared");
    assert_eq!(plugins, vec![plugin.clone()]);
    assert_eq!(fs::read_link(plugin.join("skills")).unwrap(), shared);
    let manifest: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(plugin.join(".claude-plugin").join("plugin.json")).unwrap()).unwrap();
    assert_eq!(manifest["name"], "shared");

    remove(&file, &data_dir, &folder.path).unwrap();
    assert!(!plugin.exists());
    assert!(shared.join("audit").join("SKILL.md").is_file());
    assert_eq!(file.read().unwrap().folders, Vec::new());
}
