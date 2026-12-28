//! When the background update check runs (updater.rs): a few seconds after
//! launch, then every 10 minutes, and again when the window comes back after
//! 5+ minutes away. A failed check (offline, GitHub down) backs off: 1, 2, 4…
//! up to 60 minutes, so a computer without a network isn't asked every few
//! seconds. Times are wall-clock milliseconds, so a computer that slept all
//! night checks as soon as it wakes; tests drive it with plain numbers.

use semver::Version;

pub const FIRST_CHECK_MS: u64 = 5_000;
pub const CHECK_EVERY_MS: u64 = 10 * 60_000;
/// Away (window not focused) at least this long: check when it comes back.
pub const AWAY_MS: u64 = 5 * 60_000;
const RETRY_FIRST_MS: u64 = 60_000;
const RETRY_MAX_MS: u64 = 60 * 60_000;
/// 2^6 minutes is already past the cap.
const RETRY_MAX_DOUBLINGS: u32 = 6;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Schedule {
    next_at: u64,
    failures: u32,
    away_since: Option<u64>,
}

/// How long to wait after `failures` failed checks in a row (at least 1).
pub fn retry_delay(failures: u32) -> u64 {
    let doublings = failures.saturating_sub(1).min(RETRY_MAX_DOUBLINGS);
    (RETRY_FIRST_MS << doublings).min(RETRY_MAX_MS)
}

impl Schedule {
    /// The app just started at `now`.
    pub fn new(now: u64) -> Self {
        Self {
            next_at: now + FIRST_CHECK_MS,
            failures: 0,
            away_since: None,
        }
    }

    pub fn due(&self, now: u64) -> bool {
        now >= self.next_at
    }

    pub fn next_at(&self) -> u64 {
        self.next_at
    }

    /// Failed checks in a row (0 after a good one).
    pub fn failures(&self) -> u32 {
        self.failures
    }

    /// A check (background or asked for) ended at `now`.
    pub fn checked(&mut self, now: u64, ok: bool) {
        if ok {
            self.failures = 0;
            self.next_at = now + CHECK_EVERY_MS;
        } else {
            self.failures = self.failures.saturating_add(1);
            self.next_at = now + retry_delay(self.failures);
        }
    }

    /// The main window lost (`false`) or got (`true`) the focus. Coming back
    /// after `AWAY_MS` makes a check due now, unless checks are backing off.
    pub fn focus_changed(&mut self, now: u64, focused: bool) {
        if !focused {
            self.away_since.get_or_insert(now);
            return;
        }
        let Some(since) = self.away_since.take() else {
            return;
        };
        if now.saturating_sub(since) >= AWAY_MS && self.failures == 0 {
            self.next_at = self.next_at.min(now);
        }
    }
}

/// The release on the server is newer than the installed version (semver:
/// 0.1.100 is newer than 0.1.99). An older or equal one is never installed.
pub fn is_newer(current: &Version, remote: &Version) -> bool {
    remote > current
}

/// `is_newer` for version strings ("v0.1.53" or "0.1.53"); false when either
/// one doesn't parse.
pub fn is_newer_str(current: &str, remote: &str) -> bool {
    let parse = |text: &str| Version::parse(text.trim().trim_start_matches('v')).ok();
    match (parse(current), parse(remote)) {
        (Some(current), Some(remote)) => is_newer(&current, &remote),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const MINUTE: u64 = 60_000;
    const START: u64 = 1_000_000;

    #[test]
    fn first_check_runs_seconds_after_launch() {
        let schedule = Schedule::new(START);
        assert!(!schedule.due(START));
        assert!(!schedule.due(START + FIRST_CHECK_MS - 1));
        assert!(schedule.due(START + FIRST_CHECK_MS));
    }

    #[test]
    fn checks_every_ten_minutes_after_a_good_check() {
        let mut schedule = Schedule::new(START);
        schedule.checked(START + 5_000, true);
        assert!(!schedule.due(START + 5_000 + 10 * MINUTE - 1));
        assert!(schedule.due(START + 5_000 + 10 * MINUTE));
    }

    #[test]
    fn failures_back_off_and_cap_at_an_hour() {
        assert_eq!(retry_delay(1), MINUTE);
        assert_eq!(retry_delay(2), 2 * MINUTE);
        assert_eq!(retry_delay(3), 4 * MINUTE);
        assert_eq!(retry_delay(6), 32 * MINUTE);
        assert_eq!(retry_delay(7), 60 * MINUTE);
        assert_eq!(retry_delay(500), 60 * MINUTE);

        let mut schedule = Schedule::new(START);
        schedule.checked(START, false);
        schedule.checked(START, false);
        assert_eq!(schedule.failures(), 2);
        assert_eq!(schedule.next_at(), START + 2 * MINUTE);
        // A good check resets the backoff.
        schedule.checked(START, true);
        assert_eq!(schedule.failures(), 0);
        assert_eq!(schedule.next_at(), START + 10 * MINUTE);
    }

    #[test]
    fn coming_back_after_five_minutes_checks_now() {
        let mut schedule = Schedule::new(START);
        schedule.checked(START, true);
        schedule.focus_changed(START + MINUTE, false);
        let back = START + MINUTE + AWAY_MS;
        schedule.focus_changed(back, true);
        assert!(schedule.due(back));
    }

    #[test]
    fn a_short_trip_away_changes_nothing() {
        let mut schedule = Schedule::new(START);
        schedule.checked(START, true);
        schedule.focus_changed(START + MINUTE, false);
        schedule.focus_changed(START + 3 * MINUTE, true);
        assert!(!schedule.due(START + 3 * MINUTE));
        assert_eq!(schedule.next_at(), START + 10 * MINUTE);
    }

    #[test]
    fn repeated_blur_keeps_the_first_time_away() {
        let mut schedule = Schedule::new(START);
        schedule.checked(START, true);
        schedule.focus_changed(START, false);
        schedule.focus_changed(START + 4 * MINUTE, false);
        schedule.focus_changed(START + 5 * MINUTE, true);
        assert!(schedule.due(START + 5 * MINUTE));
    }

    #[test]
    fn coming_back_does_not_skip_the_backoff() {
        let mut schedule = Schedule::new(START);
        schedule.checked(START, false);
        schedule.checked(START, false);
        schedule.checked(START, false);
        schedule.focus_changed(START, false);
        schedule.focus_changed(START + AWAY_MS, true);
        assert_eq!(schedule.next_at(), START + 4 * MINUTE);
        assert!(!schedule.due(START + MINUTE));
    }

    #[test]
    fn focus_without_a_blur_changes_nothing() {
        let mut schedule = Schedule::new(START);
        schedule.focus_changed(START + 20 * MINUTE, true);
        assert_eq!(schedule.next_at(), START + FIRST_CHECK_MS);
    }

    #[test]
    fn versions_compare_as_numbers() {
        assert!(is_newer_str("0.1.52", "0.1.53"));
        assert!(is_newer_str("0.1.99", "0.1.100"));
        assert!(is_newer_str("0.1.9", "0.2.0"));
        assert!(is_newer_str("v0.1.52", "v0.1.53"));
        assert!(!is_newer_str("0.1.53", "0.1.53"));
        assert!(!is_newer_str("0.1.53", "0.1.52"));
        assert!(!is_newer_str("0.1.100", "0.1.99"));
        assert!(!is_newer_str("0.1.52", "not a version"));
        // A prerelease of the installed version is older than it.
        assert!(!is_newer_str("0.2.0", "0.2.0-beta.1"));
        assert!(is_newer_str("0.2.0-beta.1", "0.2.0"));
    }
}
