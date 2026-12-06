//! When a watch checks: a time of day on chosen days of the week, in the
//! computer's own time zone.
//!
//! A scheduled time ("slot") counts once. The scheduler remembers the last slot
//! it handled for each watch; whenever a later slot has passed, it checks once
//! and remembers that one. So a check missed while Skillflow was closed or the
//! computer slept runs once, at the next chance, however many slots passed.

use chrono::{DateTime, Datelike, Duration, LocalResult, NaiveDate, NaiveTime, TimeZone, Utc, Weekday};
use serde::{Deserialize, Serialize};

/// How late a check can start and still count as on time rather than a catch-up.
const ON_TIME_WITHIN: Duration = Duration::minutes(5);
/// A week and a day covers every weekly slot, whichever day it falls on.
const DAYS_TO_SEARCH: i64 = 8;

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

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Schedule {
    /// `HH:MM`, 24-hour.
    pub time: String,
    /// No days means the watch only checks when asked to.
    pub days: Vec<Day>,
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

impl Schedule {
    pub fn validate(&self) -> Result<(), String> {
        self.time_of_day()?;
        let repeated = self.days.iter().enumerate().any(|(index, day)| self.days[..index].contains(day));
        if repeated {
            return Err("A day is listed twice in the schedule.".into());
        }
        Ok(())
    }

    fn time_of_day(&self) -> Result<NaiveTime, String> {
        NaiveTime::parse_from_str(&self.time, "%H:%M")
            .map_err(|_| format!("\"{}\" isn't a time of day. Use HH:MM, such as 09:00.", self.time))
    }

    /// The slot on `date`, if the schedule has one that day. A time skipped by
    /// a daylight saving change moves an hour later; a repeated one counts once.
    fn slot_on<Tz: TimeZone>(&self, date: NaiveDate, zone: &Tz) -> Option<DateTime<Utc>> {
        if !self.days.iter().any(|day| day.weekday() == date.weekday()) {
            return None;
        }
        let local = date.and_time(self.time_of_day().ok()?);
        let slot = match zone.from_local_datetime(&local) {
            LocalResult::Single(slot) => slot,
            LocalResult::Ambiguous(earliest, _) => earliest,
            LocalResult::None => zone.from_local_datetime(&(local + Duration::hours(1))).earliest()?,
        };
        Some(slot.with_timezone(&Utc))
    }

    /// The most recent slot at or before `now`.
    pub fn latest_slot<Tz: TimeZone>(&self, now: &DateTime<Tz>) -> Option<DateTime<Utc>> {
        let today = now.date_naive();
        (0..DAYS_TO_SEARCH)
            .filter_map(|back| self.slot_on(today - Duration::days(back), &now.timezone()))
            .find(|slot| *slot <= now.with_timezone(&Utc))
    }

    /// The first slot after `now`.
    pub fn next_slot<Tz: TimeZone>(&self, now: &DateTime<Tz>) -> Option<DateTime<Utc>> {
        let today = now.date_naive();
        (0..DAYS_TO_SEARCH)
            .filter_map(|ahead| self.slot_on(today + Duration::days(ahead), &now.timezone()))
            .find(|slot| *slot > now.with_timezone(&Utc))
    }

    /// The slot a check is due for, if one has passed since `last_handled`,
    /// and whether it is on time or a catch-up.
    pub fn due<Tz: TimeZone>(&self, last_handled: Option<DateTime<Utc>>, now: &DateTime<Tz>) -> Option<(DateTime<Utc>, Trigger)> {
        let slot = self.latest_slot(now)?;
        if last_handled.is_some_and(|handled| slot <= handled) {
            return None;
        }
        let late_by = now.with_timezone(&Utc) - slot;
        Some((slot, if late_by <= ON_TIME_WITHIN { Trigger::Scheduled } else { Trigger::CatchUp }))
    }
}

#[cfg(test)]
mod tests;
