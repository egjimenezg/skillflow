use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

use super::RunSlots;

#[test]
fn never_runs_more_than_the_limit_at_once_and_lets_the_rest_through_in_turn() {
    let slots = Arc::new(RunSlots::default());
    let running = Arc::new(AtomicUsize::new(0));
    let most_at_once = Arc::new(AtomicUsize::new(0));

    tauri::async_runtime::block_on(async {
        let mut handles = Vec::new();
        for _ in 0..7 {
            let (slots, running, most_at_once) = (slots.clone(), running.clone(), most_at_once.clone());
            handles.push(tauri::async_runtime::spawn(async move {
                let _slot = slots.acquire(|| 3).await;
                let now = running.fetch_add(1, Ordering::SeqCst) + 1;
                most_at_once.fetch_max(now, Ordering::SeqCst);
                tokio::time::sleep(Duration::from_millis(20)).await;
                running.fetch_sub(1, Ordering::SeqCst);
            }));
        }
        for handle in handles {
            handle.await.unwrap();
        }
    });

    assert_eq!(most_at_once.load(Ordering::SeqCst), 3);
}

#[test]
fn a_raised_limit_lets_waiting_runs_start() {
    let slots = Arc::new(RunSlots::default());
    let limit = Arc::new(AtomicUsize::new(1));

    let second_started = tauri::async_runtime::block_on(async {
        let _first = slots.acquire(|| limit.load(Ordering::SeqCst)).await;
        let waiting = {
            let (slots, limit) = (slots.clone(), limit.clone());
            tauri::async_runtime::spawn(async move {
                let _second = slots.acquire(|| limit.load(Ordering::SeqCst)).await;
            })
        };
        tokio::time::sleep(Duration::from_millis(20)).await;
        limit.store(2, Ordering::SeqCst);
        slots.limit_changed();
        tokio::time::timeout(Duration::from_secs(2), waiting).await.is_ok()
    });

    assert!(second_started);
}

#[test]
fn a_run_waiting_for_an_answer_lets_another_have_its_slot_and_takes_it_back() {
    let slots = RunSlots::default();
    let running = || *slots.running.lock().unwrap();

    let counts = tauri::async_runtime::block_on(async {
        let waiting_run = slots.acquire(|| 1).await;
        waiting_run.pause();
        waiting_run.pause();
        let paused = running();
        let other_run = slots.acquire(|| 1).await;
        waiting_run.resume();
        let resumed = running();
        drop(other_run);
        drop(waiting_run);
        (paused, resumed, running())
    });

    assert_eq!(counts, (0, 2, 0));
}
