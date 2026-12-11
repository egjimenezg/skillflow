//! When a watch checks, in the computer's own time zone: only when asked, once
//! a day at a time, or every so many minutes, optionally within a window of
//! the day. Mirrored by `WatchSchedule` in `src/lib/tauri/types.ts`.
//!
//! A scheduled time ("slot") counts once. The scheduler remembers the last slot
//! it handled for each watch; whenever a later slot has passed, it checks once
//! and remembers that one. So a check missed while Skillflow was closed or the
//! computer slept runs once, at the next chance, however many slots passed.
//!
//! Slots are wall-clock times. On a daylight saving change, a daily time that
//! doesn't exist that day moves an hour later, and an interval skips the
//! times that don't exist. A wall-clock time that happens twice counts once,
//! at its first occurrence.

use chrono::{DateTime, Datelike, Duration, LocalResult, NaiveDate, NaiveTime, TimeZone, Timelike, Utc, Weekday};
use serde::{Deserialize, Deserializer, Serialize};

/// How late a check can start and still count as on time rather than a catch-up.
const ON_TIME_WITHIN: Duration = Duration::minutes(5);
/// A week and a day covers every weekly slot, whichever day it falls on.
const DAYS_TO_SEARCH: i64 = 8;
/// Well above the scheduler's 30-second tick, so every slot is seen.
pub const MIN_INTERVAL_MINUTES: u32 = 15;
pub const MAX_INTERVAL_MINUTES: u32 = 720;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Day {
    Mon,
    Tue,
    Wed,
    Thu,
    Fri,
    Sat,
    Sun,
}

impl Day {
    fn weekday(self) -> Weekday {
        match self {
            Day::Mon => Weekday::Mon,
            Day::Tue => Weekday::Tue,
            Day::Wed => Weekday::Wed,
            Day::Thu => Weekday::Thu,
            Day::Fri => Weekday::Fri,
            Day::Sat => Weekday::Sat,
            Day::Sun => Weekday::Sun,
        }
    }
}

/// The part of a day an interval schedule checks in, both ends included.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Window {
    /// `HH:MM`, 24-hour.
    pub start: String,
    /// `HH:MM`, later than `start` on the same day.
    pub end: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Schedule {
    /// Only "Check now".
    Manual,
    /// Once a day at `time` (`HH:MM`) on each of `days`.
    Daily { time: String, days: Vec<Day> },
    /// Every `minutes` on each of `days`, counted from the window's start, or
    /// from midnight without a window: every 30 minutes from 09:00 checks at
    /// 09:00, 09:30, 10:00…
    Every { minutes: u32, window: Option<Window>, days: Vec<Day> },
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Trigger {
    Scheduled,
    /// A slot that passed while Skillflow was closed or the computer slept.
    CatchUp,
    /// "Check now".
    Manual,
}

/// Reads a saved schedule, including the format before schedule kinds
/// (`{ time, days }`, version 1 of `watches.json`): a daily time, or only
/// "Check now" when it had no days.
pub fn read<'de, D: Deserializer<'de>>(deserializer: D) -> Result<Schedule, D::Error> {
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Saved {
        Current(Schedule),
        Before { time: String, days: Vec<Day> },
    }
    Ok(match Saved::deserialize(deserializer)? {
        Saved::Current(schedule) => schedule,
        Saved::Before { days, .. } if days.is_empty() => Schedule::Manual,
        Saved::Before { time, days } => Schedule::Daily { time, days },
    })
}

fn time_of_day(text: &str) -> Result<NaiveTime, String> {
    NaiveTime::parse_from_str(text, "%H:%M").map_err(|_| format!("\"{text}\" isn't a time of day. Use HH:MM, such as 09:00."))
}

fn validate_days(days: &[Day]) -> Result<(), String> {
    if days.is_empty() {
        return Err("Choose at least one day for the watch to check on.".into());
    }
    if days.iter().enumerate().any(|(index, day)| days[..index].contains(day)) {
        return Err("A day is listed twice in the schedule.".into());
    }
    Ok(())
}

impl Schedule {
    pub fn validate(&self) -> Result<(), String> {
        match self {
            Schedule::Manual => Ok(()),
            Schedule::Daily { time, days } => {
                time_of_day(time)?;
                validate_days(days)
            }
            Schedule::Every { minutes, window, days } => {
                if !(MIN_INTERVAL_MINUTES..=MAX_INTERVAL_MINUTES).contains(minutes) {
                    return Err(format!(
                        "A watch can check every {MIN_INTERVAL_MINUTES} to {MAX_INTERVAL_MINUTES} minutes, not every {minutes}."
                    ));
                }
                if let Some(window) = window {
                    if time_of_day(&window.end)? <= time_of_day(&window.start)? {
                        return Err(format!(
                            "The window has to end after it starts on the same day; {}–{} doesn't.",
                            window.start, window.end
                        ));
                    }
                }
                validate_days(days)
            }
        }
    }

    fn days(&self) -> &[Day] {
        match self {
            Schedule::Manual => &[],
            Schedule::Daily { days, .. } | Schedule::Every { days, .. } => days,
        }
    }

    /// The wall-clock times the schedule checks at on any day it checks.
    fn times_of_day(&self) -> Vec<NaiveTime> {
        match self {
            Schedule::Manual => Vec::new(),
            Schedule::Daily { time, .. } => time_of_day(time).into_iter().collect(),
            Schedule::Every { minutes, window, .. } => {
                let (start, end) = match window {
                    Some(window) => match (time_of_day(&window.start), time_of_day(&window.end)) {
                        (Ok(start), Ok(end)) => (minutes_of(start), minutes_of(end)),
                        _ => return Vec::new(),
                    },
                    None => (0, 24 * 60 - 1),
                };
                let step = (*minutes).max(MIN_INTERVAL_MINUTES);
                (start..=end)
                    .step_by(step as usize)
                    .filter_map(|minute| NaiveTime::from_hms_opt(minute / 60, minute % 60, 0))
                    .collect()
            }
        }
    }

    /// The slots on `date`, earliest first.
    fn slots_on<Tz: TimeZone>(&self, date: NaiveDate, zone: &Tz) -> Vec<DateTime<Utc>> {
        if !self.days().iter().any(|day| day.weekday() == date.weekday()) {
            return Vec::new();
        }
        let moves_when_skipped = matches!(self, Schedule::Daily { .. });
        let mut slots: Vec<DateTime<Utc>> = self
            .times_of_day()
            .into_iter()
            .filter_map(|time| {
                let local = date.and_time(time);
                match zone.from_local_datetime(&local) {
                    LocalResult::Single(slot) => Some(slot),
                    LocalResult::Ambiguous(earliest, _) => Some(earliest),
                    LocalResult::None if moves_when_skipped => zone.from_local_datetime(&(local + Duration::hours(1))).earliest(),
                    LocalResult::None => None,
                }
            })
            .map(|slot| slot.with_timezone(&Utc))
            .collect();
        slots.sort();
        slots.dedup();
        slots
    }

    /// The most recent slot at or before `now`.
    pub fn latest_slot<Tz: TimeZone>(&self, now: &DateTime<Tz>) -> Option<DateTime<Utc>> {
        let today = now.date_naive();
        let zone = now.timezone();
        let now = now.with_timezone(&Utc);
        (0..DAYS_TO_SEARCH)
            .flat_map(|back| self.slots_on(today - Duration::days(back), &zone).into_iter().rev())
            .find(|slot| *slot <= now)
    }

    /// The first slot after `now`.
    pub fn next_slot<Tz: TimeZone>(&self, now: &DateTime<Tz>) -> Option<DateTime<Utc>> {
        let today = now.date_naive();
        let zone = now.timezone();
        let now = now.with_timezone(&Utc);
        (0..DAYS_TO_SEARCH)
            .flat_map(|ahead| self.slots_on(today + Duration::days(ahead), &zone))
            .find(|slot| *slot > now)
    }

    /// The slot a check is due for, if one has passed since `last_handled`,
    /// and whether it is on time or a catch-up. However many slots passed, it
    /// is only ever the latest one.
    pub fn due<Tz: TimeZone>(&self, last_handled: Option<DateTime<Utc>>, now: &DateTime<Tz>) -> Option<(DateTime<Utc>, Trigger)> {
        let slot = self.latest_slot(now)?;
        if last_handled.is_some_and(|handled| slot <= handled) {
            return None;
        }
        let late_by = now.with_timezone(&Utc) - slot;
        Some((slot, if late_by <= ON_TIME_WITHIN { Trigger::Scheduled } else { Trigger::CatchUp }))
    }
}

fn minutes_of(time: NaiveTime) -> u32 {
    time.hour() * 60 + time.minute()
}

#[cfg(test)]
mod tests;
