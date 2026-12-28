//! Desktop notifications agents and the inbox ask for (Windows toast, macOS
//! Notification Center, Linux libnotify). The backend decides and throttles
//! (packages/backend/convex/desktopNotify*.ts); the host claims queued ones
//! and prints `HANDOFF_NOTIFY {"title","body","path"}` (host/src/notifications.ts).
//!
//! Shown only while the main window is not focused: someone looking at
//! Handoff already sees it. A click on the notification focuses the app and
//! opens its thread or chat (`path`, an in-app path) in the main window.

use std::collections::HashMap;
use std::sync::atomic::{AtomicI32, Ordering};
use std::sync::Mutex;

use serde::Deserialize;
use tauri::{AppHandle, Manager};
use tauri_plugin_notification::NotificationExt;

use crate::quick::{self, QuickAction};

/// The stdout prefix of a notification line from the host.
pub const NOTIFY_PREFIX: &str = "HANDOFF_NOTIFY ";
/// Paths of shown notifications kept for their clicks (oldest dropped).
const KEPT: usize = 50;

/// One notification as the host prints it.
#[derive(Debug, Deserialize, PartialEq, Eq)]
pub struct Payload {
    pub title: String,
    pub body: String,
    pub path: String,
}

#[derive(Default)]
pub struct Notifications {
    next_id: AtomicI32,
    /// Notification id -> the in-app path its click opens.
    paths: Mutex<HashMap<i32, String>>,
}

/// The host's line, if it is a notification with an in-app path.
pub fn parse(line: &str) -> Option<Payload> {
    let json = line.strip_prefix(NOTIFY_PREFIX)?;
    let payload: Payload = serde_json::from_str(json.trim()).ok()?;
    is_in_app_path(&payload.path).then_some(payload)
}

/// Only in-app paths: never another origin (`//host`) or a scheme.
pub fn is_in_app_path(path: &str) -> bool {
    path.starts_with('/') && !path.starts_with("//") && !path.contains('\\')
}

/// Whether a notification shows now: not while Handoff's main window is
/// visible and focused.
pub fn should_show(visible: bool, focused: bool) -> bool {
    !(visible && focused)
}

fn main_window_in_front(app: &AppHandle) -> bool {
    crate::main_window(app).is_some_and(|window| {
        !should_show(
            window.is_visible().unwrap_or(false),
            window.is_focused().unwrap_or(false),
        )
    })
}

/// Listens for clicks: a click on one of ours opens its path in the main
/// window (which comes to the front). Called once at startup.
pub fn listen(app: &AppHandle) {
    let handle = app.clone();
    let registered = app.notification().on_action(move |performed| {
        if performed.action_id() != "tap" {
            return;
        }
        let Some(notification) = performed.notification() else {
            crate::focus_main(&handle);
            return;
        };
        let kept = handle
            .state::<Notifications>()
            .paths
            .lock()
            .unwrap()
            .remove(&notification.id());
        let path = kept.or_else(|| {
            notification
                .extra()
                .get("path")
                .and_then(serde_json::Value::as_str)
                .map(str::to_owned)
        });
        match path {
            Some(path) if is_in_app_path(&path) => {
                quick::run_in_main(&handle, &QuickAction::Navigate { path });
            }
            _ => crate::focus_main(&handle),
        }
    });
    if let Err(error) = registered {
        eprintln!("notification clicks unavailable: {error}");
    }
}

/// Shows the host's notification unless Handoff is in front.
pub fn show(app: &AppHandle, payload: Payload) {
    if main_window_in_front(app) {
        return;
    }
    let state = app.state::<Notifications>();
    let id = state.next_id.fetch_add(1, Ordering::SeqCst) + 1;
    {
        let mut paths = state.paths.lock().unwrap();
        if paths.len() >= KEPT {
            if let Some(oldest) = paths.keys().min().copied() {
                paths.remove(&oldest);
            }
        }
        paths.insert(id, payload.path.clone());
    }
    let result = app
        .notification()
        .builder()
        .id(id)
        .title(payload.title)
        .body(payload.body)
        .extra("path", payload.path)
        .show();
    if let Err(error) = result {
        eprintln!("notification: {error}");
    }
}

#[cfg(test)]
mod tests {
    use super::{parse, should_show, Payload};

    #[test]
    fn reads_the_host_line() {
        let line = r#"HANDOFF_NOTIFY {"title":"HND-3 needs your approval","body":"Open the PR?","path":"/threads/hnd-3"}"#;
        assert_eq!(
            parse(line),
            Some(Payload {
                title: "HND-3 needs your approval".into(),
                body: "Open the PR?".into(),
                path: "/threads/hnd-3".into(),
            })
        );
        assert_eq!(parse("HANDOFF_STATUS hi"), None);
        assert_eq!(parse("HANDOFF_NOTIFY not json"), None);
    }

    #[test]
    fn only_in_app_paths() {
        for bad in [
            "https://evil.test",
            "//evil.test",
            "javascript:alert(1)",
            "/a\\b",
        ] {
            let line = format!(
                r#"HANDOFF_NOTIFY {{"title":"t","body":"b","path":"{}"}}"#,
                bad.replace('\\', "\\\\")
            );
            assert_eq!(parse(&line), None, "{bad}");
        }
    }

    #[test]
    fn quiet_while_handoff_is_in_front() {
        assert!(!should_show(true, true));
        assert!(should_show(true, false));
        assert!(should_show(false, false));
        // Hidden to the tray but still marked focused on some platforms.
        assert!(should_show(false, true));
    }
}
