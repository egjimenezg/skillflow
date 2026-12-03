use super::{parse_next_link, rest_error};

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

#[test]
fn keeps_github_explanation_of_a_refused_request() {
    let body = r#"{"message":"Resource not accessible by personal access token","documentation_url":"https://docs.github.com"}"#;

    assert_eq!(
        rest_error(403, body),
        "GitHub denied this request. Check the token permissions, organization approval, or API rate limit. \
         (GitHub: Resource not accessible by personal access token)"
    );
}

#[test]
fn falls_back_to_the_summary_when_github_gives_no_message() {
    assert_eq!(rest_error(502, "<html>Bad gateway</html>"), "GitHub returned an error (502).");
}
