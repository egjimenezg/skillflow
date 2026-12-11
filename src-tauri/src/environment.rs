//! Finds the command-line tools Skillflow runs: `claude` and `git` for
//! workflow runs, `gh` for connecting with the GitHub CLI's login.
//!
//! A macOS app started from Finder or the Dock inherits a minimal `PATH`
//! (`/usr/bin:/bin:...`), not the one the user's shell builds. Claude Code is
//! usually installed under `~/.local/bin`, which only the shell profile adds,
//! so the `PATH` is read from an interactive login shell once and reused.
//! Executables are looked up on every call, so installing one while the app
//! is open works without a restart.

use std::env;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use tokio::process::Command;
use tokio::sync::OnceCell;
use tokio::time::timeout;

/// Overrides where `claude` is found, for installs outside the shell's `PATH`.
const CLAUDE_PATH_OVERRIDE: &str = "SKILLFLOW_CLAUDE_PATH";
const SHELL_PATH_MARKER: &str = "__SKILLFLOW_PATH__=";
const SHELL_TIMEOUT: Duration = Duration::from_secs(15);

/// What a workflow run needs.
pub struct Tools {
    pub claude: PathBuf,
    pub git: PathBuf,
    /// The `PATH` given to `claude` and `git`, so the commands Claude runs
    /// find the same programs as in the user's terminal.
    pub path: OsString,
    /// Plugins every `claude` gets with `--plugin-dir`: the ones Skillflow
    /// writes for the user's added skill folders (`skills::folders`).
    pub plugin_dirs: Vec<PathBuf>,
}

static SEARCH_PATH: OnceCell<OsString> = OnceCell::const_new();

/// The `PATH` to search and to hand to child processes, read once per launch.
pub async fn search_path() -> &'static OsString {
    SEARCH_PATH
        .get_or_init(|| async {
            let shell_path = login_shell_path().await;
            build_search_path(shell_path, env::var_os("PATH"), env::var_os("HOME"))
        })
        .await
}

/// The first executable called `name` on the search path.
pub async fn find(name: &str) -> Option<PathBuf> {
    find_executable(name, search_path().await)
}

pub async fn tools() -> Result<Tools, String> {
    let path = search_path().await.clone();
    let claude = match env::var_os(CLAUDE_PATH_OVERRIDE) {
        Some(explicit) => PathBuf::from(explicit),
        None => find_executable("claude", &path).ok_or_else(|| {
            format!(
                "Claude Code was not found. Install it, or set {CLAUDE_PATH_OVERRIDE} to the claude executable."
            )
        })?,
    };
    let git = find_executable("git", &path).ok_or("Git was not found on this computer.")?;
    Ok(Tools { claude, git, path, plugin_dirs: Vec::new() })
}

/// Asks the user's shell for the `PATH` its profile builds. Interactive and
/// login, so both `.zprofile` and `.zshrc` (or the bash equivalents) apply.
async fn login_shell_path() -> Option<OsString> {
    let shell = env::var_os("SHELL").unwrap_or_else(|| "/bin/zsh".into());
    let script = format!("printf '\\n{SHELL_PATH_MARKER}%s\\n' \"$PATH\"");
    let output = timeout(
        SHELL_TIMEOUT,
        Command::new(shell)
            .args(["-ilc", &script])
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .output(),
    )
    .await
    .ok()?
    .ok()?;
    parse_shell_path(&String::from_utf8_lossy(&output.stdout)).map(OsString::from)
}

/// Profiles can print banners, so the value is read from the marked line only.
fn parse_shell_path(output: &str) -> Option<&str> {
    output
        .lines()
        .rev()
        .find_map(|line| line.strip_prefix(SHELL_PATH_MARKER))
        .filter(|path| !path.is_empty())
}

/// The shell's `PATH` (or the app's own), followed by the usual install
/// locations in case the profile doesn't add them.
fn build_search_path(shell_path: Option<OsString>, app_path: Option<OsString>, home: Option<OsString>) -> OsString {
    let mut directories: Vec<PathBuf> = shell_path
        .or(app_path)
        .map(|path| env::split_paths(&path).collect())
        .unwrap_or_default();
    let home = home.map(PathBuf::from);
    let fallbacks = [
        home.as_ref().map(|home| home.join(".local/bin")),
        home.as_ref().map(|home| home.join(".claude/local")),
        Some(PathBuf::from("/opt/homebrew/bin")),
        Some(PathBuf::from("/usr/local/bin")),
        Some(PathBuf::from("/usr/bin")),
        Some(PathBuf::from("/bin")),
    ];
    for directory in fallbacks.into_iter().flatten() {
        if !directories.contains(&directory) {
            directories.push(directory);
        }
    }
    env::join_paths(directories).unwrap_or_default()
}

fn find_executable(name: &str, path: &OsString) -> Option<PathBuf> {
    env::split_paths(path)
        .map(|directory| directory.join(name))
        .find(|candidate| is_executable(candidate))
}

#[cfg(unix)]
fn is_executable(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    path.metadata()
        .map(|metadata| metadata.is_file() && metadata.permissions().mode() & 0o111 != 0)
        .unwrap_or(false)
}

#[cfg(not(unix))]
fn is_executable(path: &Path) -> bool {
    path.is_file()
}

#[cfg(test)]
mod tests;
