use std::path::{Path, PathBuf};

use super::{describe, parse_log, parse_numstat, ChangedFile, NewCommit};

#[test]
fn reads_commits_and_changed_files_as_git_prints_them() {
    let log = "abc\u{1f}Ada\u{1f}2026-12-10T09:00:00+01:00\u{1f}Handle an empty cart: no items\n";
    let numstat = "14\t3\tsrc/cart.ts\n-\t-\tassets/logo.png\n";

    assert_eq!(
        (parse_log(log), parse_numstat(numstat)),
        (
            vec![NewCommit {
                sha: "abc".into(),
                author: "Ada".into(),
                authored_at: "2026-12-10T09:00:00+01:00".into(),
                subject: "Handle an empty cart: no items".into(),
            }],
            vec![
                ChangedFile { path: "src/cart.ts".into(), additions: Some(14), deletions: Some(3) },
                ChangedFile { path: "assets/logo.png".into(), additions: None, deletions: None },
            ]
        )
    );
}

struct ScratchRepository(PathBuf);

impl ScratchRepository {
    fn new(label: &str) -> Self {
        let root = std::env::temp_dir().join(format!("skillflow-changes-{label}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        let scratch = ScratchRepository(root);
        scratch.git(&["init", "--quiet"]);
        scratch.git(&["config", "user.email", "test@example.com"]);
        scratch.git(&["config", "user.name", "Ada"]);
        scratch
    }

    fn commit(&self, file: &str, contents: &str, message: &str) -> String {
        std::fs::write(self.0.join(file), contents).unwrap();
        self.git(&["add", "."]);
        self.git(&["commit", "--quiet", "-m", message]);
        self.git(&["rev-parse", "HEAD"])
    }

    fn git(&self, args: &[&str]) -> String {
        let output = std::process::Command::new("git").arg("-C").arg(&self.0).args(args).output().unwrap();
        assert!(output.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&output.stderr));
        String::from_utf8_lossy(&output.stdout).trim().to_string()
    }

    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for ScratchRepository {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn tools() -> crate::environment::Tools {
    crate::environment::Tools {
        claude: PathBuf::from("claude"),
        git: PathBuf::from("git"),
        path: std::env::var_os("PATH").unwrap_or_default(),
        plugin_dirs: Vec::new(),
    }
}

#[test]
fn describes_the_commits_pushed_after_the_run() {
    let scratch = ScratchRepository::new("pushed");
    let ran_at = scratch.commit("cart.ts", "total()\n", "First version");
    scratch.commit("cart.ts", "total()\nif (!items.length) return 0;\n", "Handle an empty cart");
    let head = scratch.commit("notes.md", "done\n", "Add notes");

    let changes = tauri::async_runtime::block_on(describe(&tools(), scratch.path(), &ran_at, &head)).unwrap();

    assert_eq!(
        (
            changes.rewritten,
            changes.commit_count,
            changes.commits.iter().map(|commit| commit.subject.as_str()).collect::<Vec<_>>(),
            changes.files,
            changes.diff.contains("+if (!items.length) return 0;"),
        ),
        (
            false,
            2,
            vec!["Add notes", "Handle an empty cart"],
            vec![
                ChangedFile { path: "cart.ts".into(), additions: Some(1), deletions: Some(0) },
                ChangedFile { path: "notes.md".into(), additions: Some(1), deletions: Some(0) },
            ],
            true,
        )
    );
}

#[test]
fn says_when_the_branch_was_rewritten_since_the_run() {
    let scratch = ScratchRepository::new("rewritten");
    let base = scratch.commit("cart.ts", "total()\n", "First version");
    let ran_at = scratch.commit("cart.ts", "total() // draft\n", "Draft");
    scratch.git(&["reset", "--quiet", "--hard", &base]);
    let head = scratch.commit("cart.ts", "total() // final\n", "Final");

    let changes = tauri::async_runtime::block_on(describe(&tools(), scratch.path(), &ran_at, &head)).unwrap();

    assert_eq!((changes.rewritten, changes.commit_count, changes.files.len()), (true, 1, 1));
}

#[test]
fn explains_a_commit_it_no_longer_has() {
    let scratch = ScratchRepository::new("missing");
    let head = scratch.commit("cart.ts", "total()\n", "First version");
    let missing = "0123456789abcdef0123456789abcdef01234567";

    assert_eq!(
        tauri::async_runtime::block_on(describe(&tools(), scratch.path(), missing, &head)),
        Err("Skillflow's copy of the repository no longer has the commit the run finished at (0123456), so it can't tell what changed since.".to_string())
    );
}
