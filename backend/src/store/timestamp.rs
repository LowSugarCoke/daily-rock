//! The database's timestamp text, written from Unix seconds.
//!
//! Ratings are stored as `YYYY-MM-DD HH:MM:SS` UTC text, as `CURRENT_TIMESTAMP` writes it.
//! The text sorts like the time itself, so the stores compare it as text. The formatting
//! lives here, with the stores, because it is the stores' storage format; the day a
//! timestamp belongs to is decided in `local_day`.

use crate::local_day::civil_from_days;

const DAY_SECS: i64 = 86_400;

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

/// `unix` as an ISO 8601 UTC instant, `YYYY-MM-DDTHH:MM:SSZ`, the form JSON clients parse.
pub fn format_iso_utc(unix: i64) -> String {
    format!("{}Z", format_timestamp(unix).replacen(' ', "T", 1))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_formats_timestamps_like_current_timestamp() {
        assert_eq!(format_timestamp(0), "1970-01-01 00:00:00");
        assert_eq!(format_timestamp(1_800_000_000), "2027-01-15 08:00:00");
        assert_eq!(format_timestamp(-1), "1969-12-31 23:59:59");
        // A leap day.
        assert_eq!(format_timestamp(1_709_251_199), "2024-02-29 23:59:59");
    }

    #[test]
    fn test_formats_iso_utc_instants() {
        assert_eq!(format_iso_utc(0), "1970-01-01T00:00:00Z");
        assert_eq!(format_iso_utc(1_800_000_000), "2027-01-15T08:00:00Z");
    }
}
