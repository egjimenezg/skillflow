use std::fs;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use super::{JsonFile, Versioned};

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
struct Notes {
    #[serde(default)]
    version: u32,
    #[serde(default)]
    items: Vec<String>,
}

impl Versioned for Notes {
    const CURRENT: u32 = 1;
    fn version(&self) -> u32 {
        self.version
    }
    fn set_version(&mut self, version: u32) {
        self.version = version;
    }
}

fn scratch(label: &str) -> PathBuf {
    let folder = std::env::temp_dir().join(format!("skillflow-store-{label}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&folder);
    folder.join("notes.json")
}

#[test]
fn starts_empty_and_keeps_what_was_saved_across_loads() {
    let path = scratch("round-trip");
    let file = JsonFile::<Notes>::load(path.clone());
    assert_eq!(file.read(), Ok(Notes::default()));

    file.update(|notes| {
        notes.items.push("first".into());
        Ok(())
    })
    .unwrap();

    assert_eq!(
        JsonFile::<Notes>::load(path).read(),
        Ok(Notes { version: Notes::CURRENT, items: vec!["first".into()] })
    );
}

#[test]
fn a_failed_change_leaves_memory_and_disk_untouched() {
    let path = scratch("failed-change");
    let file = JsonFile::<Notes>::load(path.clone());

    let result: Result<(), String> = file.update(|notes| {
        notes.items.push("half done".into());
        Err("refused".into())
    });

    assert_eq!((result, file.read(), path.exists()), (Err("refused".into()), Ok(Notes::default()), false));
}

#[test]
fn never_overwrites_a_file_it_could_not_read() {
    let path = scratch("unreadable");
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(&path, "{ not json").unwrap();

    let file = JsonFile::<Notes>::load(path.clone());
    let change = file.update(|notes| {
        notes.items.push("lost".into());
        Ok(())
    });

    assert!(change.unwrap_err().contains("Fix or move that file"));
    assert_eq!(fs::read_to_string(&path).unwrap(), "{ not json");
}

#[test]
fn refuses_a_file_from_a_newer_version() {
    let path = scratch("newer");
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(&path, format!("{{ \"version\": {} }}", Notes::CURRENT + 1)).unwrap();

    assert!(JsonFile::<Notes>::load(path).read().unwrap_err().contains("newer version of Skillflow"));
}
