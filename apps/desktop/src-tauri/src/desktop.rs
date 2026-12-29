//! The "Agent is using <app>" bar (docs/desktop.md). While an agent works
//! in an app on this computer, the host prints
//! `HANDOFF_DESKTOP {"using","paused","stopped","overlay"}`
//! (host/src/main.ts). The shell then shows a small always-on-top bar that
//! never takes focus, loading the runtime's overlay page (`overlay`, on
//! loopback). The bar holds a Stop button, and a global shortcut
//! (Ctrl+Alt+Esc) is registered for as long as it shows. Either one stops
//! every agent at once: the shortcut writes `desktop-stop` to the host's
//! stdin, and the page's button posts to the runtime itself. The bar hides
//! a few seconds after the last action, and stays up after a Stop so the
//! person sees that it worked.

use std::sync::Mutex;

use serde::Deserialize;
use tauri::{AppHandle, Manager, PhysicalPosition, Url, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

/// The stdout prefix of a desktop-use line from the host.
pub const DESKTOP_PREFIX: &str = "HANDOFF_DESKTOP ";
/// What the shortcut writes to the host's stdin.
const STOP_COMMAND: &[u8] = b"desktop-stop\n";
/// Same as the page's label (runtime overlay-page.ts STOP_SHORTCUT_LABEL).
const STOP_SHORTCUT: &str = "ctrl+alt+Escape";
const WINDOW: &str = "desktop-overlay";
const SIZE: (f64, f64) = (460.0, 56.0);
/// Gap from the top of the work area, in logical pixels.
const TOP_GAP: f64 = 12.0;

/// One state line from the host.
#[derive(Debug, Deserialize, PartialEq, Eq)]
pub struct Payload {
    pub using: Option<String>,
    #[serde(default)]
    pub paused: bool,
    #[serde(default)]
    pub stopped: bool,
    pub overlay: Option<String>,
}

#[derive(Default)]
pub struct Desktop {
    shortcut: Mutex<bool>,
}

/// The host's line, if it is a desktop-use state.
pub fn parse(line: &str) -> Option<Payload> {
    serde_json::from_str(line.strip_prefix(DESKTOP_PREFIX)?.trim()).ok()
}

/// Whether the bar should show for this state: while an agent is using an
/// app, waiting for the person, or just stopped.
fn shows(payload: &Payload) -> bool {
    payload.using.is_some() || payload.paused || payload.stopped
}

/// Only the runtime's own overlay page on loopback, never another site.
fn overlay_url(payload: &Payload) -> Option<Url> {
    let url = Url::parse(payload.overlay.as_deref()?).ok()?;
    let loopback = matches!(url.host_str(), Some("127.0.0.1" | "localhost"));
    (url.scheme() == "http" && loopback && url.path() == "/desktop/overlay").then_some(url)
}

pub fn apply(app: &AppHandle, payload: Payload) {
    if !shows(&payload) {
        hide(app);
        return;
    }
    let Some(url) = overlay_url(&payload) else {
        return;
    };
    register_stop(app);
    if app.get_webview_window(WINDOW).is_some() {
        return;
    }
    if let Err(error) = build(app, url) {
        eprintln!("desktop overlay: {error}");
    }
}

fn hide(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(WINDOW) {
        let _ = window.close();
    }
    let desktop = app.state::<Desktop>();
    let mut registered = desktop.shortcut.lock().unwrap();
    if *registered {
        if let Ok(shortcut) = STOP_SHORTCUT.parse::<Shortcut>() {
            let _ = app.global_shortcut().unregister(shortcut);
        }
        *registered = false;
    }
}

/// Ctrl+Alt+Esc stops every agent's use of apps (only while the bar shows,
/// so the shortcut is free for other apps the rest of the time).
fn register_stop(app: &AppHandle) {
    let desktop = app.state::<Desktop>();
    let mut registered = desktop.shortcut.lock().unwrap();
    if *registered {
        return;
    }
    let Ok(shortcut) = STOP_SHORTCUT.parse::<Shortcut>() else {
        return;
    };
    let result = app
        .global_shortcut()
        .on_shortcut(shortcut, |app, _shortcut, event| {
            if event.state == ShortcutState::Pressed {
                crate::write_to_host(app, STOP_COMMAND);
            }
        });
    match result {
        Ok(()) => *registered = true,
        Err(error) => eprintln!("desktop Stop shortcut unavailable: {error}"),
    }
}

fn build(app: &AppHandle, url: Url) -> Result<(), String> {
    let origin = url.origin();
    let window = WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::External(url))
        .title("Agent at work")
        .inner_size(SIZE.0, SIZE.1)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .always_on_top(true)
        .visible_on_all_workspaces(true)
        .skip_taskbar(true)
        .focused(false)
        .focusable(false)
        .browser_accelerator_keys(false)
        .zoom_hotkeys_enabled(false)
        .on_navigation(move |next| next.origin() == origin)
        .build()
        .map_err(|error| error.to_string())?;
    // Top-centre of the main screen: seen, out of the way of most work.
    if let Ok(Some(monitor)) = app.primary_monitor() {
        let scale = monitor.scale_factor();
        let area = monitor.work_area();
        let width = (SIZE.0 * scale) as i32;
        let x = area.position.x + (area.size.width as i32 - width) / 2;
        let y = area.position.y + (TOP_GAP * scale) as i32;
        let _ = window.set_position(PhysicalPosition::new(x, y));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{overlay_url, parse, shows};

    #[test]
    fn reads_the_host_line() {
        let payload = parse(
            r#"HANDOFF_DESKTOP {"using":"Excel","paused":false,"stopped":false,"overlay":"http://127.0.0.1:14001/desktop/overlay?n=abc"}"#,
        )
        .unwrap();
        assert_eq!(payload.using.as_deref(), Some("Excel"));
        assert!(shows(&payload));
        assert!(overlay_url(&payload).is_some());
        assert!(parse("HANDOFF_STATUS hi").is_none());
    }

    #[test]
    fn hides_when_idle_and_loads_only_the_runtime_page() {
        let idle = parse(r#"HANDOFF_DESKTOP {"paused":false,"stopped":false}"#).unwrap();
        assert!(!shows(&idle));
        let elsewhere = parse(
            r#"HANDOFF_DESKTOP {"using":"x","overlay":"https://example.com/desktop/overlay"}"#,
        )
        .unwrap();
        assert!(overlay_url(&elsewhere).is_none());
    }
}
