use std::ffi::OsString;
use std::path::PathBuf;

use super::{parse_shell_path, build_search_path};

#[test]
fn reads_the_marked_path_line_after_profile_output() {
    let output = "Welcome back!\n\n__SKILLFLOW_PATH__=/Users/me/.local/bin:/usr/bin\n";
    assert_eq!(parse_shell_path(output), Some("/Users/me/.local/bin:/usr/bin"));
}

#[test]
fn ignores_output_without_a_marked_path() {
    assert_eq!(parse_shell_path("command not found\n"), None);
    assert_eq!(parse_shell_path("__SKILLFLOW_PATH__=\n"), None);
}

#[test]
fn prefers_the_shell_path_and_appends_missing_install_locations() {
    let path = build_search_path(
        Some(OsString::from("/custom/bin:/usr/bin")),
        Some(OsString::from("/ignored/app/path")),
        Some(OsString::from("/Users/me")),
    );
    let directories: Vec<PathBuf> = std::env::split_paths(&path).collect();

    assert_eq!(
        directories,
        [
            "/custom/bin",
            "/usr/bin",
            "/Users/me/.local/bin",
            "/Users/me/.claude/local",
            "/opt/homebrew/bin",
            "/usr/local/bin",
            "/bin",
        ]
        .map(PathBuf::from)
    );
}

#[test]
fn falls_back_to_the_app_path_when_the_shell_gives_none() {
    let path = build_search_path(None, Some(OsString::from("/app/bin")), None);

    assert_eq!(std::env::split_paths(&path).next(), Some(PathBuf::from("/app/bin")));
}
