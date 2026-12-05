//! The code a finding points at, so the webview can show it next to the
//! finding and along its trace.
//!
//! Lines come from the commit the review saw, not from the checkout, which
//! may hold edits made since by "Apply with Claude Code".

use std::collections::HashMap;
use std::path::Path;

use serde::{Deserialize, Serialize};

use super::{checkout, valid_commit};
use crate::environment::Tools;
use crate::valid_repository;

/// Lines shown before and after the line a location points at.
const CONTEXT_LINES: u32 = 3;
const MAX_LOCATIONS: usize = 60;
const MAX_FILE_BYTES: usize = 2_000_000;
const MAX_LINE_LENGTH: usize = 400;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExcerptRequest {
    pub repository: String,
    /// The commit the findings were reported on.
    pub commit: String,
    pub locations: Vec<Location>,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Location {
    pub file: String,
    pub line: u32,
}

/// The lines around one location (`CodeExcerpt` in `src/lib/tauri/types.ts`).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Excerpt {
    pub file: String,
    pub line: u32,
    /// Whether the reviewed commit has this file and line. A trace step that
    /// isn't found points at code that doesn't exist.
    pub found: bool,
    /// Set when the lines can't be shown, saying why.
    pub unavailable: Option<String>,
    /// The number of the first line in `lines`.
    pub start_line: u32,
    pub lines: Vec<String>,
}

pub fn validate(request: &ExcerptRequest) -> Result<(), String> {
    if !valid_repository(&request.repository) || !valid_commit(&request.commit) {
        return Err("This pull request's repository or commit is invalid.".into());
    }
    if request.locations.len() > MAX_LOCATIONS {
        return Err(format!("At most {MAX_LOCATIONS} code locations can be read at once."));
    }
    Ok(())
}

/// Why a file's lines can't be shown.
struct Unreadable {
    /// The file exists in the commit, but isn't text that can be shown.
    found: bool,
    reason: &'static str,
}

/// One excerpt per location, in request order. Each file is read once.
pub async fn read(tools: &Tools, data_dir: &Path, request: &ExcerptRequest) -> Result<Vec<Excerpt>, String> {
    let mut files: HashMap<&str, Result<String, Unreadable>> = HashMap::new();
    let mut excerpts = Vec::new();
    for location in &request.locations {
        if !files.contains_key(location.file.as_str()) {
            let contents = match plain_path(&location.file) {
                Some(path) => checkout::file_at_commit(tools, data_dir, &request.repository, &request.commit, path)
                    .await?
                    .ok_or(Unreadable { found: false, reason: "This file isn't in the reviewed commit." })
                    .and_then(text_of),
                None => Err(Unreadable { found: false, reason: "This isn't a path inside the repository." }),
            };
            files.insert(&location.file, contents);
        }
        excerpts.push(match &files[location.file.as_str()] {
            Ok(text) => excerpt(text, location),
            Err(unreadable) => unavailable(location, unreadable.found, unreadable.reason),
        });
    }
    Ok(excerpts)
}

/// A repository-relative path as git expects it, or `None` for anything
/// else (absolute paths, `..`, options).
pub fn plain_path(file: &str) -> Option<&str> {
    let path = file.trim().trim_start_matches("./");
    let plain = !path.is_empty()
        && path.len() <= 1000
        && !path.starts_with(['/', '-'])
        && !path.contains('\0')
        && path.split('/').all(|part| !part.is_empty() && part != "." && part != "..");
    plain.then_some(path)
}

fn text_of(bytes: Vec<u8>) -> Result<String, Unreadable> {
    if bytes.len() > MAX_FILE_BYTES {
        return Err(Unreadable { found: true, reason: "This file is too large to show." });
    }
    if bytes.contains(&0) {
        return Err(Unreadable { found: true, reason: "This is a binary file." });
    }
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// The lines around `location.line`, or why there are none.
pub fn excerpt(text: &str, location: &Location) -> Excerpt {
    let lines: Vec<&str> = text.lines().collect();
    let total = u32::try_from(lines.len()).unwrap_or(u32::MAX);
    if location.line == 0 || location.line > total {
        let reason = format!("The file has {total} lines, so line {} isn't in it.", location.line);
        return unavailable(location, false, &reason);
    }
    let start = location.line.saturating_sub(CONTEXT_LINES).max(1);
    let end = (location.line + CONTEXT_LINES).min(total);
    Excerpt {
        file: location.file.clone(),
        line: location.line,
        found: true,
        unavailable: None,
        start_line: start,
        lines: lines[(start - 1) as usize..end as usize].iter().map(|line| shorten(line)).collect(),
    }
}

fn unavailable(location: &Location, found: bool, reason: &str) -> Excerpt {
    Excerpt {
        file: location.file.clone(),
        line: location.line,
        found,
        unavailable: Some(reason.to_string()),
        start_line: 0,
        lines: Vec::new(),
    }
}

fn shorten(line: &str) -> String {
    if line.chars().count() <= MAX_LINE_LENGTH {
        return line.to_string();
    }
    let mut shortened: String = line.chars().take(MAX_LINE_LENGTH - 1).collect();
    shortened.push('…');
    shortened
}

#[cfg(test)]
mod tests;
