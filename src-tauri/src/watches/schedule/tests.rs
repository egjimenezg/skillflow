use chrono::{DateTime, FixedOffset, TimeZone, Utc};

use super::{Day, Schedule, Trigger};

fn weekdays_at(time: &str) -> Schedule {
    Schedule { time: time.into(), days: vec![Day::Mon, Day::Tue, Day::Wed, Day::Thu, Day::Fri] }
}

/// A local time six hours behind UTC; 2026-12-05 is a Saturday.
fn local(day: u32, hour: u32, minute: u32, second: u32) -> DateTime<FixedOffset> {
    FixedOffset::west_opt(6 * 3600).unwrap().with_ymd_and_hms(2026, 12, day, hour, minute, second).unwrap()
}

fn utc(day: u32, hour: u32) -> DateTime<Utc> {
    Utc.with_ymd_and_hms(2026, 12, day, hour, 0, 0).unwrap()
}

#[test]
fn finds_the_slots_around_a_weekend_in_local_time() {
    let schedule = weekdays_at("09:00");
    let saturday_morning = local(5, 10, 0, 0);

    assert_eq!(
        (schedule.latest_slot(&saturday_morning), schedule.next_slot(&saturday_morning)),
        (Some(utc(4, 15)), Some(utc(7, 15)))
    );
}

#[test]
fn checks_on_time_within_a_few_minutes_of_the_slot() {
    let schedule = weekdays_at("09:00");

    assert_eq!(schedule.due(Some(utc(4, 15)), &local(7, 9, 0, 30)), Some((utc(7, 15), Trigger::Scheduled)));
}

#[test]
fn checks_once_for_every_slot_missed_while_closed() {
    // Last handled Monday's check; Skillflow reopens on Saturday.
    let schedule = weekdays_at("09:00");

    assert_eq!(
        schedule.due(Some(Utc.with_ymd_and_hms(2026, 11, 30, 15, 0, 0).unwrap()), &local(5, 10, 0, 0)),
        Some((utc(4, 15), Trigger::CatchUp))
    );
}

#[test]
fn never_checks_twice_for_the_same_slot() {
    let schedule = weekdays_at("09:00");

    assert_eq!(schedule.due(Some(utc(4, 15)), &local(5, 10, 0, 0)), None);
}

#[test]
fn a_schedule_without_days_never_checks_by_itself() {
    let schedule = Schedule { time: "09:00".into(), days: vec![] };

    assert_eq!((schedule.due(None, &local(7, 9, 0, 0)), schedule.next_slot(&local(7, 9, 0, 0))), (None, None));
}

#[test]
fn refuses_times_and_days_it_cannot_follow() {
    let results = [
        Schedule { time: "9am".into(), days: vec![Day::Mon] }.validate(),
        Schedule { time: "24:00".into(), days: vec![Day::Mon] }.validate(),
        Schedule { time: "09:00".into(), days: vec![Day::Mon, Day::Tue, Day::Mon] }.validate(),
        weekdays_at("17:30").validate(),
    ];

    assert_eq!(
        results,
        [
            Err("\"9am\" isn't a time of day. Use HH:MM, such as 09:00.".to_string()),
            Err("\"24:00\" isn't a time of day. Use HH:MM, such as 09:00.".to_string()),
            Err("A day is listed twice in the schedule.".to_string()),
            Ok(()),
        ]
    );
}
