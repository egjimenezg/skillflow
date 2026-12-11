use super::{excerpt, plain_path, Excerpt, Location};

const FILE: &str = "one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\n";

fn at(line: u32) -> Location {
    Location { file: "src/a.rs".into(), line }
}

#[test]
fn shows_the_lines_around_a_location() {
    assert_eq!(
        excerpt(FILE, &at(5)),
        Excerpt {
            file: "src/a.rs".into(),
            line: 5,
            found: true,
            unavailable: None,
            start_line: 2,
            lines: ["two", "three", "four", "five", "six", "seven", "eight"].map(String::from).to_vec(),
        }
    );
}

#[test]
fn stops_at_the_edges_of_the_file() {
    let first = excerpt(FILE, &at(1));
    let last = excerpt(FILE, &at(8));

    assert_eq!(
        ((first.start_line, first.lines.len()), (last.start_line, last.lines.len())),
        ((1, 4), (5, 4))
    );
}

#[test]
fn explains_a_line_the_file_does_not_have() {
    let missing = excerpt(FILE, &at(40));

    assert_eq!(
        (missing.found, missing.unavailable.as_deref()),
        (false, Some("The file has 8 lines, so line 40 isn't in it."))
    );
}

#[test]
fn keeps_leading_whitespace() {
    assert_eq!(excerpt("fn a() {\n    body\n}\n", &at(2)).lines[1], "    body");
}

#[test]
fn accepts_only_paths_inside_the_repository() {
    assert_eq!(
        ["src/a.rs", "./src/a.rs", "../etc/passwd", "/etc/passwd", "src/../../x", "-p", "", "a//b"].map(plain_path),
        [Some("src/a.rs"), Some("src/a.rs"), None, None, None, None, None, None]
    );
}

/// Reads excerpts the way the app does: from the bare repository a run
/// fetched into, at the reviewed commit, whatever the checkout holds now.
#[test]
fn reads_excerpts_from_the_reviewed_commit_in_the_bare_repository() {
    use std::process::Command;

    let data_dir = std::env::temp_dir().join(format!("skillflow-excerpts-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&data_dir);
    let work = data_dir.join("work");
    std::fs::create_dir_all(&work).unwrap();
    let git = |directory: &std::path::Path, args: &[&str]| {
        let output = Command::new("git").arg("-C").arg(directory).args(args).output().unwrap();
        assert!(output.status.success(), "git {args:?}");
        String::from_utf8_lossy(&output.stdout).trim().to_string()
    };
    git(&work, &["init", "--quiet"]);
    std::fs::create_dir_all(work.join("src")).unwrap();
    std::fs::write(work.join("src/a.rs"), "fn a() {\n    let x = 1;\n    x / 0\n}\n").unwrap();
    std::fs::write(work.join("logo.png"), [0x89, 0x50, 0x00, 0x01]).unwrap();
    git(&work, &["add", "."]);
    git(&work, &["-c", "user.email=t@t", "-c", "user.name=T", "commit", "--quiet", "-m", "reviewed"]);
    let commit = git(&work, &["rev-parse", "HEAD"]);
    let bare = super::checkout::layout(&data_dir, "octo/app", 7).repository;
    std::fs::create_dir_all(&bare).unwrap();
    git(&bare, &["init", "--quiet", "--bare"]);
    git(&work, &["push", "--quiet", bare.to_str().unwrap(), "HEAD:refs/skillflow/pull/7"]);

    let request = super::ExcerptRequest {
        repository: "octo/app".into(),
        commit,
        locations: [("src/a.rs", 3), ("src/a.rs", 99), ("missing.rs", 1), ("logo.png", 1), ("../secret", 1)]
            .map(|(file, line)| Location { file: file.into(), line })
            .to_vec(),
    };
    let tools = crate::environment::Tools {
        claude: "claude".into(),
        git: "git".into(),
        path: std::env::var_os("PATH").unwrap_or_default(),
        plugin_dirs: Vec::new(),
    };
    let excerpts = tauri::async_runtime::block_on(super::read(&tools, &data_dir, &request)).unwrap();
    std::fs::remove_dir_all(&data_dir).unwrap();

    assert_eq!(
        excerpts.iter().map(|excerpt| (excerpt.found, excerpt.unavailable.as_deref())).collect::<Vec<_>>(),
        vec![
            (true, None),
            (false, Some("The file has 4 lines, so line 99 isn't in it.")),
            (false, Some("This file isn't in the reviewed commit.")),
            (true, Some("This is a binary file.")),
            (false, Some("This isn't a path inside the repository.")),
        ]
    );
    assert_eq!(excerpts[0].lines, ["fn a() {", "    let x = 1;", "    x / 0", "}"]);
}
