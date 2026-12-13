//! "Now", behind a trait so tests can move it across a midnight.

/// A source of the current time.
pub trait Clock: Send + Sync {
    /// The current time as Unix seconds (UTC).
    fn now_unix(&self) -> i64;
}

/// The real time: `Date.now()` on Workers, where `std::time` is unavailable, and the
/// system clock elsewhere.
#[derive(Debug, Clone, Copy, Default)]
pub struct SystemClock;

impl Clock for SystemClock {
    fn now_unix(&self) -> i64 {
        #[cfg(target_arch = "wasm32")]
        {
            (worker::js_sys::Date::now() / 1000.0) as i64
        }
        #[cfg(not(target_arch = "wasm32"))]
        {
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|elapsed| elapsed.as_secs() as i64)
                .unwrap_or_default()
        }
    }
}

/// A clock that only moves when a test says so.
///
/// Compiled for unit tests and for the `test-support` feature, never for the Worker.
#[cfg(any(test, feature = "test-support"))]
#[derive(Debug)]
pub struct TestClock(std::sync::atomic::AtomicI64);

#[cfg(any(test, feature = "test-support"))]
impl TestClock {
    /// A clock stopped at the Unix time `unix`.
    pub fn at(unix: i64) -> Self {
        Self(std::sync::atomic::AtomicI64::new(unix))
    }

    /// A clock stopped at a wall-clock time in `America/Toronto`.
    pub fn at_toronto(year: i64, month: i64, day: i64, hour: i64, minute: i64) -> Self {
        Self::at(crate::local_day::toronto_time(
            year, month, day, hour, minute, 0,
        ))
    }

    /// Moves the clock to the Unix time `unix`.
    pub fn set(&self, unix: i64) {
        self.0.store(unix, std::sync::atomic::Ordering::SeqCst);
    }

    /// Moves the clock to a wall-clock time in `America/Toronto`.
    pub fn set_toronto(&self, year: i64, month: i64, day: i64, hour: i64, minute: i64) {
        self.set(crate::local_day::toronto_time(
            year, month, day, hour, minute, 0,
        ));
    }

    /// Moves the clock forward by `secs` seconds.
    pub fn advance(&self, secs: i64) {
        self.0.fetch_add(secs, std::sync::atomic::Ordering::SeqCst);
    }
}

#[cfg(any(test, feature = "test-support"))]
impl Clock for TestClock {
    fn now_unix(&self) -> i64 {
        self.0.load(std::sync::atomic::Ordering::SeqCst)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_system_clock_is_after_2026() {
        assert!(SystemClock.now_unix() > 1_767_225_600); // 2026-01-01
    }

    #[test]
    fn test_test_clock_only_moves_when_told() {
        let clock = TestClock::at_toronto(2026, 12, 12, 9, 0);
        let start = clock.now_unix();
        assert_eq!(clock.now_unix(), start);
        clock.advance(3600);
        assert_eq!(clock.now_unix(), start + 3600);
        clock.set(5);
        assert_eq!(clock.now_unix(), 5);
    }
}
