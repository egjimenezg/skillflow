//! Starts each watch's checks at their scheduled times, while the app runs.
//!
//! Every 30 seconds it compares the clock with each enabled watch's schedule.
//! It doesn't sleep until the next check, because a timer that sleeps runs late
//! after the computer wakes up. A slot missed while Skillflow was closed or the
//! computer slept is checked once, at the first tick after (`Schedule::due`).

use std::time::Duration;

use chrono::Local;
use tauri::{AppHandle, Manager};

use super::{check, Trigger, WatchRuntime, WatchesFile};
use crate::accounts::{Accounts, Restoration, SavedAccountsFile};

const TICK: Duration = Duration::from_secs(30);

pub fn spawn(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        // Runs started before the webview listens would never show, and checks
        // need the accounts that reconnect at launch.
        let mut screen_ready = app.state::<WatchRuntime>().screen_ready.subscribe();
        while !*screen_ready.borrow_and_update() {
            if screen_ready.changed().await.is_err() {
                return;
            }
        }
        app.state::<Restoration>().get(&app.state::<SavedAccountsFile>(), &app.state::<Accounts>()).await;

        loop {
            tick(&app);
            tokio::time::sleep(TICK).await;
        }
    });
}

fn tick(app: &AppHandle) {
    let now = Local::now();
    let file = app.state::<WatchesFile>();
    let Ok(stored) = file.read() else { return };
    let due: Vec<(String, Trigger)> = stored
        .watches
        .iter()
        .filter(|watch| watch.enabled)
        .filter_map(|watch| watch.schedule.due(watch.last_handled_slot, &now).map(|(_, trigger)| (watch.id.clone(), trigger)))
        .collect();
    if due.is_empty() {
        return;
    }

    // Each slot counts once, whether its check starts or is skipped.
    let handled = file.update(|stored| {
        for watch in stored.watches.iter_mut().filter(|watch| due.iter().any(|(id, _)| id == &watch.id)) {
            if let Some((slot, _)) = watch.schedule.due(watch.last_handled_slot, &now) {
                watch.last_handled_slot = Some(slot);
            }
        }
        Ok(())
    });
    if let Err(error) = handled {
        eprintln!("Skillflow couldn't record the watches' scheduled checks: {error}");
        return;
    }
    for (watch_id, trigger) in due {
        if let Err(reason) = check::start(app, &watch_id, trigger) {
            check::record_skipped(app, &watch_id, trigger, reason);
        }
    }
}
