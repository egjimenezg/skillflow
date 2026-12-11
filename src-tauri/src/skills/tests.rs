use std::fs;
use std::path::{Path, PathBuf};

use super::{frontmatter, parse_frontmatter, read_inventory, scan, user_skills_directory};

const SAMPLE: &str = "---\nname: access\ndescription: Manage Discord channel access: approve pairings, edit allowlists.\nuser-invocable: true\nallowed-tools:\n  - Read\n  - Write\n  - Bash(ls *)\n---\n\n# /discord:access\n";

#[test]
fn splits_frontmatter_from_body() {
    let parsed = frontmatter(SAMPLE).unwrap();
    assert!(parsed.starts_with("name: access"));
    assert!(!parsed.contains("# /discord:access"));
}

#[test]
fn returns_none_without_frontmatter() {
    assert_eq!(frontmatter("# Just a heading\n"), None);
    assert_eq!(frontmatter("---\nname: unterminated\n"), None);
}

/// Descriptions routinely contain colons; only the first may split the key.
#[test]
fn keeps_colons_inside_values() {
    let (scalars, _) = parse_frontmatter(frontmatter(SAMPLE).unwrap());
    let description = scalars.iter().find(|(key, _)| key == "description").unwrap();
    assert_eq!(
        description.1,
        "Manage Discord channel access: approve pairings, edit allowlists."
    );
}

#[test]
fn reads_sequences_including_entries_with_spaces() {
    let (_, sequences) = parse_frontmatter(frontmatter(SAMPLE).unwrap());
    let tools = sequences.iter().find(|(key, _)| key == "allowed-tools").unwrap();
    assert_eq!(tools.1, vec!["Read", "Write", "Bash(ls *)"]);
}

#[test]
fn strips_surrounding_quotes() {
    let (scalars, _) = parse_frontmatter("name: \"quoted\"\ndescription: 'single'\n");
    assert_eq!(scalars[0].1, "quoted");
    assert_eq!(scalars[1].1, "single");
}

/// A scratch directory under the system temp dir, removed when dropped.
struct ScratchDirectory(PathBuf);

impl ScratchDirectory {
    fn new(label: &str) -> Self {
        let path = std::env::temp_dir()
            .join(format!("skillflow-{label}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).unwrap();
        Self(path)
    }

    fn write_skill(&self, relative_directory: &str, contents: &str) {
        let directory = self.0.join(relative_directory);
        fs::create_dir_all(&directory).unwrap();
        fs::write(directory.join("SKILL.md"), contents).unwrap();
    }
}

impl Drop for ScratchDirectory {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn resolves_the_skills_directory_under_home() {
    assert_eq!(
        user_skills_directory(Path::new("/Users/someone")),
        PathBuf::from("/Users/someone/.claude/skills")
    );
}

#[test]
fn rejects_a_path_that_is_not_a_directory() {
    assert!(scan(Path::new("/definitely/not/a/real/directory")).is_err());
}

#[test]
fn treats_a_missing_skills_directory_as_empty() {
    let inventory = read_inventory(Path::new("/definitely/not/a/real/directory"), Path::new("/definitely/not/a/real/directory"), Vec::new()).unwrap();
    assert!(inventory.skills.is_empty());
}

/// Synced skills sit under `synced/<bucket>/<skill>/`, beside a hidden
/// `.staging` directory holding partial downloads that must not be listed.
#[test]
fn reads_nested_skills_and_skips_hidden_staging() {
    let root = ScratchDirectory::new("nested");
    root.write_skill("synced/bucket/pdf", "---\nname: pdf\ndescription: Work with PDFs\n---\n");
    root.write_skill("synced/bucket/docx", "---\nname: docx\ndescription: Work with Word\n---\n");
    root.write_skill("synced/bucket/.staging/half", "---\nname: half\ndescription: partial\n---\n");

    let inventory = read_inventory(&root.0, Path::new("/definitely/not/a/real/directory"), Vec::new()).unwrap();
    let names: Vec<&str> = inventory.skills.iter().map(|skill| skill.name.as_str()).collect();
    assert_eq!(names, vec!["docx", "pdf"]);
}

/// Ad-hoc check against a real skills tree; machine-specific, so ignored.
#[test]
#[ignore]
fn scans_the_local_skills_directory() {
    let home = std::env::var("HOME").unwrap();
    let root = user_skills_directory(Path::new(&home));
    let inventory = read_inventory(&root, &Path::new(&home).join(".claude"), Vec::new()).unwrap();
    println!("plugins: {:?}; problems: {:?}", inventory.plugins, inventory.problems);
    for skill in inventory.skills.iter().filter(|skill| skill.plugin.is_some()) {
        println!("  /{}", skill.command);
    }
    let found = inventory.skills;
    println!("found {} skills in {}", found.len(), root.display());
    for skill in found.iter().take(6) {
        println!(
            "  {} [invocable={}] tools={:?}\n    {}",
            skill.name,
            skill.user_invocable,
            skill.allowed_tools,
            skill.description.chars().take(80).collect::<String>()
        );
    }
}

#[test]
fn reads_what_a_skill_expects_as_arguments() {
    let root = ScratchDirectory::new("argument-hint");
    root.write_skill("fix-issue", "---\nname: fix-issue\ndescription: Fixes an issue\nargument-hint: [issue-number]\n---\n");
    root.write_skill("tidy", "---\nname: tidy\ndescription: Tidies up\n---\n");

    let inventory = read_inventory(&root.0, Path::new("/definitely/not/a/real/directory"), Vec::new()).unwrap();
    let hints: Vec<(&str, Option<&str>)> =
        inventory.skills.iter().map(|skill| (skill.name.as_str(), skill.argument_hint.as_deref())).collect();
    assert_eq!(hints, vec![("fix-issue", Some("[issue-number]")), ("tidy", None)]);
}
