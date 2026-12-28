//! The tray icon and running in the background. Closing the main window
//! hides it: the host and the agents keep working, and the tray brings the
//! window back. Only "Quit Handoff" (or Cmd+Q on macOS) really quits.
//!
//! Left click opens the main window, a double click (Windows) opens the quick
//! prompt, a right click shows the menu.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, Wry};
use tauri_plugin_autostart::ManagerExt as _;
use tauri_plugin_notification::NotificationExt;

use crate::quick::{self, QuickAction};

/// A single click waits this long for a second one, so a double click opens
/// only the quick prompt and not the main window first.
const DOUBLE_CLICK_WAIT: Duration = Duration::from_millis(350);
/// Written once the "still running in the tray" note was shown.
const HINT_MARKER: &str = "tray-hint-shown";
/// The argument autostart launches Handoff with: start in the tray.
pub const BACKGROUND_ARG: &str = "--background";

#[derive(Default)]
pub struct Tray {
    status: Mutex<Option<MenuItem<Wry>>>,
    /// Bumped by every click; a pending single click acts only if no later
    /// click (or double click) came.
    clicks: AtomicU64,
    /// The last double click. Windows reports a double click as down, up,
    /// double click, up: the last up is not a new click.
    double_at: Mutex<Option<Instant>>,
}

/// A click that only ends a double click (its button-up, on Windows): it must
/// not open the main window over the quick prompt the double click opened.
fn ends_double_click(double_at: Option<Instant>, now: Instant) -> bool {
    double_at.is_some_and(|at| now.saturating_duration_since(at) < DOUBLE_CLICK_WAIT)
}

/// Launched at login: start hidden in the tray.
pub fn started_in_background() -> bool {
    std::env::args().any(|arg| arg == BACKGROUND_ARG)
        || RELAUNCHED_IN_BACKGROUND.get().copied().unwrap_or(false)
}

/// An update restarted the app while its window was in the tray
/// (updater.rs): it starts in the tray again.
static RELAUNCHED_IN_BACKGROUND: std::sync::OnceLock<bool> = std::sync::OnceLock::new();

pub fn set_relaunched_in_background(value: bool) {
    let _ = RELAUNCHED_IN_BACKGROUND.set(value);
}

/// The status line of the menu ("Handoff is running", "Starting…").
pub fn set_status(app: &AppHandle, text: &str) {
    if let Some(item) = app.state::<Tray>().status.lock().unwrap().as_ref() {
        let _ = item.set_text(text);
    }
}

fn on_click(app: &AppHandle) {
    let tray = app.state::<Tray>();
    if ends_double_click(*tray.double_at.lock().unwrap(), Instant::now()) {
        return;
    }
    let click = tray.clicks.fetch_add(1, Ordering::SeqCst) + 1;
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(DOUBLE_CLICK_WAIT).await;
        if app.state::<Tray>().clicks.load(Ordering::SeqCst) == click {
            crate::focus_main(&app);
        }
    });
}

fn on_double_click(app: &AppHandle) {
    let tray = app.state::<Tray>();
    *tray.double_at.lock().unwrap() = Some(Instant::now());
    tray.clicks.fetch_add(1, Ordering::SeqCst);
    quick::show(app);
}

fn toggle_autostart(app: &AppHandle, item: &CheckMenuItem<Wry>) {
    let launcher = app.autolaunch();
    let enabled = launcher.is_enabled().unwrap_or(false);
    let result = if enabled {
        launcher.disable()
    } else {
        launcher.enable()
    };
    if let Err(error) = result {
        eprintln!("launch at login: {error}");
    }
    // What the system says now, whatever happened.
    let _ = item.set_checked(launcher.is_enabled().unwrap_or(false));
}

pub fn build(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open Handoff", true, None::<&str>)?;
    let chat = MenuItem::with_id(app, "new-chat", "New chat", true, None::<&str>)?;
    // Shows the global shortcut next to the item.
    let shortcut = quick::shortcut(app);
    let prompt = MenuItem::with_id(app, "quick", "Quick prompt", true, shortcut.as_deref())
        .or_else(|_| MenuItem::with_id(app, "quick", "Quick prompt", true, None::<&str>))?;
    let status = MenuItem::with_id(app, "status", "Starting…", false, None::<&str>)?;
    let updates = MenuItem::with_id(app, "updates", "Check for updates", true, None::<&str>)?;
    let logs = MenuItem::with_id(app, "logs", "Show logs", true, None::<&str>)?;
    let autostart = CheckMenuItem::with_id(
        app,
        "autostart",
        "Launch at login",
        true,
        app.autolaunch().is_enabled().unwrap_or(false),
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(app, "quit", "Quit Handoff", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &open,
            &chat,
            &prompt,
            &PredefinedMenuItem::separator(app)?,
            &status,
            &updates,
            &logs,
            &autostart,
            &PredefinedMenuItem::separator(app)?,
            &quit,
        ],
    )?;
    *app.state::<Tray>().status.lock().unwrap() = Some(status);

    let mut tray = TrayIconBuilder::with_id("handoff")
        .tooltip("Handoff")
        .menu(&menu)
        // Left click opens the window; the menu is on the right button.
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, event| match event.id().as_ref() {
            "open" => crate::focus_main(app),
            "new-chat" => quick::run_in_main(app, &QuickAction::NewChat),
            "quick" => quick::show(app),
            "updates" => {
                tauri::async_runtime::spawn(crate::updater::check(
                    app.clone(),
                    crate::updater::Trigger::Tray,
                ));
            }
            "logs" => {
                let _ = crate::open_logs(app.clone());
            }
            "autostart" => toggle_autostart(app, &autostart),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| match event {
            TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } => on_click(tray.app_handle()),
            TrayIconEvent::DoubleClick {
                button: MouseButton::Left,
                ..
            } => on_double_click(tray.app_handle()),
            _ => {}
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

/// The main window's close button: hide to the tray. The first time, a note
/// says Handoff is still running there.
pub fn hide_main(app: &AppHandle) {
    if let Some(window) = crate::main_window(app) {
        let _ = window.hide();
    }
    let Ok(dir) = app.path().app_config_dir() else {
        return;
    };
    let marker = dir.join(HINT_MARKER);
    if marker.exists() {
        return;
    }
    let _ = std::fs::create_dir_all(&dir);
    let _ = std::fs::write(&marker, b"1");
    let where_ = if cfg!(target_os = "macos") {
        "in the menu bar"
    } else {
        "in the tray"
    };
    let result = app
        .notification()
        .builder()
        .title(format!("Handoff is still running {where_}"))
        .body("Your agents keep working. Quit Handoff from its icon there.")
        .show();
    if let Err(error) = result {
        eprintln!("tray note: {error}");
    }
}

#[cfg(test)]
mod tests {
    use super::{ends_double_click, DOUBLE_CLICK_WAIT};
    use std::time::{Duration, Instant};

    #[test]
    fn the_up_after_a_double_click_is_not_a_click() {
        let now = Instant::now();
        assert!(!ends_double_click(None, now));
        // Windows: down, up, double click, up (a few ms later).
        assert!(ends_double_click(
            Some(now),
            now + Duration::from_millis(20)
        ));
        // A later single click opens the main window again.
        assert!(!ends_double_click(Some(now), now + DOUBLE_CLICK_WAIT));
    }
}
