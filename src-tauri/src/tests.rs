use super::{parse_next_link, valid_repository};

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

#[test]
fn finds_the_next_url_among_several_links() {
    let header = concat!(
        "<https://api.github.com/user/repos?page=1>; rel=\"prev\", ",
        "<https://api.github.com/user/repos?page=3>; rel=\"next\", ",
        "<https://api.github.com/user/repos?page=9>; rel=\"last\""
    );
    assert_eq!(
        parse_next_link(header).as_deref(),
        Some("https://api.github.com/user/repos?page=3")
    );
}

#[test]
fn finds_the_next_url_when_it_is_the_only_link() {
    let header = "<https://api.github.com/user/repos?page=2>; rel=\"next\"";
    assert_eq!(
        parse_next_link(header).as_deref(),
        Some("https://api.github.com/user/repos?page=2")
    );
}

/// The last page sends prev/first but no next; pagination must stop there.
#[test]
fn returns_none_on_the_final_page() {
    let header = concat!(
        "<https://api.github.com/user/repos?page=8>; rel=\"prev\", ",
        "<https://api.github.com/user/repos?page=1>; rel=\"first\""
    );
    assert_eq!(parse_next_link(header), None);
}

#[test]
fn returns_none_for_empty_or_malformed_headers() {
    assert_eq!(parse_next_link(""), None);
    assert_eq!(parse_next_link("not a link header"), None);
    assert_eq!(parse_next_link("https://example.com; rel=\"next\""), None);
}
