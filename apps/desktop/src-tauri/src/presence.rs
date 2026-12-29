//! Is the person at the computer, and is a game, a video or a presentation
//! in front of them? Asked before an update installs on its own (updater.rs):
//! it never installs while someone uses the computer, whatever app they use.
//!
//! - **Away**: the operating system's own input idle time, for the whole
//!   computer (not only Handoff's window). Windows `GetLastInputInfo`,
//!   macOS `HIDIdleTime` (IOKit, read with `ioreg`), Linux `xprintidle`,
//!   the `org.freedesktop.ScreenSaver` / GNOME Mutter idle monitors or
//!   logind's `IdleHint`. Nothing answers: unknown, and nothing installs
//!   on its own (it waits for quit or the next launch).
//! - **Fullscreen**: something that must not be interrupted is in front.
//!   Windows `SHQueryUserNotificationState` (busy, Direct3D fullscreen,
//!   presentation mode, fullscreen app), a foreground window that covers
//!   its whole monitor (borderless games), and an app keeping the display
//!   on (games and video players do, since gamepads don't count as input).
//!   macOS: an app keeping the display on (`pmset -g assertions`). Linux:
//!   the session's idle inhibitor (GNOME `IsInhibited`), and on X11 the
//!   active window's `_NET_WM_STATE_FULLSCREEN` (`xprop`), which every
//!   desktop sets for a fullscreen game, video or slideshow.
//!
//! The probes sit behind [`Probe`] so the rules are tested with fakes.

use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use serde::Serialize;

/// Away from the computer at least this long before an update installs on
/// its own.
pub const AWAY_MS: u64 = 10 * 60_000;
/// Debug builds and `e2e-updates` test builds only: a shorter time away, in
/// milliseconds, so the real-update e2e doesn't wait 10 minutes.
#[cfg(any(debug_assertions, feature = "e2e-updates"))]
const AWAY_MS_ENV: &str = "HANDOFF_UPDATE_AWAY_MS";
/// "Update when they finish" (the person asked earlier) goes ahead only
/// once nobody has touched the computer for this long.
pub const QUIET_MS: u64 = 2 * 60_000;
/// A probe command that takes longer than this gives no answer.
const COMMAND_TIMEOUT: Duration = Duration::from_secs(2);

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Presence {
    /// Since the last key press, click or mouse move anywhere on the
    /// computer. `None`: the system can't tell.
    pub user_idle_ms: Option<u64>,
    /// A game, video, presentation or fullscreen app is in front. `None`:
    /// the system can't tell.
    pub fullscreen: Option<bool>,
}

pub trait Probe {
    fn user_idle_ms(&self) -> Option<u64>;
    fn fullscreen(&self) -> Option<bool>;
}

pub fn read(probe: &dyn Probe) -> Presence {
    Presence {
        user_idle_ms: probe.user_idle_ms(),
        fullscreen: probe.fullscreen(),
    }
}

/// How long the person must be away before an update installs on its own:
/// [`AWAY_MS`], or the test builds' `HANDOFF_UPDATE_AWAY_MS`.
pub fn away_ms() -> u64 {
    #[cfg(any(debug_assertions, feature = "e2e-updates"))]
    if let Some(ms) = std::env::var(AWAY_MS_ENV)
        .ok()
        .and_then(|value| value.trim().parse().ok())
    {
        return ms;
    }
    AWAY_MS
}

/// What the web app polls (`update_presence`): the presence and the time
/// away it waits for, so both sides use the same threshold.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PresenceReply {
    #[serde(flatten)]
    pub presence: Presence,
    pub away_ms: u64,
}

/// Why an update must not install on its own right now.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Hold {
    /// Someone used the computer in the last 10 minutes.
    InUse,
    /// The system can't tell whether anyone is there.
    Unknown,
    /// A game, video, presentation or fullscreen app is in front.
    Fullscreen,
    /// Installing would ask for an administrator's permission.
    NeedsPermission,
}

impl Hold {
    pub fn reason(self) -> &'static str {
        match self {
            Self::InUse => "someone is using the computer",
            Self::Unknown => "this computer can't tell whether anyone is using it",
            Self::Fullscreen => "a game, video or fullscreen app is in front",
            Self::NeedsPermission => "installing needs an administrator's permission",
        }
    }
}

/// An update may install without anyone asking for it: nobody touched the
/// computer for `away_ms` (10 minutes, [`away_ms`]), nothing fullscreen is
/// in front, and no permission prompt would pop up. Agents and unsent
/// messages are the web app's to check (apps/web/src/lib/desktop-updates.ts).
pub fn may_install_unattended(
    presence: Presence,
    away_ms: u64,
    needs_permission: bool,
) -> Result<(), Hold> {
    if needs_permission {
        return Err(Hold::NeedsPermission);
    }
    let Some(idle) = presence.user_idle_ms else {
        return Err(Hold::Unknown);
    };
    if idle < away_ms {
        return Err(Hold::InUse);
    }
    if presence.fullscreen == Some(true) {
        return Err(Hold::Fullscreen);
    }
    Ok(())
}

/// "Update when they finish": the person asked for this update earlier, and
/// the agents are done. It still waits while they use the computer (input
/// in the last 2 minutes) or a game, video or fullscreen app is in front,
/// and never pops up a permission prompt. An unknown idle time doesn't hold
/// it (they asked), an unknown fullscreen state neither.
pub fn may_install_requested(presence: Presence, needs_permission: bool) -> Result<(), Hold> {
    if needs_permission {
        return Err(Hold::NeedsPermission);
    }
    if presence.fullscreen == Some(true) {
        return Err(Hold::Fullscreen);
    }
    if presence.user_idle_ms.is_some_and(|idle| idle < QUIET_MS) {
        return Err(Hold::InUse);
    }
    Ok(())
}

/// Several "something is in front" signals: busy when any says so, unknown
/// when none answered.
#[cfg_attr(target_os = "macos", allow(dead_code))]
pub fn any_busy(signals: &[Option<bool>]) -> Option<bool> {
    let mut answered = false;
    for signal in signals.iter().flatten() {
        if *signal {
            return Some(true);
        }
        answered = true;
    }
    answered.then_some(false)
}

// ---- probe commands (macOS, Linux) --------------------------------------------

/// stdout of a command that finished in time with success; `None` otherwise
/// (missing tool, no session bus, hung).
#[cfg_attr(windows, allow(dead_code))]
fn command_output(program: &str, args: &[&str]) -> Option<String> {
    let mut child = Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let deadline = Instant::now() + COMMAND_TIMEOUT;
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => break,
            Ok(Some(_)) | Err(_) => return None,
            Ok(None) if Instant::now() >= deadline => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(20)),
        }
    }
    let output = child.wait_with_output().ok()?;
    String::from_utf8(output.stdout).ok()
}

/// `"HIDIdleTime" = 123456789` (nanoseconds) in `ioreg -c IOHIDSystem`.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn parse_hid_idle_ms(ioreg: &str) -> Option<u64> {
    ioreg.lines().find_map(|line| {
        let (_, value) = line.split_once("\"HIDIdleTime\" = ")?;
        let nanos: u64 = value.trim().parse().ok()?;
        Some(nanos / 1_000_000)
    })
}

/// `pmset -g assertions`: the system-wide summary line
/// `PreventUserIdleDisplaySleep    1` (an app keeps the display on).
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn parse_display_assertion(pmset: &str) -> Option<bool> {
    pmset.lines().find_map(|line| {
        let mut words = line.split_whitespace();
        if words.next()? != "PreventUserIdleDisplaySleep" {
            return None;
        }
        let count: u32 = words.next()?.parse().ok()?;
        // Per-process lines read "pid 12(App): ... PreventUserIdleDisplaySleep
        // named ..."; only the summary has the count right after the name.
        words.next().is_none().then_some(count > 0)
    })
}

/// A number in `gdbus call` output: `(uint32 12345,)` or `(12345,)`.
#[cfg_attr(any(windows, target_os = "macos"), allow(dead_code))]
pub fn parse_gdbus_number(output: &str) -> Option<u64> {
    output
        .trim()
        .trim_start_matches('(')
        .trim_end_matches(')')
        .trim_end_matches(',')
        .split_whitespace()
        .last()?
        .parse()
        .ok()
}

/// `(true,)` / `(false,)` in `gdbus call` output.
#[cfg_attr(any(windows, target_os = "macos"), allow(dead_code))]
pub fn parse_gdbus_bool(output: &str) -> Option<bool> {
    match output.trim() {
        "(true,)" => Some(true),
        "(false,)" => Some(false),
        _ => None,
    }
}

/// `xprop -root _NET_ACTIVE_WINDOW`:
/// `_NET_ACTIVE_WINDOW(WINDOW): window id # 0x1a00003`. `Some(0)`: no
/// window is active (the desktop).
#[cfg_attr(any(windows, target_os = "macos"), allow(dead_code))]
pub fn parse_xprop_window(output: &str) -> Option<u64> {
    let (_, id) = output.trim().split_once("window id # ")?;
    let id = id.split([',', ' ']).next()?;
    u64::from_str_radix(id.trim_start_matches("0x"), 16).ok()
}

/// `xprop -id <window> _NET_WM_STATE`: whether the states include
/// `_NET_WM_STATE_FULLSCREEN`. A window without any state is not
/// fullscreen.
#[cfg_attr(any(windows, target_os = "macos"), allow(dead_code))]
pub fn parse_xprop_fullscreen(output: &str) -> Option<bool> {
    let text = output.trim();
    if text.starts_with("_NET_WM_STATE:") && text.ends_with("not found.") {
        return Some(false);
    }
    let (_, states) = text.split_once('=')?;
    Some(
        states
            .split(',')
            .any(|state| state.trim() == "_NET_WM_STATE_FULLSCREEN"),
    )
}

/// `loginctl show-session` with `-p IdleHint -p IdleSinceHint`: how long
/// the session has been idle, given `now_us` (realtime microseconds). A
/// session that is not idle has been idle for 0.
#[cfg_attr(any(windows, target_os = "macos"), allow(dead_code))]
pub fn parse_logind_idle_ms(output: &str, now_us: u64) -> Option<u64> {
    let mut hint = None;
    let mut since = None;
    for line in output.lines() {
        match line.split_once('=') {
            Some(("IdleHint", value)) => hint = Some(value.trim() == "yes"),
            Some(("IdleSinceHint", value)) => since = value.trim().parse::<u64>().ok(),
            _ => {}
        }
    }
    if !hint? {
        return Some(0);
    }
    let since = since.filter(|since| *since > 0)?;
    Some(now_us.saturating_sub(since) / 1000)
}

// ---- the real probes -------------------------------------------------------------

/// The operating system's answers.
pub struct SystemProbe;

#[cfg(windows)]
mod windows_probe {
    use windows_sys::Win32::Foundation::{HWND, RECT};
    use windows_sys::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    };
    use windows_sys::Win32::System::Power::{
        CallNtPowerInformation, SystemExecutionState, ES_DISPLAY_REQUIRED,
    };
    use windows_sys::Win32::System::SystemInformation::GetTickCount;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
    use windows_sys::Win32::UI::Shell::{
        SHQueryUserNotificationState, QUNS_APP, QUNS_BUSY, QUNS_PRESENTATION_MODE,
        QUNS_RUNNING_D3D_FULL_SCREEN,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetClassNameW, GetDesktopWindow, GetForegroundWindow, GetShellWindow, GetWindowRect,
    };

    /// Milliseconds since the last input in this session.
    pub fn user_idle_ms() -> Option<u64> {
        let mut info = LASTINPUTINFO {
            cbSize: u32::try_from(std::mem::size_of::<LASTINPUTINFO>()).ok()?,
            dwTime: 0,
        };
        // SAFETY: `info` is a valid LASTINPUTINFO with cbSize set.
        if unsafe { GetLastInputInfo(&mut info) } == 0 {
            return None;
        }
        // SAFETY: no arguments. Both are 32-bit tick counts: wrapping_sub
        // stays right across the 49-day wrap.
        let now = unsafe { GetTickCount() };
        Some(u64::from(now.wrapping_sub(info.dwTime)))
    }

    /// Windows' own "don't disturb" state: busy (a fullscreen app),
    /// Direct3D fullscreen (games), presentation mode, a fullscreen Store app.
    pub fn notification_state_busy() -> Option<bool> {
        let mut state = 0;
        // SAFETY: `state` is a valid out pointer.
        let result = unsafe { SHQueryUserNotificationState(&mut state) };
        if result < 0 {
            return None;
        }
        Some(matches!(
            state,
            QUNS_BUSY | QUNS_RUNNING_D3D_FULL_SCREEN | QUNS_PRESENTATION_MODE | QUNS_APP
        ))
    }

    fn class_name(window: HWND) -> String {
        let mut buffer = [0u16; 64];
        // SAFETY: the buffer length is passed; the call writes at most that.
        let length = unsafe { GetClassNameW(window, buffer.as_mut_ptr(), 64) };
        let length = usize::try_from(length).unwrap_or(0).min(buffer.len());
        String::from_utf16_lossy(&buffer[..length])
    }

    /// The foreground window covers its whole monitor (borderless
    /// fullscreen games and videos, which the notification state misses).
    /// The desktop itself doesn't count.
    pub fn foreground_covers_monitor() -> Option<bool> {
        // SAFETY: no arguments; a null window is handled below.
        let window = unsafe { GetForegroundWindow() };
        if window.is_null() {
            return Some(false);
        }
        // SAFETY: no arguments.
        let (desktop, shell) = unsafe { (GetDesktopWindow(), GetShellWindow()) };
        if window == desktop || window == shell {
            return Some(false);
        }
        if matches!(class_name(window).as_str(), "WorkerW" | "Progman") {
            return Some(false);
        }
        let mut rect = RECT {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        // SAFETY: `rect` is a valid out pointer.
        if unsafe { GetWindowRect(window, &mut rect) } == 0 {
            return None;
        }
        // SAFETY: any window handle is accepted; NEAREST always answers.
        let monitor = unsafe { MonitorFromWindow(window, MONITOR_DEFAULTTONEAREST) };
        let mut info = MONITORINFO {
            cbSize: u32::try_from(std::mem::size_of::<MONITORINFO>()).ok()?,
            rcMonitor: rect,
            rcWork: rect,
            dwFlags: 0,
        };
        // SAFETY: `info` is a valid MONITORINFO with cbSize set.
        if unsafe { GetMonitorInfoW(monitor, &mut info) } == 0 {
            return None;
        }
        let screen = info.rcMonitor;
        Some(
            rect.left <= screen.left
                && rect.top <= screen.top
                && rect.right >= screen.right
                && rect.bottom >= screen.bottom,
        )
    }

    /// An app asked Windows to keep the display on (games, video players).
    pub fn display_required() -> Option<bool> {
        let mut state: u32 = 0;
        // SAFETY: the output buffer is a u32 of the size passed.
        let status = unsafe {
            CallNtPowerInformation(
                SystemExecutionState,
                std::ptr::null(),
                0,
                std::ptr::from_mut(&mut state).cast(),
                4,
            )
        };
        (status == 0).then_some(state & ES_DISPLAY_REQUIRED != 0)
    }
}

#[cfg(windows)]
impl Probe for SystemProbe {
    fn user_idle_ms(&self) -> Option<u64> {
        windows_probe::user_idle_ms()
    }

    fn fullscreen(&self) -> Option<bool> {
        any_busy(&[
            windows_probe::notification_state_busy(),
            windows_probe::foreground_covers_monitor(),
            windows_probe::display_required(),
        ])
    }
}

#[cfg(target_os = "macos")]
impl Probe for SystemProbe {
    fn user_idle_ms(&self) -> Option<u64> {
        command_output("/usr/sbin/ioreg", &["-c", "IOHIDSystem", "-d", "4"])
            .as_deref()
            .and_then(parse_hid_idle_ms)
    }

    fn fullscreen(&self) -> Option<bool> {
        command_output("/usr/bin/pmset", &["-g", "assertions"])
            .as_deref()
            .and_then(parse_display_assertion)
    }
}

#[cfg(all(unix, not(target_os = "macos")))]
fn realtime_us() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |elapsed| {
            u64::try_from(elapsed.as_micros()).unwrap_or(u64::MAX)
        })
}

#[cfg(all(unix, not(target_os = "macos")))]
fn gdbus(dest: &str, path: &str, method: &str, args: &[&str]) -> Option<String> {
    let mut full = vec![
        "call",
        "--session",
        "--dest",
        dest,
        "--object-path",
        path,
        "--method",
        method,
    ];
    full.extend_from_slice(args);
    command_output("gdbus", &full)
}

#[cfg(all(unix, not(target_os = "macos")))]
impl Probe for SystemProbe {
    fn user_idle_ms(&self) -> Option<u64> {
        // X11, any desktop.
        if let Some(ms) = command_output("xprintidle", &[])
            .and_then(|text| text.trim().parse().ok())
        {
            return Some(ms);
        }
        // GNOME (X11 and Wayland).
        if let Some(ms) = gdbus(
            "org.gnome.Mutter.IdleMonitor",
            "/org/gnome/Mutter/IdleMonitor/Core",
            "org.gnome.Mutter.IdleMonitor.GetIdletime",
            &[],
        )
        .as_deref()
        .and_then(parse_gdbus_number)
        {
            return Some(ms);
        }
        // KDE and others: milliseconds.
        if let Some(ms) = gdbus(
            "org.freedesktop.ScreenSaver",
            "/org/freedesktop/ScreenSaver",
            "org.freedesktop.ScreenSaver.GetSessionIdleTime",
            &[],
        )
        .as_deref()
        .and_then(parse_gdbus_number)
        {
            return Some(ms);
        }
        // logind, set by the desktop's idle logic.
        let session = std::env::var("XDG_SESSION_ID").ok()?;
        command_output(
            "loginctl",
            &[
                "show-session",
                &session,
                "-p",
                "IdleHint",
                "-p",
                "IdleSinceHint",
            ],
        )
        .and_then(|text| parse_logind_idle_ms(&text, realtime_us()))
    }

    fn fullscreen(&self) -> Option<bool> {
        // GNOME: 8 = "idle" inhibited (video players, games, presentations).
        let inhibited = gdbus(
            "org.gnome.SessionManager",
            "/org/gnome/SessionManager",
            "org.gnome.SessionManager.IsInhibited",
            &["8"],
        )
        .as_deref()
        .and_then(parse_gdbus_bool);
        any_busy(&[inhibited, x11_active_fullscreen()])
    }
}

/// X11 (any desktop, and XWayland games): the active window is fullscreen.
/// `None` without an X display, `xprop` or a window manager that names the
/// active window.
#[cfg(all(unix, not(target_os = "macos")))]
fn x11_active_fullscreen() -> Option<bool> {
    std::env::var_os("DISPLAY")?;
    let window = command_output("xprop", &["-root", "_NET_ACTIVE_WINDOW"])
        .as_deref()
        .and_then(parse_xprop_window)?;
    if window == 0 {
        return Some(false);
    }
    command_output("xprop", &["-id", &format!("{window:#x}"), "_NET_WM_STATE"])
        .as_deref()
        .and_then(parse_xprop_fullscreen)
}

/// Debug builds only (the e2e): `HANDOFF_FAKE_PRESENCE` names a JSON file
/// (`{"userIdleMs": 700000, "fullscreen": false}`) read on every call.
#[cfg(debug_assertions)]
pub fn fake() -> Option<Presence> {
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Fake {
        user_idle_ms: Option<u64>,
        fullscreen: Option<bool>,
    }
    let path = std::env::var_os("HANDOFF_FAKE_PRESENCE")?;
    let text = std::fs::read(path).ok()?;
    let fake: Fake = serde_json::from_slice(&text).ok()?;
    Some(Presence {
        user_idle_ms: fake.user_idle_ms,
        fullscreen: fake.fullscreen,
    })
}

#[cfg(not(debug_assertions))]
pub fn fake() -> Option<Presence> {
    None
}

/// The person's presence now (blocking: the probes may run a command).
pub fn current() -> Presence {
    fake().unwrap_or_else(|| read(&SystemProbe))
}

#[cfg(test)]
mod tests {
    use super::*;

    struct FakeProbe {
        idle: Option<u64>,
        fullscreen: Option<bool>,
    }

    impl Probe for FakeProbe {
        fn user_idle_ms(&self) -> Option<u64> {
            self.idle
        }
        fn fullscreen(&self) -> Option<bool> {
            self.fullscreen
        }
    }

    const MINUTE: u64 = 60_000;

    fn presence(idle: Option<u64>, fullscreen: Option<bool>) -> Presence {
        read(&FakeProbe { idle, fullscreen })
    }

    #[test]
    fn away_with_nothing_in_front_installs() {
        assert_eq!(
            may_install_unattended(presence(Some(AWAY_MS), Some(false)), AWAY_MS, false),
            Ok(())
        );
        assert_eq!(
            may_install_unattended(presence(Some(3 * 60 * MINUTE), Some(false)), AWAY_MS, false),
            Ok(())
        );
    }

    #[test]
    fn someone_at_the_computer_holds_it() {
        assert_eq!(
            may_install_unattended(presence(Some(0), Some(false)), AWAY_MS, false),
            Err(Hold::InUse)
        );
        assert_eq!(
            may_install_unattended(presence(Some(AWAY_MS - 1), Some(false)), AWAY_MS, false),
            Err(Hold::InUse)
        );
    }

    #[test]
    fn a_game_or_video_in_front_holds_it_even_without_input() {
        // A gamepad or a film: no keyboard or mouse for an hour.
        assert_eq!(
            may_install_unattended(presence(Some(60 * MINUTE), Some(true)), AWAY_MS, false),
            Err(Hold::Fullscreen)
        );
    }

    #[test]
    fn unknown_idle_never_installs() {
        assert_eq!(
            may_install_unattended(presence(None, Some(false)), AWAY_MS, false),
            Err(Hold::Unknown)
        );
        assert_eq!(
            may_install_unattended(presence(None, None), AWAY_MS, false),
            Err(Hold::Unknown)
        );
    }

    #[test]
    fn unknown_fullscreen_goes_by_idle_alone() {
        assert_eq!(
            may_install_unattended(presence(Some(AWAY_MS), None), AWAY_MS, false),
            Ok(())
        );
    }

    #[test]
    fn a_permission_prompt_never_pops_up_unattended() {
        assert_eq!(
            may_install_unattended(presence(Some(60 * MINUTE), Some(false)), AWAY_MS, true),
            Err(Hold::NeedsPermission)
        );
    }

    #[test]
    fn a_requested_update_waits_for_a_quiet_moment() {
        // The person asked earlier; now they're playing or typing.
        assert_eq!(
            may_install_requested(presence(Some(60 * MINUTE), Some(true)), false),
            Err(Hold::Fullscreen)
        );
        assert_eq!(
            may_install_requested(presence(Some(QUIET_MS - 1), Some(false)), false),
            Err(Hold::InUse)
        );
        assert_eq!(
            may_install_requested(presence(Some(QUIET_MS), Some(false)), true),
            Err(Hold::NeedsPermission)
        );
        // Two quiet minutes are enough: no need for the ten of an
        // unattended install.
        assert_eq!(
            may_install_requested(presence(Some(QUIET_MS), Some(false)), false),
            Ok(())
        );
        // Unknown: they asked, so it goes ahead.
        assert_eq!(may_install_requested(presence(None, None), false), Ok(()));
    }

    #[test]
    fn any_busy_signal_wins() {
        assert_eq!(any_busy(&[None, None]), None);
        assert_eq!(any_busy(&[]), None);
        assert_eq!(any_busy(&[Some(false), None]), Some(false));
        assert_eq!(any_busy(&[Some(false), Some(true)]), Some(true));
        assert_eq!(any_busy(&[None, Some(true), Some(false)]), Some(true));
    }

    #[test]
    fn reads_the_mac_idle_time() {
        let ioreg = r#"
    | |   "HIDIdleTime" = 734123456789
    | |   "HIDParameters" = {}
"#;
        assert_eq!(parse_hid_idle_ms(ioreg), Some(734_123));
        assert_eq!(parse_hid_idle_ms("nothing here"), None);
    }

    #[test]
    fn reads_the_mac_display_assertion() {
        let watching = "Assertion status system-wide:\n   BackgroundTask                 0\n   PreventUserIdleDisplaySleep    1\n   PreventSystemSleep             0\nListed by owning process:\n   pid 412(IINA): [0x0001] 00:10:00 PreventUserIdleDisplaySleep named: \"Video playing\"\n";
        assert_eq!(parse_display_assertion(watching), Some(true));
        let quiet = "Assertion status system-wide:\n   PreventUserIdleDisplaySleep    0\n";
        assert_eq!(parse_display_assertion(quiet), Some(false));
        assert_eq!(parse_display_assertion(""), None);
    }

    #[test]
    fn reads_gdbus_replies() {
        assert_eq!(parse_gdbus_number("(uint64 15234,)\n"), Some(15_234));
        assert_eq!(parse_gdbus_number("(uint32 42,)"), Some(42));
        assert_eq!(parse_gdbus_number("(15234,)"), Some(15_234));
        assert_eq!(parse_gdbus_number("garbage"), None);
        assert_eq!(parse_gdbus_bool("(true,)\n"), Some(true));
        assert_eq!(parse_gdbus_bool("(false,)"), Some(false));
        assert_eq!(parse_gdbus_bool("Error: no such name"), None);
    }

    #[test]
    fn reads_the_x11_active_window_and_its_fullscreen_state() {
        assert_eq!(
            parse_xprop_window("_NET_ACTIVE_WINDOW(WINDOW): window id # 0x1a00003\n"),
            Some(0x1a0_0003)
        );
        // Some window managers list a second id.
        assert_eq!(
            parse_xprop_window("_NET_ACTIVE_WINDOW(WINDOW): window id # 0x400007, 0x0"),
            Some(0x40_0007)
        );
        assert_eq!(
            parse_xprop_window("_NET_ACTIVE_WINDOW(WINDOW): window id # 0x0"),
            Some(0)
        );
        assert_eq!(parse_xprop_window("_NET_ACTIVE_WINDOW:  not found."), None);
        assert_eq!(
            parse_xprop_fullscreen(
                "_NET_WM_STATE(ATOM) = _NET_WM_STATE_FULLSCREEN, _NET_WM_STATE_FOCUSED\n"
            ),
            Some(true)
        );
        assert_eq!(
            parse_xprop_fullscreen("_NET_WM_STATE(ATOM) = _NET_WM_STATE_MAXIMIZED_VERT"),
            Some(false)
        );
        assert_eq!(
            parse_xprop_fullscreen("_NET_WM_STATE(ATOM) = "),
            Some(false)
        );
        assert_eq!(
            parse_xprop_fullscreen("_NET_WM_STATE:  not found.\n"),
            Some(false)
        );
        assert_eq!(parse_xprop_fullscreen("X Error: BadWindow"), None);
    }

    #[test]
    fn reads_logind_idle() {
        let now = 1_000_000_000_000;
        let idle = "IdleHint=yes\nIdleSinceHint=999400000000\n";
        assert_eq!(parse_logind_idle_ms(idle, now), Some(600_000));
        assert_eq!(parse_logind_idle_ms("IdleHint=no\nIdleSinceHint=0\n", now), Some(0));
        assert_eq!(parse_logind_idle_ms("IdleHint=yes\nIdleSinceHint=0\n", now), None);
        assert_eq!(parse_logind_idle_ms("", now), None);
    }

    #[test]
    fn a_missing_probe_command_gives_no_answer() {
        assert_eq!(command_output("handoff-no-such-tool", &[]), None);
    }
}
