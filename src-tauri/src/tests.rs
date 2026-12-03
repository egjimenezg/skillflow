use super::valid_repository;

#[test]
fn accepts_ordinary_repository_names() {
    assert!(valid_repository("egjimenezg/skillflow"));
    assert!(valid_repository("tauri-apps/tauri"));
    assert!(valid_repository("owner/repo.with.dots"));
    assert!(valid_repository("owner/repo_with_underscores"));
    assert!(valid_repository("Owner123/Repo456"));
}

#[test]
fn rejects_wrong_segment_counts() {
    assert!(!valid_repository("skillflow"));
    assert!(!valid_repository("owner/repo/extra"));
    assert!(!valid_repository(""));
    assert!(!valid_repository("/"));
    assert!(!valid_repository("owner/"));
    assert!(!valid_repository("/repo"));
}

/// The command interpolates this value straight into an api.github.com URL,
/// so anything that could escape the repository path must be rejected.
#[test]
fn rejects_path_traversal_and_url_injection() {
    assert!(!valid_repository("../../user"));
    assert!(!valid_repository("owner/.."));
    assert!(!valid_repository("../user"));
    assert!(!valid_repository("owner/repo?per_page=1"));
    assert!(!valid_repository("owner/repo#fragment"));
    assert!(!valid_repository("owner/repo pulls"));
    assert!(!valid_repository("owner/repo%2F"));
    assert!(!valid_repository("evil.com/owner/repo"));
}
