//! Quick prompt: a small floating window with only the command palette
//! (the web app's `/quick` route), like Spotlight. Opened by the global
//! shortcut (Alt+Space, Option+Space on macOS), a double click on the tray
//! icon or the tray menu. It stays alive hidden, so it reopens instantly; Esc,
//! a click outside the palette or another window taking focus hides it.
//!
//! What the user picks runs in the main window: the quick window calls
//! `quick_prompt_dispatch`, which shows the main window and hands it the
//! action (`window.__handoffQuickAction`, apps/web/src/lib/quick-prompt.ts).

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, Manager, PhysicalPosition, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
    WindowEvent,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

pub const QUICK_WINDOW: &str = "quick";
const QUICK_PATH: &str = "/quick";
/// Room for the palette (the page centres it at the top, the rest is
/// transparent and a click there closes the prompt).
const QUICK_SIZE: (f64, f64) = (760.0, 540.0);
/// The palette's top edge, as a share of the screen height from its top.
const QUICK_TOP: f64 = 0.18;
/// A blur right after showing is the shortcut's own key-up or the tray
/// stealing focus back; it doesn't close the prompt.
const BLUR_GRACE: Duration = Duration::from_millis(300);

/// Tried in order: the first one that is free becomes the shortcut.
const SHORTCUTS: &[&str] = &["Alt+Space", "Ctrl+Alt+Space", "Ctrl+Shift+Space"];

#[derive(Default)]
pub struct Quick {
    /// The registered global shortcut, as shown in the tray menu.
    shortcut: Mutex<Option<String>>,
    shown_at: Mutex<Option<Instant>>,
    /// The quick window is being created (only one at a time).
    creating: AtomicBool,
}

/// What the quick prompt asks the main window to do.
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum QuickAction {
    /// Go to an in-app path (`/chat/<id>`, `/threads/HND-12`).
    Navigate { path: String },
    /// Run the palette command with this id (`theme-dark`, `new-thread`).
    Command { id: String },
    /// Start a new chat with the orchestrator.
    NewChat,
}

impl QuickAction {
    /// Only in-app paths: never another origin (`//host`) or a scheme.
    fn is_safe(&self) -> bool {
        match self {
            Self::Navigate { path } => {
                path.starts_with('/') && !path.starts_with("//") && !path.contains('\\')
            }
            Self::Command { id } => !id.is_empty() && id.len() < 200,
            Self::NewChat => true,
        }
    }
}

/// The registered global shortcut ("Alt+Space"), if one could be.
pub fn shortcut(app: &AppHandle) -> Option<String> {
    app.state::<Quick>().shortcut.lock().unwrap().clone()
}

/// Registers the first free shortcut of `SHORTCUTS`. Another app may own one
/// (on Windows Alt+Space is also the window menu, which RegisterHotKey takes
/// over for as long as Handoff runs); then the next is tried, and with none
/// the prompt is still in the tray menu.
pub fn register_shortcut(app: &AppHandle) {
    for candidate in SHORTCUTS {
        let Ok(shortcut) = candidate.parse::<Shortcut>() else {
            continue;
        };
        let result = app
            .global_shortcut()
            .on_shortcut(shortcut, |app, _shortcut, event| {
                if event.state == ShortcutState::Pressed {
                    toggle(app);
                }
            });
        match result {
            Ok(()) => {
                *app.state::<Quick>().shortcut.lock().unwrap() = Some((*candidate).to_owned());
                return;
            }
            Err(error) => eprintln!("quick prompt shortcut {candidate} unavailable: {error}"),
        }
    }
}

fn quick_window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window(QUICK_WINDOW)
}

/// Builds the hidden quick window on the web app (`base` is its origin).
/// Called once the host is ready, so the first open is instant.
pub fn preload(app: &AppHandle, base: &Url) {
    if quick_window(app).is_some() {
        return;
    }
    let quick = app.state::<Quick>();
    if quick.creating.swap(true, Ordering::SeqCst) {
        return;
    }
    let result = build(app, base);
    quick.creating.store(false, Ordering::SeqCst);
    if let Err(error) = result {
        eprintln!("quick prompt unavailable: {error}");
    }
}

fn build(app: &AppHandle, base: &Url) -> Result<WebviewWindow, String> {
    let url = base.join(QUICK_PATH).map_err(|error| error.to_string())?;
    let window = WebviewWindowBuilder::new(app, QUICK_WINDOW, WebviewUrl::External(url))
        .title("Handoff quick prompt")
        .inner_size(QUICK_SIZE.0, QUICK_SIZE.1)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible(false)
        .focused(false)
        .browser_accelerator_keys(false)
        .zoom_hotkeys_enabled(false)
        .on_navigation(|url| {
            if crate::is_app_url(url) {
                return true;
            }
            crate::open_in_browser(url);
            false
        })
        .build()
        .map_err(|error| error.to_string())?;
    let handle = app.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::Focused(false) = event {
            let shown_at = *handle.state::<Quick>().shown_at.lock().unwrap();
            if shown_at.is_some_and(|at| at.elapsed() < BLUR_GRACE) {
                return;
            }
            hide(&handle);
        }
    });
    Ok(window)
}

/// Top-centre of the screen under the mouse (where the user is looking).
fn place(app: &AppHandle, window: &WebviewWindow) {
    let monitor = app
        .cursor_position()
        .ok()
        .and_then(|cursor| app.monitor_from_point(cursor.x, cursor.y).ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten());
    let Some(monitor) = monitor else {
        let _ = window.center();
        return;
    };
    // From the window's set size: a window never shown yet may report none.
    let width = (QUICK_SIZE.0 * monitor.scale_factor()) as i32;
    let area = monitor.work_area();
    let x = area.position.x + (area.size.width as i32 - width) / 2;
    let y = area.position.y + (f64::from(area.size.height) * QUICK_TOP) as i32;
    let _ = window.set_position(PhysicalPosition::new(x, y));
}

pub fn show(app: &AppHandle) {
    // The first-run onboarding comes first: the prompt needs the app set up.
    if crate::startup::onboarding_pending(app) {
        crate::focus_main(app);
        return;
    }
    let window = match quick_window(app) {
        Some(window) => window,
        None => {
            // Not built yet: the web app isn't up (still starting, or failed).
            let Some(base) = crate::app_url(app) else {
                crate::focus_main(app);
                return;
            };
            match build(app, &base) {
                Ok(window) => window,
                Err(error) => {
                    eprintln!("quick prompt unavailable: {error}");
                    crate::focus_main(app);
                    return;
                }
            }
        }
    };
    *app.state::<Quick>().shown_at.lock().unwrap() = Some(Instant::now());
    place(app, &window);
    let _ = window.show();
    let _ = window.set_focus();
    // Empty, with the caret in the input, every time it opens.
    let _ = window.eval("window.__handoffQuickShow && window.__handoffQuickShow()");
}

pub fn hide(app: &AppHandle) {
    if let Some(window) = quick_window(app) {
        let _ = window.hide();
    }
}

pub fn toggle(app: &AppHandle) {
    let visible = quick_window(app).is_some_and(|window| window.is_visible().unwrap_or(false));
    if visible {
        hide(app);
    } else {
        show(app);
    }
}

/// Shows the main window and hands it `action`. A page of the web app runs it
/// (`window.__handoffQuickAction`); any other page (sign-in, the loading
/// page) just comes to the front, or goes to the path when it is the app's.
pub fn run_in_main(app: &AppHandle, action: &QuickAction) {
    crate::focus_main(app);
    let Some(window) = crate::main_window(app) else {
        return;
    };
    let Ok(json) = serde_json::to_string(action) else {
        return;
    };
    let origin = crate::app_url(app)
        .map(|url| url.origin().ascii_serialization())
        .unwrap_or_default();
    let origin = serde_json::to_string(&origin).unwrap_or_else(|_| "\"\"".to_owned());
    let _ = window.eval(format!(
        "(function(a,o){{if(window.__handoffQuickAction){{window.__handoffQuickAction(a);}}else if(a.kind==='navigate'&&o&&location.origin===o){{location.assign(a.path);}}}})({json},{origin})"
    ));
}

/// The quick prompt's Esc / click outside.
#[tauri::command]
pub fn quick_prompt_hide(app: AppHandle) {
    hide(&app);
}

/// The quick prompt picked something: hide it and run it in the main window.
#[tauri::command]
pub fn quick_prompt_dispatch(app: AppHandle, action: QuickAction) -> Result<(), String> {
    if !action.is_safe() {
        return Err("Not an in-app action.".to_owned());
    }
    hide(&app);
    run_in_main(&app, &action);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::QuickAction;

    #[test]
    fn only_in_app_paths_navigate() {
        let ok = QuickAction::Navigate {
            path: "/chat/abc".into(),
        };
        assert!(ok.is_safe());
        for bad in [
            "https://evil.test",
            "//evil.test/x",
            "javascript:alert(1)",
            "/\\evil",
        ] {
            assert!(
                !QuickAction::Navigate { path: bad.into() }.is_safe(),
                "{bad}"
            );
        }
    }

    #[test]
    fn actions_read_the_web_shape() {
        let action: QuickAction =
            serde_json::from_str(r#"{"kind":"navigate","path":"/threads/HND-1"}"#).unwrap();
        assert!(matches!(action, QuickAction::Navigate { .. }));
        let action: QuickAction = serde_json::from_str(r#"{"kind":"new-chat"}"#).unwrap();
        assert!(matches!(action, QuickAction::NewChat));
        let action: QuickAction =
            serde_json::from_str(r#"{"kind":"command","id":"theme-dark"}"#).unwrap();
        assert!(matches!(action, QuickAction::Command { .. }));
    }
}
