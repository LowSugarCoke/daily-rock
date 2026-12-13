//! The calendar day that decides when the next song unlocks.
//!
//! A day runs from one midnight in [`DAY_TIME_ZONE`] to the next, so a 23:30 listen in
//! Toronto is still that day even though it is already tomorrow in UTC. The Worker runs
//! on wasm32 with no system time zone database, and bundling `chrono-tz` for one zone
//! would add far more than it saves, so the zone's rules are written out here: since 2007
//! Toronto is on EDT (UTC-4) from 02:00 on the second Sunday of March to 02:00 on the
//! first Sunday of November, and on EST (UTC-5) the rest of the year. Dates before 2007
//! used other rules and are not modelled; the app did not exist then.
//!
//! Times are Unix seconds (UTC). The database stores ratings as `YYYY-MM-DD HH:MM:SS`
//! UTC text (`CURRENT_TIMESTAMP`), which sorts like the time itself, so a day is turned
//! into a `[start, end)` pair of such strings and the store compares text.

/// The zone whose midnight starts a new day. The one place the zone is named.
pub const DAY_TIME_ZONE: &str = "America/Toronto";

const EST_OFFSET_SECS: i64 = -5 * 3600;
const EDT_OFFSET_SECS: i64 = -4 * 3600;
const DAY_SECS: i64 = 86_400;

/// A local calendar day as the UTC instants it starts and ends at.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LocalDay {
    /// Local midnight that starts the day, in Unix seconds.
    pub start: i64,
    /// Local midnight that starts the next day, in Unix seconds. Exclusive.
    pub end: i64,
}

impl LocalDay {
    /// The day in `DAY_TIME_ZONE` that contains the instant `unix`.
    pub fn containing(unix: i64) -> Self {
        let local_days = (unix + utc_offset_secs(unix)).div_euclid(DAY_SECS);
        Self {
            start: local_midnight(local_days),
            end: local_midnight(local_days + 1),
        }
    }

    /// `start` as the database's `YYYY-MM-DD HH:MM:SS` UTC text.
    pub fn start_timestamp(&self) -> String {
        format_timestamp(self.start)
    }

    /// `end` as the database's `YYYY-MM-DD HH:MM:SS` UTC text.
    pub fn end_timestamp(&self) -> String {
        format_timestamp(self.end)
    }
}

/// Seconds to add to UTC to get Toronto wall-clock time at the instant `unix`.
pub fn utc_offset_secs(unix: i64) -> i64 {
    let year = civil_from_days(unix.div_euclid(DAY_SECS)).0;
    // 02:00 EST is 07:00 UTC, and 02:00 EDT is 06:00 UTC.
    let dst_start = days_from_civil(year, 3, nth_sunday(year, 3, 2)) * DAY_SECS + 7 * 3600;
    let dst_end = days_from_civil(year, 11, nth_sunday(year, 11, 1)) * DAY_SECS + 6 * 3600;
    if (dst_start..dst_end).contains(&unix) {
        EDT_OFFSET_SECS
    } else {
        EST_OFFSET_SECS
    }
}

/// The instant at which the Toronto wall clock reads `local_secs` (seconds since
/// 1970-01-01 00:00 on that clock). A wall time that happens twice (the hour after the
/// November change) resolves to its first, EDT, occurrence; one that never happens (the
/// hour skipped in March) resolves to the instant that clock time would have been in EST.
pub fn local_to_unix(local_secs: i64) -> i64 {
    [EDT_OFFSET_SECS, EST_OFFSET_SECS]
        .into_iter()
        .map(|offset| local_secs - offset)
        .find(|&unix| utc_offset_secs(unix) == (local_secs - unix))
        .unwrap_or(local_secs - EST_OFFSET_SECS)
}

/// The instant of Toronto midnight at the start of `local_days` (days since 1970-01-01).
fn local_midnight(local_days: i64) -> i64 {
    local_to_unix(local_days * DAY_SECS)
}

/// The instant of a Toronto wall-clock time, for building readable test times.
pub fn toronto_time(year: i64, month: i64, day: i64, hour: i64, minute: i64, second: i64) -> i64 {
    local_to_unix(days_from_civil(year, month, day) * DAY_SECS + hour * 3600 + minute * 60 + second)
}

/// `unix` as the database writes `CURRENT_TIMESTAMP`: `YYYY-MM-DD HH:MM:SS` in UTC.
pub fn format_timestamp(unix: i64) -> String {
    let (year, month, day) = civil_from_days(unix.div_euclid(DAY_SECS));
    let secs = unix.rem_euclid(DAY_SECS);
    format!(
        "{year:04}-{month:02}-{day:02} {:02}:{:02}:{:02}",
        secs / 3600,
        secs % 3600 / 60,
        secs % 60
    )
}

/// The day of the month of the `n`th Sunday (1-based) of `month` in `year`.
fn nth_sunday(year: i64, month: i64, n: i64) -> i64 {
    // 0 = Sunday. 1970-01-01 was a Thursday.
    let first_weekday = (days_from_civil(year, month, 1) + 4).rem_euclid(7);
    1 + (7 - first_weekday) % 7 + 7 * (n - 1)
}

/// Days since 1970-01-01 of a proleptic Gregorian date (Howard Hinnant's algorithm).
fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let year = if month <= 2 { year - 1 } else { year };
    let era = year.div_euclid(400);
    let year_of_era = year - era * 400;
    let day_of_year = (153 * (month + if month > 2 { -3 } else { 9 }) + 2) / 5 + day - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    era * 146_097 + day_of_era - 719_468
}

/// The `(year, month, day)` of a day count since 1970-01-01 (inverse of `days_from_civil`).
fn civil_from_days(days: i64) -> (i64, i64, i64) {
    let days = days + 719_468;
    let era = days.div_euclid(146_097);
    let day_of_era = days - era * 146_097;
    let year_of_era =
        (day_of_era - day_of_era / 1460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_part = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month_part + 2) / 5 + 1;
    let month = if month_part < 10 {
        month_part + 3
    } else {
        month_part - 9
    };
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    (year, month, day)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn day_of(unix: i64) -> (String, String) {
        let day = LocalDay::containing(unix);
        (day.start_timestamp(), day.end_timestamp())
    }

    #[test]
    fn test_formats_timestamps_like_current_timestamp() {
        assert_eq!(format_timestamp(0), "1970-01-01 00:00:00");
        assert_eq!(format_timestamp(1_800_000_000), "2027-01-15 08:00:00");
        assert_eq!(format_timestamp(-1), "1969-12-31 23:59:59");
        // A leap day.
        assert_eq!(format_timestamp(1_709_251_199), "2024-02-29 23:59:59");
    }

    #[test]
    fn test_civil_date_conversion_round_trips() {
        for days in (-800_000..800_000).step_by(997) {
            let (y, m, d) = civil_from_days(days);
            assert_eq!(days_from_civil(y, m, d), days, "{y}-{m}-{d}");
        }
    }

    #[test]
    fn test_dst_transition_dates_2026_and_2027() {
        // Second Sunday of March and first Sunday of November.
        assert_eq!(nth_sunday(2026, 3, 2), 8);
        assert_eq!(nth_sunday(2026, 11, 1), 1);
        assert_eq!(nth_sunday(2027, 3, 2), 14);
        assert_eq!(nth_sunday(2027, 11, 1), 7);
        assert_eq!(nth_sunday(2025, 3, 2), 9);
        assert_eq!(nth_sunday(2025, 11, 1), 2);
    }

    #[test]
    fn test_offset_changes_at_two_am_on_the_transition_days() {
        // 2026-03-08: 06:59:59 UTC is 01:59:59 EST, 07:00:00 UTC is 03:00:00 EDT.
        let spring = days_from_civil(2026, 3, 8) * DAY_SECS + 7 * 3600;
        assert_eq!(utc_offset_secs(spring - 1), EST_OFFSET_SECS);
        assert_eq!(utc_offset_secs(spring), EDT_OFFSET_SECS);
        // 2026-11-01: 05:59:59 UTC is 01:59:59 EDT, 06:00:00 UTC is 01:00:00 EST again.
        let autumn = days_from_civil(2026, 11, 1) * DAY_SECS + 6 * 3600;
        assert_eq!(utc_offset_secs(autumn - 1), EDT_OFFSET_SECS);
        assert_eq!(utc_offset_secs(autumn), EST_OFFSET_SECS);
        // 2027 follows the same rules on its own dates.
        let spring_2027 = days_from_civil(2027, 3, 14) * DAY_SECS + 7 * 3600;
        assert_eq!(utc_offset_secs(spring_2027 - 1), EST_OFFSET_SECS);
        assert_eq!(utc_offset_secs(spring_2027), EDT_OFFSET_SECS);
        let autumn_2027 = days_from_civil(2027, 11, 7) * DAY_SECS + 6 * 3600;
        assert_eq!(utc_offset_secs(autumn_2027 - 1), EDT_OFFSET_SECS);
        assert_eq!(utc_offset_secs(autumn_2027), EST_OFFSET_SECS);
    }

    #[test]
    fn test_a_winter_day_runs_from_0500_utc_to_0500_utc() {
        let noon = toronto_time(2026, 12, 12, 12, 0, 0);
        assert_eq!(
            day_of(noon),
            (
                "2026-12-12 05:00:00".to_string(),
                "2026-12-13 05:00:00".to_string()
            )
        );
    }

    #[test]
    fn test_a_summer_day_runs_from_0400_utc_to_0400_utc() {
        let noon = toronto_time(2026, 7, 1, 12, 0, 0);
        assert_eq!(
            day_of(noon),
            (
                "2026-07-01 04:00:00".to_string(),
                "2026-07-02 04:00:00".to_string()
            )
        );
    }

    #[test]
    fn test_2330_in_toronto_is_still_the_same_day_although_utc_has_moved_on() {
        let late = toronto_time(2026, 12, 12, 23, 30, 0);
        assert_eq!(format_timestamp(late), "2026-12-13 04:30:00");
        assert_eq!(
            day_of(late),
            (
                "2026-12-12 05:00:00".to_string(),
                "2026-12-13 05:00:00".to_string()
            )
        );
        // One minute after midnight is the next day.
        let after = toronto_time(2026, 12, 13, 0, 1, 0);
        assert_eq!(
            LocalDay::containing(after).start,
            LocalDay::containing(late).end
        );
    }

    #[test]
    fn test_the_spring_forward_day_is_23_hours_long() {
        let day = LocalDay::containing(toronto_time(2026, 3, 8, 12, 0, 0));
        assert_eq!(day.start_timestamp(), "2026-03-08 05:00:00"); // 00:00 EST
        assert_eq!(day.end_timestamp(), "2026-03-09 04:00:00"); // 00:00 EDT
        assert_eq!(day.end - day.start, 23 * 3600);
        // The hour that is skipped (02:00 to 03:00) has no clock time, but the
        // instants on either side of the change belong to the same day.
        let before = LocalDay::containing(day.start + 2 * 3600 - 1); // 01:59:59 EST
        let after = LocalDay::containing(day.start + 2 * 3600); // 03:00:00 EDT
        assert_eq!(before, day);
        assert_eq!(after, day);
        // 2027 too.
        let day_2027 = LocalDay::containing(toronto_time(2027, 3, 14, 12, 0, 0));
        assert_eq!(day_2027.start_timestamp(), "2027-03-14 05:00:00");
        assert_eq!(day_2027.end - day_2027.start, 23 * 3600);
    }

    #[test]
    fn test_the_fall_back_day_is_25_hours_long() {
        let day = LocalDay::containing(toronto_time(2026, 11, 1, 12, 0, 0));
        assert_eq!(day.start_timestamp(), "2026-11-01 04:00:00"); // 00:00 EDT
        assert_eq!(day.end_timestamp(), "2026-11-02 05:00:00"); // 00:00 EST
        assert_eq!(day.end - day.start, 25 * 3600);
        // Both 01:30s (EDT and EST) are inside the one day.
        let first_0130 = day.start + 3600 + 1800;
        let second_0130 = first_0130 + 3600;
        assert_eq!(LocalDay::containing(first_0130), day);
        assert_eq!(LocalDay::containing(second_0130), day);
        // 2027 too.
        let day_2027 = LocalDay::containing(toronto_time(2027, 11, 7, 12, 0, 0));
        assert_eq!(day_2027.start_timestamp(), "2027-11-07 04:00:00");
        assert_eq!(day_2027.end - day_2027.start, 25 * 3600);
    }

    #[test]
    fn test_days_are_contiguous_across_a_whole_year() {
        let mut day = LocalDay::containing(toronto_time(2026, 1, 1, 0, 0, 0));
        for _ in 0..730 {
            let next = LocalDay::containing(day.end);
            assert_eq!(next.start, day.end);
            assert!((23 * 3600..=25 * 3600).contains(&(day.end - day.start)));
            day = next;
        }
    }
}
