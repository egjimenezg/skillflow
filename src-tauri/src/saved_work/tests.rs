use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;

use rusqlite::Connection;
use serde_json::json;

use super::{ChoiceFor, SavedWork, SavedWorkDatabase, SavedWorkflow, FORMAT};
use crate::runs::checkers::{Agent, Checker};

fn scratch(label: &str) -> PathBuf {
    let folder = std::env::temp_dir().join(format!("skillflow-saved-work-{label}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&folder);
    folder.join("skillflow.db")
}

fn workflow(skill: &str) -> SavedWorkflow {
    SavedWorkflow {
        graph: json!({ "nodes": { "n1": { "id": "n1", "skillName": skill } }, "edges": [] }),
        template_id: Some("template-1".into()),
    }
}

#[test]
fn gives_everything_back_after_reopening_with_only_the_latest_of_each() {
    let path = scratch("reopen");
    let checker = Checker { agent: Agent::Codex, model: "gpt-sol".into(), effort: "high".into() };
    let drawer = Checker { agent: Agent::Claude, model: "haiku".into(), effort: "low".into() };
    {
        let database = SavedWorkDatabase::open(&path);
        database.save_workflow("octo/app#1", &workflow("lint")).unwrap();
        database.save_workflow("octo/app#1", &workflow("review")).unwrap();
        database.save_run("octo/app#1", &json!({ "id": "run-1" })).unwrap();
        database.save_run("octo/app#1", &json!({ "id": "run-2", "findings": [{ "title": "Niño's \"quote\"" }] })).unwrap();
        database.save_checker(ChoiceFor::DoubleCheck, &checker).unwrap();
        database.save_checker(ChoiceFor::Diagram, &drawer).unwrap();
        database.save_selected_repositories(7, &["octo/app".into(), "octo/site".into()]).unwrap();
    }

    let work = SavedWorkDatabase::open(&path).read().unwrap();

    assert_eq!(work.workflows, BTreeMap::from([("octo/app#1".to_string(), workflow("review"))]));
    assert_eq!(
        work.runs.into_iter().map(|(pull_request, saved)| (pull_request, saved.run)).collect::<Vec<_>>(),
        [("octo/app#1".to_string(), json!({ "id": "run-2", "findings": [{ "title": "Niño's \"quote\"" }] }))]
    );
    assert_eq!((work.checker, work.diagram_checker), (Some(checker), Some(drawer)));
    assert_eq!(work.selected_repositories, BTreeMap::from([(7, vec!["octo/app".to_string(), "octo/site".to_string()])]));
}

#[test]
fn forgets_an_emptied_workflow_and_an_empty_selection() {
    let database = SavedWorkDatabase::open(&scratch("emptied"));
    database.save_workflow("octo/app#1", &workflow("lint")).unwrap();
    database.save_selected_repositories(7, &["octo/app".into()]).unwrap();

    database.save_workflow("octo/app#1", &SavedWorkflow { graph: json!({ "nodes": {}, "edges": [] }), template_id: None }).unwrap();
    database.save_selected_repositories(7, &[]).unwrap();

    assert_eq!(database.read(), Ok(SavedWork::default()));
}

#[test]
fn refuses_work_it_could_not_give_back() {
    let database = SavedWorkDatabase::open(&scratch("invalid"));

    assert_eq!(
        [
            database.save_run("octo/app", &json!({})),
            database.save_run("octo/../app#1", &json!({})),
            database.save_run("octo/app#1", &json!("run")),
            database.save_workflow("octo/app#1", &SavedWorkflow { graph: json!([]), template_id: None }),
            database.save_selected_repositories(7, &["octo".into()]),
        ],
        [
            Err("This work can't be saved: its pull request is invalid.".to_string()),
            Err("This work can't be saved: its pull request is invalid.".to_string()),
            Err("This run can't be saved: it isn't a run.".to_string()),
            Err("This workflow can't be saved: it has no steps list.".to_string()),
            Err("One of the selected repositories has an invalid name.".to_string()),
        ]
    );
}

#[test]
fn never_overwrites_a_file_it_cannot_read() {
    let path = scratch("unreadable");
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    let contents = "This is not a database. ".repeat(50);
    fs::write(&path, &contents).unwrap();

    let database = SavedWorkDatabase::open(&path);
    let refused = database.save_run("octo/app#1", &json!({})).unwrap_err();

    assert!(refused.contains("file is not a database") && refused.contains("Fix or move that file"), "{refused}");
    assert_eq!(database.read(), Err(refused));
    assert_eq!(fs::read_to_string(&path).unwrap(), contents);
}

#[test]
fn refuses_a_database_from_a_newer_version() {
    let path = scratch("newer");
    SavedWorkDatabase::open(&path).save_run("octo/app#1", &json!({})).unwrap();
    Connection::open(&path).unwrap().pragma_update(None, "user_version", FORMAT + 1).unwrap();

    assert_eq!(
        SavedWorkDatabase::open(&path).read(),
        Err(format!("{} was written by a newer version of Skillflow. Update Skillflow to use it.", path.display()))
    );
}
