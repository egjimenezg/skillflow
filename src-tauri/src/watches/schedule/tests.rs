use chrono::{DateTime, TimeZone, Utc};
use chrono_tz::America::Chicago;
use chrono_tz::Tz;
use serde::Deserialize;

use super::{Day, Schedule, Trigger, Window};

const WEEKDAYS: [Day; 5] = [Day::Mon, Day::Tue, Day::Wed, Day::Thu, Day::Fri];
const EVERY_DAY: [Day; 7] = [Day::Mon, Day::Tue, Day::Wed, Day::Thu, Day::Fri, Day::Sat, Day::Sun];

fn daily(time: &str, days: &[Day]) -> Schedule {
    Schedule::Daily { time: time.into(), days: days.to_vec() }
}

fn every(minutes: u32, window: Option<(&str, &str)>, days: &[Day]) -> Schedule {
    Schedule::Every {
        minutes,
        window: window.map(|(start, end)| Window { start: start.into(), end: end.into() }),
        days: days.to_vec(),
    }
}

/// A wall-clock time in Chicago, which is six hours behind UTC in December.
/// 2026-12-05 is a Saturday and 2026-12-07 a Monday.
fn chicago(month: u32, day: u32, hour: u32, minute: u32) -> DateTime<Tz> {
    Chicago.with_ymd_and_hms(2026, month, day, hour, minute, 0).single().unwrap()
}

fn utc(month: u32, day: u32, hour: u32, minute: u32) -> DateTime<Utc> {
    Utc.with_ymd_and_hms(2026, month, day, hour, minute, 0).unwrap()
}

#[test]
fn a_daily_schedule_finds_the_slots_around_a_weekend() {
    let schedule = daily("09:00", &WEEKDAYS);
    let saturday_morning = chicago(12, 5, 10, 0);

    assert_eq!(
        (schedule.latest_slot(&saturday_morning), schedule.next_slot(&saturday_morning)),
        (Some(utc(12, 4, 15, 0)), Some(utc(12, 7, 15, 0)))
    );
}

#[test]
fn an_interval_lines_up_with_its_window_and_stays_inside_it() {
    let schedule = every(30, Some(("09:00", "18:00")), &WEEKDAYS);

    assert_eq!(
        [
            (schedule.latest_slot(&chicago(12, 7, 10, 40)), schedule.next_slot(&chicago(12, 7, 10, 40))),
            (schedule.latest_slot(&chicago(12, 7, 18, 10)), schedule.next_slot(&chicago(12, 7, 18, 10))),
            (schedule.latest_slot(&chicago(12, 7, 8, 0)), schedule.next_slot(&chicago(12, 7, 8, 0))),
        ],
        [
            // 10:30 and 11:00 on Monday.
            (Some(utc(12, 7, 16, 30)), Some(utc(12, 7, 17, 0))),
            // 18:00 is the last slot; the next is Tuesday at 09:00.
            (Some(utc(12, 8, 0, 0)), Some(utc(12, 8, 15, 0))),
            // Before the window on Monday, the latest slot was Friday's 18:00.
            (Some(utc(12, 5, 0, 0)), Some(utc(12, 7, 15, 0))),
        ]
    );
}

#[test]
fn an_interval_without_a_window_lines_up_with_midnight() {
    // Every 45 minutes from 00:00: …, 09:00, 09:45, 10:30.
    let schedule = every(45, None, &EVERY_DAY);

    assert_eq!(schedule.latest_slot(&chicago(12, 7, 10, 0)), Some(utc(12, 7, 15, 45)));
}

#[test]
fn checks_on_time_within_a_few_minutes_of_the_slot() {
    let schedule = every(15, None, &EVERY_DAY);

    assert_eq!(
        schedule.due(Some(utc(12, 7, 16, 0)), &chicago(12, 7, 10, 17)),
        Some((utc(12, 7, 16, 15), Trigger::Scheduled))
    );
}

#[test]
fn after_sleeping_through_many_slots_it_checks_once_for_the_latest() {
    // Last handled 10:30; the computer wakes at 14:07, after seven slots.
    let schedule = every(30, Some(("09:00", "18:00")), &WEEKDAYS);
    let woke_up = chicago(12, 7, 14, 7);

    let first = schedule.due(Some(utc(12, 7, 16, 30)), &woke_up);
    let after_it = first.and_then(|(slot, _)| schedule.due(Some(slot), &woke_up));

    assert_eq!((first, after_it), (Some((utc(12, 7, 20, 0), Trigger::CatchUp)), None));
}

#[test]
fn a_daily_check_missed_for_days_runs_once() {
    let schedule = daily("09:00", &WEEKDAYS);

    assert_eq!(
        schedule.due(Some(utc(11, 30, 15, 0)), &chicago(12, 5, 10, 0)),
        Some((utc(12, 4, 15, 0), Trigger::CatchUp))
    );
}

#[test]
fn never_checks_twice_for_the_same_slot() {
    assert_eq!(daily("09:00", &WEEKDAYS).due(Some(utc(12, 4, 15, 0)), &chicago(12, 5, 10, 0)), None);
}

#[test]
fn a_manual_schedule_never_checks_by_itself() {
    let now = chicago(12, 7, 9, 0);

    assert_eq!((Schedule::Manual.due(None, &now), Schedule::Manual.next_slot(&now)), (None, None));
}

#[test]
fn when_clocks_spring_forward_an_interval_skips_the_missing_times_and_a_daily_time_moves_later() {
    // 2026-03-08: 02:00 CST becomes 03:00 CDT, so 02:00 and 02:30 don't exist.
    let interval = every(30, None, &EVERY_DAY);
    let daily_at_two_thirty = daily("02:30", &[Day::Sun]);
    let before_the_change = Utc.with_ymd_and_hms(2026, 3, 8, 7, 45, 0).unwrap().with_timezone(&Chicago);

    assert_eq!(
        (interval.next_slot(&before_the_change), daily_at_two_thirty.next_slot(&before_the_change)),
        // 03:00 CDT is 08:00 UTC; 02:30 moves to 03:30 CDT, 08:30 UTC.
        (Some(utc(3, 8, 8, 0)), Some(utc(3, 8, 8, 30)))
    );
}

#[test]
fn when_clocks_fall_back_a_repeated_time_counts_once() {
    // 2026-11-01: 02:00 CDT becomes 01:00 CST, so 01:00–01:59 happens twice.
    let interval = every(30, None, &EVERY_DAY);
    let daily_at_one_thirty = daily("01:30", &[Day::Sun]);
    // 01:40 CDT, between the first 01:30 and the repeated hour.
    let during_the_first_pass = Utc.with_ymd_and_hms(2026, 11, 1, 6, 40, 0).unwrap().with_timezone(&Chicago);

    assert_eq!(
        (
            interval.next_slot(&during_the_first_pass),
            daily_at_one_thirty.latest_slot(&during_the_first_pass),
            daily_at_one_thirty.next_slot(&during_the_first_pass),
        ),
        // The repeated 01:00 and 01:30 CST are skipped: next is 02:00 CST, 08:00 UTC.
        (Some(utc(11, 1, 8, 0)), Some(utc(11, 1, 6, 30)), Some(utc(11, 8, 7, 30)))
    );
}

#[test]
fn refuses_schedules_it_cannot_follow() {
    let results = [
        daily("9am", &[Day::Mon]).validate(),
        daily("09:00", &[]).validate(),
        daily("09:00", &[Day::Mon, Day::Tue, Day::Mon]).validate(),
        every(10, None, &WEEKDAYS).validate(),
        every(30, Some(("18:00", "09:00")), &WEEKDAYS).validate(),
        every(30, Some(("09:00", "18:00")), &WEEKDAYS).validate(),
        Schedule::Manual.validate(),
    ];

    assert_eq!(
        results,
        [
            Err("\"9am\" isn't a time of day. Use HH:MM, such as 09:00.".to_string()),
            Err("Choose at least one day for the watch to check on.".to_string()),
            Err("A day is listed twice in the schedule.".to_string()),
            Err("A watch can check every 15 to 720 minutes, not every 10.".to_string()),
            Err("The window has to end after it starts on the same day; 18:00–09:00 doesn't.".to_string()),
            Ok(()),
            Ok(()),
        ]
    );
}

#[test]
fn reads_schedules_saved_before_schedule_kinds() {
    #[derive(Deserialize)]
    struct Saved {
        #[serde(deserialize_with = "super::read")]
        schedule: Schedule,
    }
    let read = |json: &str| serde_json::from_str::<Saved>(json).map(|saved| saved.schedule).unwrap();

    assert_eq!(
        [
            read(r#"{ "schedule": { "time": "09:00", "days": ["mon", "fri"] } }"#),
            read(r#"{ "schedule": { "time": "09:00", "days": [] } }"#),
            read(r#"{ "schedule": { "kind": "every", "minutes": 30, "window": null, "days": ["sat"] } }"#),
        ],
        [daily("09:00", &[Day::Mon, Day::Fri]), Schedule::Manual, every(30, None, &[Day::Sat])]
    );
}
