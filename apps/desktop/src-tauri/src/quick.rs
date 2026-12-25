//! Quick prompt: a small floating window with only the command palette
//! (the web app's `/quick` route), like Spotlight. Opened by the global
//! shortcut (Alt+Space, Option+Space on macOS), a double click on the tray
//! icon or the tray menu. It stays alive hidden, so it reopens instantly; Esc,
//! a click outside the palette or another window taking focus hides it.
//!
//! What the user picks runs in the main window: the quick window calls
//! `quick_prompt_dispatch`, which shows the main window and hands it the
//! action (`window.__handoffQuickAction`, apps/web/src/lib/quick-prompt.ts).
//!
//! It never shows before its page says it is ready (`quick_prompt_ready`,
//! after the palette painted), and never when that page is not signed in:
//! then the main window comes up instead. It is built (and reloaded) only once
//! the main window finished loading a page of the web app, so it loads after
//! the main window's desktop sign-in set the session cookie, which it shares
//! (every webview of the app uses the same profile: WebView2's user data
//! folder on Windows, the default WebKit context on Linux, WKWebView's
//! default data store on macOS).

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::webview::PageLoadEvent;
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
/// (Windows' notification area) taking focus back after a double click; it
/// doesn't close the prompt, which takes the focus back instead.
const BLUR_GRACE: Duration = Duration::from_millis(600);
/// How long an open request waits for the page to be ready (first open while
/// it still loads); after that the main window comes up instead.
const READY_WAIT: Duration = Duration::from_secs(8);
/// The page's reset (apps/web/src/components/quick-prompt/quick-prompt.tsx).
const QUICK_RESET: &str = "window.__handoffQuickShow && window.__handoffQuickShow()";

/// Tried in order: the first one that is free becomes the shortcut.
const SHORTCUTS: &[&str] = &["Alt+Space", "Ctrl+Alt+Space", "Ctrl+Shift+Space"];

#[derive(Default)]
pub struct Quick {
    /// The registered global shortcut, as shown in the tray menu.
    shortcut: Mutex<Option<String>>,
    shown_at: Mutex<Option<Instant>>,
    /// The quick window is being created (only one at a time).
    creating: AtomicBool,
    /// The page on /quick painted and said so (`quick_prompt_ready`); reset
    /// whenever the window starts loading a page.
    ready: AtomicBool,
    /// What that page said: signed in, so the palette shows.
    signed_in: AtomicBool,
    /// An open request waiting for the page to be ready, and when it came.
    pending: Mutex<Option<Instant>>,
}

/// What an open request does, from what the quick window's page said.
#[derive(Debug, PartialEq, Eq)]
enum Open {
    /// Show the palette.
    Show,
    /// Not signed in: the main window (its sign-in) comes up instead.
    Main,
    /// Still loading: show it once the page says it is ready.
    Wait,
}

fn open_decision(ready: bool, signed_in: bool) -> Open {
    match (ready, signed_in) {
        (false, _) => Open::Wait,
        (true, true) => Open::Show,
        (true, false) => Open::Main,
    }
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

/// The main window finished loading a page of the web app (`base` is its
/// origin): its desktop sign-in is done, and every sign-in or sign-out is a
/// full page load. Builds the hidden quick window the first time, so the
/// first open is instant, and reloads it later so it has the same session.
pub fn on_main_loaded(app: &AppHandle, base: &Url) {
    match quick_window(app) {
        Some(window) => {
            if !window.is_visible().unwrap_or(false) {
                reload(app, &window, base);
            }
        }
        None => {
            if let Err(error) = ensure_built(app, base) {
                eprintln!("quick prompt unavailable: {error}");
            }
        }
    }
}

fn ensure_built(app: &AppHandle, base: &Url) -> Result<(), String> {
    if quick_window(app).is_some() {
        return Ok(());
    }
    let quick = app.state::<Quick>();
    if quick.creating.swap(true, Ordering::SeqCst) {
        return Ok(());
    }
    let result = build(app, base).map(|_| ());
    quick.creating.store(false, Ordering::SeqCst);
    result
}

fn reload(app: &AppHandle, window: &WebviewWindow, base: &Url) {
    app.state::<Quick>().ready.store(false, Ordering::SeqCst);
    if let Ok(url) = base.join(QUICK_PATH) {
        let _ = window.navigate(url);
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
        // A page starting to load is not ready, whatever the last one said:
        // only /quick says it is (`quick_prompt_ready`).
        .on_page_load(|window, payload| {
            if payload.event() == PageLoadEvent::Started {
                let quick = window.app_handle().state::<Quick>();
                quick.ready.store(false, Ordering::SeqCst);
                quick.signed_in.store(false, Ordering::SeqCst);
            }
        })
        .build()
        .map_err(|error| error.to_string())?;
    let handle = app.clone();
    let blurred = window.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::Focused(false) = event {
            let shown_at = *handle.state::<Quick>().shown_at.lock().unwrap();
            if shown_at.is_some_and(|at| at.elapsed() < BLUR_GRACE) {
                let _ = blurred.set_focus();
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

/// Opens the quick prompt: at once when its page is ready and signed in,
/// once it is when it still loads, and never when it is not signed in (the
/// main window comes up instead, so a sign-in page never floats here).
pub fn show(app: &AppHandle) {
    // The first-run onboarding comes first: the prompt needs the app set up.
    // So does an open "Update ready" question: it is modal, a prompt shown
    // behind it would get no keys.
    if crate::startup::onboarding_pending(app) || crate::updater::asking(app) {
        crate::focus_main(app);
        return;
    }
    let window = match quick_window(app) {
        Some(window) => window,
        None => {
            // Not built yet: the web app isn't up (still starting, or failed),
            // or the main window hasn't finished loading it.
            let Some(base) = crate::app_url(app) else {
                crate::focus_main(app);
                return;
            };
            wait_for_ready(app);
            // Off the event loop: building a webview from an event handler
            // deadlocks on Windows.
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                if let Err(error) = ensure_built(&app, &base) {
                    eprintln!("quick prompt unavailable: {error}");
                    app.state::<Quick>().pending.lock().unwrap().take();
                    crate::focus_main(&app);
                }
            });
            return;
        }
    };
    let quick = app.state::<Quick>();
    let decision = open_decision(
        quick.ready.load(Ordering::SeqCst),
        quick.signed_in.load(Ordering::SeqCst),
    );
    match decision {
        Open::Show => present(app, &window),
        Open::Wait => wait_for_ready(app),
        Open::Main => {
            crate::focus_main(app);
            // Signed in since? The next open has the session.
            if let Some(base) = crate::app_url(app) {
                reload(app, &window, &base);
            }
        }
    }
}

/// Shows the prompt once its page says it is ready (`quick_prompt_ready`),
/// or the main window if that takes too long.
fn wait_for_ready(app: &AppHandle) {
    let asked = Instant::now();
    *app.state::<Quick>().pending.lock().unwrap() = Some(asked);
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(READY_WAIT).await;
        let timed_out = {
            let quick = app.state::<Quick>();
            let mut pending = quick.pending.lock().unwrap();
            let timed_out = *pending == Some(asked);
            if timed_out {
                *pending = None;
            }
            timed_out
        };
        if timed_out {
            crate::focus_main(&app);
            // Stuck on another page? Try /quick afresh for the next open.
            if let (Some(window), Some(base)) = (quick_window(&app), crate::app_url(&app)) {
                reload(&app, &window, &base);
            }
        }
    });
}

fn present(app: &AppHandle, window: &WebviewWindow) {
    *app.state::<Quick>().shown_at.lock().unwrap() = Some(Instant::now());
    place(app, window);
    // Empty, with the caret in the input, every time it opens: emptied
    // before it shows (the last text never flashes), focused once it has.
    let _ = window.eval(QUICK_RESET);
    let _ = window.show();
    let _ = window.set_focus();
    let _ = window.eval(QUICK_RESET);
}

pub fn hide(app: &AppHandle) {
    if let Some(window) = quick_window(app) {
        let _ = window.hide();
    }
    crate::updater::after_quick_prompt(app);
}

/// The quick prompt is on screen.
pub fn is_shown(app: &AppHandle) -> bool {
    quick_window(app).is_some_and(|window| window.is_visible().unwrap_or(false))
}

pub fn toggle(app: &AppHandle) {
    if is_shown(app) {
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

/// The page on /quick painted: `signed_in` says whether it shows the palette.
/// An open request waiting for it goes ahead now.
#[tauri::command]
pub fn quick_prompt_ready(app: AppHandle, signed_in: bool) {
    let quick = app.state::<Quick>();
    quick.signed_in.store(signed_in, Ordering::SeqCst);
    quick.ready.store(true, Ordering::SeqCst);
    let waiting = quick.pending.lock().unwrap().take();
    if !waiting.is_some_and(|asked| asked.elapsed() < READY_WAIT) {
        return;
    }
    match (open_decision(true, signed_in), quick_window(&app)) {
        (Open::Show, Some(window)) => present(&app, &window),
        _ => crate::focus_main(&app),
    }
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
    use super::{open_decision, Open, QuickAction};

    #[test]
    fn opens_only_a_ready_signed_in_page() {
        assert_eq!(open_decision(true, true), Open::Show);
        // Not signed in: never a sign-in page in the floating window.
        assert_eq!(open_decision(true, false), Open::Main);
        // Still loading (or reloading after a sign-in): wait for it.
        assert_eq!(open_decision(false, true), Open::Wait);
        assert_eq!(open_decision(false, false), Open::Wait);
    }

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
