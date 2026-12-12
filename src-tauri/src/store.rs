//! Settings that survive a restart, as JSON files in the app's data folder.
//! The user's work, which is larger and changes often, is in a database
//! instead (`saved_work.rs`).
//!
//! Each file is held in memory and written whole after every change: first to
//! a temporary file next to it, then renamed over it, so a crash can't leave
//! half a file. A file that exists but can't be read is never overwritten:
//! changes are refused with the reason, so the user can fix or move it.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::de::DeserializeOwned;
use serde::Serialize;

/// What every stored file has: its format version. Each file has its own,
/// raised when its format changes. A file from a newer version is refused
/// rather than read with fields this version would drop.
pub trait Versioned {
    /// The version this build writes.
    const CURRENT: u32;
    fn version(&self) -> u32;
    fn set_version(&mut self, version: u32);
}

pub struct JsonFile<T> {
    path: PathBuf,
    contents: Mutex<T>,
    /// Why the file couldn't be read, if it couldn't.
    problem: Option<String>,
}

impl<T: Clone + Default + Serialize + DeserializeOwned + Versioned> JsonFile<T> {
    /// Reads the file, or starts empty when there is none yet.
    pub fn load(path: PathBuf) -> Self {
        let (contents, problem) = match read(&path) {
            Ok(contents) => (contents, None),
            Err(problem) => (T::default(), Some(problem)),
        };
        JsonFile { path, contents: Mutex::new(contents), problem }
    }

    /// A copy of what the file holds, or why it couldn't be read.
    pub fn read(&self) -> Result<T, String> {
        if let Some(problem) = &self.problem {
            return Err(problem.clone());
        }
        self.contents
            .lock()
            .map(|contents| contents.clone())
            .map_err(|_| format!("{} is unavailable.", self.path.display()))
    }

    /// Changes the contents and writes them. When `change` fails or the
    /// write does, nothing changes, in memory or on disk.
    pub fn update<R>(&self, change: impl FnOnce(&mut T) -> Result<R, String>) -> Result<R, String> {
        if let Some(problem) = &self.problem {
            return Err(problem.clone());
        }
        let mut contents = self
            .contents
            .lock()
            .map_err(|_| format!("{} is unavailable.", self.path.display()))?;
        let mut changed = contents.clone();
        let result = change(&mut changed)?;
        changed.set_version(T::CURRENT);
        write(&self.path, &changed)?;
        *contents = changed;
        Ok(result)
    }
}

fn read<T: Default + DeserializeOwned + Versioned>(path: &Path) -> Result<T, String> {
    let text = match fs::read_to_string(path) {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(T::default()),
        Err(error) => return Err(format!("Skillflow couldn't read {}: {error}", path.display())),
    };
    let contents: T = serde_json::from_str(&text).map_err(|error| {
        format!(
            "Skillflow couldn't read {} ({error}). Fix or move that file, then restart Skillflow.",
            path.display()
        )
    })?;
    if contents.version() > T::CURRENT {
        return Err(format!(
            "{} was written by a newer version of Skillflow. Update Skillflow to use it.",
            path.display()
        ));
    }
    Ok(contents)
}

fn write<T: Serialize>(path: &Path, contents: &T) -> Result<(), String> {
    let failed = |error: std::io::Error| format!("Skillflow couldn't save {}: {error}", path.display());
    if let Some(folder) = path.parent() {
        fs::create_dir_all(folder).map_err(failed)?;
    }
    let text = serde_json::to_string_pretty(contents)
        .map_err(|error| format!("Skillflow couldn't save {}: {error}", path.display()))?;
    let temporary = path.with_extension("json.tmp");
    fs::write(&temporary, text).map_err(failed)?;
    fs::rename(&temporary, path).map_err(failed)
}

#[cfg(test)]
mod tests;
