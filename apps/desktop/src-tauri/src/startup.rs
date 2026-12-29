//! The windows of a launch, in order (like Discord):
//!
//! 1. The splash: a small frameless window with the animated logo and the
//!    host's progress (`src/index.html`). It also shows a failed start, with
//!    Try again / Show logs / Quit. A launch at login (`--background`) skips
//!    it and starts in the tray.
//! 2. When the host is ready and the first-run onboarding still has to run
//!    (`HANDOFF_ONBOARDING <url>`), the onboarding window: a slightly larger
//!    frameless window on the web app's `/onboarding` route. Closing it quits
//!    (nothing is set up yet); finishing it (`finish_onboarding`) opens the
//!    main window.
//! 3. Otherwise the main window, at the size and place it had last time
//!    (tauri-plugin-window-state), or 1280x820 centred (maximized on a small
//!    screen) the first time.
//!
//! The next window is built hidden and replaces the one before once its page
//! has loaded, so there is never a blank window or a gap with none.

use std::sync::atomic::Ordering;
use std::time::Duration;

use tauri::webview::PageLoadEvent;
use tauri::{
    AppHandle, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};

use crate::{tray, Host, MAIN_WINDOW};

pub const SPLASH_WINDOW: &str = "splash";
pub const ONBOARDING_WINDOW: &str = "onboarding";
const SPLASH_SIZE: (f64, f64) = (300.0, 360.0);
const ONBOARDING_SIZE: (f64, f64) = (440.0, 600.0);
/// The main window's first size; after that the window-state plugin's.
const MAIN_SIZE: (f64, f64) = (1280.0, 820.0);
const MAIN_MIN_SIZE: (f64, f64) = (960.0, 620.0);
/// Room the first main window wants around it; with less it opens maximized.
const MAIN_MARGIN: f64 = 80.0;
/// A page that never says it is ready (an older web app) still shows.
const SHOW_FALLBACK: Duration = Duration::from_secs(5);
/// Where tauri-plugin-window-state keeps the main window's size and place.
const WINDOW_STATE_FILE: &str = ".window-state.json";
/// macOS: where the traffic lights sit in the overlay title bar, centred on
/// the web app's 52px top bar (--topbar-h, apps/web/src/styles.css).
#[cfg(target_os = "macos")]
const TRAFFIC_LIGHTS: (f64, f64) = (16.0, 26.0);

fn window(app: &AppHandle, label: &str) -> Option<WebviewWindow> {
    app.get_webview_window(label)
}

fn bring_up(window: &WebviewWindow) {
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
}

/// Without a close event (the close handlers quit the app).
fn drop_window(app: &AppHandle, label: &str) {
    if let Some(window) = window(app, label) {
        let _ = window.destroy();
    }
}

fn keep_in_app(url: &Url) -> bool {
    if crate::is_app_url(url) {
        return true;
    }
    crate::open_in_browser(url);
    false
}

// ---- splash ------------------------------------------------------------------

/// Shows the splash (built on first use): starting, or a failed start.
pub fn show_splash(app: &AppHandle) {
    if let Some(splash) = window(app, SPLASH_WINDOW) {
        bring_up(&splash);
        return;
    }
    let built = WebviewWindowBuilder::new(app, SPLASH_WINDOW, WebviewUrl::App("index.html".into()))
        .title("Handoff")
        .inner_size(SPLASH_SIZE.0, SPLASH_SIZE.1)
        .center()
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .resizable(false)
        .maximizable(false)
        .skip_taskbar(false)
        .browser_accelerator_keys(false)
        .zoom_hotkeys_enabled(false)
        .on_navigation(keep_in_app)
        .build();
    match built {
        Ok(splash) => {
            // Its Quit button (and Alt+F4) quit: there is nothing else yet.
            let handle = app.clone();
            splash.on_window_event(move |event| {
                if let WindowEvent::CloseRequested { .. } = event {
                    handle.exit(0);
                }
            });
        }
        Err(error) => eprintln!("splash window unavailable: {error}"),
    }
}

// ---- host ready ----------------------------------------------------------------

/// `HANDOFF_READY`: the onboarding if it still has to run, else the main window.
pub fn on_ready(app: &AppHandle, url: &Url) {
    let host = app.state::<Host>();
    let onboarding = host.onboarding_next.lock().unwrap().take();
    *host.onboarding.lock().unwrap() = onboarding.clone();
    // A launch at login that still needs the onboarding waits in the tray;
    // its icon opens the onboarding.
    let watched = window(app, SPLASH_WINDOW).is_some()
        || crate::main_window(app).is_some_and(|main| main.is_visible().unwrap_or(false));
    match onboarding {
        Some(onboarding) if crate::main_window(app).is_none() => {
            if watched {
                open_onboarding(app, &onboarding);
            }
        }
        _ => open_main(app, url, watched),
    }
}

/// The host stopped: back to the splash, which shows why.
pub fn on_failure(app: &AppHandle) {
    // First the splash, so the app never has no window at all.
    show_splash(app);
    drop_window(app, ONBOARDING_WINDOW);
    if let Some(main) = crate::main_window(app) {
        let _ = main.hide();
    }
    *app.state::<Host>().onboarding.lock().unwrap() = None;
}

/// The tray icon, a second launch or the macOS Dock: whatever this launch
/// is at.
pub fn focus(app: &AppHandle) {
    if let Some(main) = crate::main_window(app) {
        bring_up(&main);
        return;
    }
    let host = app.state::<Host>();
    let pending = host.onboarding.lock().unwrap().clone();
    if let (Some(url), true) = (pending, host.ready.load(Ordering::SeqCst)) {
        open_onboarding(app, &url);
        return;
    }
    show_splash(app);
}

/// Whether the first-run onboarding is open or still to come (the quick
/// prompt waits for it).
pub fn onboarding_pending(app: &AppHandle) -> bool {
    app.state::<Host>().onboarding.lock().unwrap().is_some()
}

// ---- onboarding ------------------------------------------------------------------

fn open_onboarding(app: &AppHandle, url: &Url) {
    if let Some(onboarding) = window(app, ONBOARDING_WINDOW) {
        bring_up(&onboarding);
        return;
    }
    let built =
        WebviewWindowBuilder::new(app, ONBOARDING_WINDOW, WebviewUrl::External(url.clone()))
            .title("Welcome to Handoff")
            .inner_size(ONBOARDING_SIZE.0, ONBOARDING_SIZE.1)
            .center()
            .decorations(false)
            .transparent(true)
            .shadow(false)
            .resizable(false)
            .maximizable(false)
            .visible(false)
            .browser_accelerator_keys(false)
            .zoom_hotkeys_enabled(false)
            .on_navigation(keep_in_app)
            .on_new_window(crate::new_window_handler(app.clone()))
            .on_page_load(|onboarding, payload| {
                if payload.event() == PageLoadEvent::Finished {
                    show_later(onboarding.app_handle(), ONBOARDING_WINDOW);
                }
            })
            .build();
    match built {
        Ok(onboarding) => {
            // Nothing is set up yet: closing the onboarding quits.
            let handle = app.clone();
            onboarding.on_window_event(move |event| {
                if let WindowEvent::CloseRequested { .. } = event {
                    handle.exit(0);
                }
            });
        }
        Err(error) => {
            eprintln!("onboarding window unavailable: {error}");
            *app.state::<Host>().onboarding.lock().unwrap() = None;
            if let Some(url) = crate::app_url(app) {
                open_main(app, &url, true);
            }
        }
    }
}

/// Shows `label` (if still hidden) after the fallback delay, for a page that
/// never calls its ready command.
fn show_later(app: &AppHandle, label: &'static str) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(SHOW_FALLBACK).await;
        if let Some(window) = window(&app, label) {
            if !window.is_visible().unwrap_or(true) {
                reveal(&app, &window);
            }
        }
    });
}

/// Shows `window` in place of the splash.
fn reveal(app: &AppHandle, window: &WebviewWindow) {
    bring_up(window);
    drop_window(app, SPLASH_WINDOW);
}

/// The onboarding page has painted: show it in place of the splash.
#[tauri::command]
pub fn onboarding_window_ready(app: AppHandle) {
    if let Some(onboarding) = window(&app, ONBOARDING_WINDOW) {
        reveal(&app, &onboarding);
    }
}

/// The onboarding is done: the main window replaces it.
#[tauri::command]
pub async fn finish_onboarding(app: AppHandle) -> Result<(), String> {
    *app.state::<Host>().onboarding.lock().unwrap() = None;
    let url = crate::app_url(&app).ok_or("Handoff isn't running.")?;
    open_main(&app, &url, true);
    if let Some(main) = crate::main_window(&app) {
        bring_up(&main);
    }
    drop_window(&app, ONBOARDING_WINDOW);
    Ok(())
}

// ---- main ----------------------------------------------------------------------

/// Points the main window at the web app (built on first use, hidden until
/// its page loads when `show`); its loaded pages build the quick prompt.
pub fn open_main(app: &AppHandle, url: &Url, show: bool) {
    match crate::main_window(app) {
        Some(main) => {
            let _ = main.navigate(url.clone());
            if show {
                reveal(app, &main);
            }
        }
        None => {
            if let Err(error) = build_main_window(app, WebviewUrl::External(url.clone()), show) {
                eprintln!("main window unavailable: {error}");
            }
        }
    }
}

/// The main window has a saved size and place (not its first launch).
fn has_saved_state(app: &AppHandle) -> bool {
    app.path()
        .app_config_dir()
        .ok()
        .and_then(|dir| std::fs::read_to_string(dir.join(WINDOW_STATE_FILE)).ok())
        .is_some_and(|text| text.contains(&format!("\"{MAIN_WINDOW}\"")))
}

/// The first launch on a screen too small for the default size.
fn screen_is_small(window: &WebviewWindow) -> bool {
    let Ok(Some(monitor)) = window
        .current_monitor()
        .or_else(|_| window.primary_monitor())
    else {
        return false;
    };
    let area = monitor
        .work_area()
        .size
        .to_logical::<f64>(monitor.scale_factor());
    area.width < MAIN_SIZE.0 + MAIN_MARGIN || area.height < MAIN_SIZE.1 + MAIN_MARGIN
}

/// The main window. `show`: once its first page has loaded, in place of the
/// splash; otherwise it waits hidden (launch at login) for the tray.
pub fn build_main_window(
    app: &AppHandle,
    start: WebviewUrl,
    show: bool,
) -> tauri::Result<WebviewWindow> {
    let first_launch = !has_saved_state(app);
    let builder = WebviewWindowBuilder::new(app, MAIN_WINDOW, start)
        .title("Handoff")
        // The first launch; after that tauri-plugin-window-state restores the
        // size and position the window had when it was last closed.
        .inner_size(MAIN_SIZE.0, MAIN_SIZE.1)
        .min_inner_size(MAIN_MIN_SIZE.0, MAIN_MIN_SIZE.1)
        .center()
        .visible(false)
        // Hidden (started in the tray, after an update while away): never
        // focused. On Windows a focused webview takes the keyboard focus at
        // creation (WebView2 MoveFocus), which made the hidden window the
        // foreground one: the game in front lost its keyboard. A shown
        // window gets the focus when it appears (`bring_up`).
        .focused(show)
        // Windows: no browser shortcuts (F5 / Ctrl+R reload, Ctrl+P print,
        // Ctrl+F find, Ctrl+U source). The web app handles zoom itself and
        // keeps the level (apps/web/src/lib/desktop-shell.ts).
        .browser_accelerator_keys(false)
        .zoom_hotkeys_enabled(false);
    // macOS: the app draws the title bar. The traffic lights float over the
    // web app's top bar, which is the window's drag region.
    #[cfg(target_os = "macos")]
    let builder = builder
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true)
        .traffic_light_position(tauri::LogicalPosition::new(
            TRAFFIC_LIGHTS.0,
            TRAFFIC_LIGHTS.1,
        ));
    // Windows and Linux: no native title bar either. The web app's top bar
    // is the drag region, with its own minimize / maximize / close buttons.
    // The shadow keeps the Windows 11 border, rounded corners, edge resizing
    // and snapping.
    #[cfg(not(target_os = "macos"))]
    let builder = builder.decorations(false).shadow(true);
    let window = builder
        .on_navigation(keep_in_app)
        .on_new_window(crate::new_window_handler(app.clone()))
        .on_page_load(move |main, payload| {
            if payload.event() == PageLoadEvent::Finished {
                // Past the desktop sign-in: the quick prompt follows the
                // main window's session.
                crate::on_main_page_loaded(main.app_handle(), payload.url());
            }
            if show && payload.event() == PageLoadEvent::Finished {
                let app = main.app_handle();
                if window(app, SPLASH_WINDOW).is_some() || !main.is_visible().unwrap_or(true) {
                    reveal(app, &main);
                }
            }
        })
        .build()?;
    if first_launch && screen_is_small(&window) {
        let _ = window.maximize();
    }
    if show {
        show_later(app, MAIN_WINDOW);
    }
    // The close button hides to the tray; the host and the agents keep
    // running. "Quit Handoff" in the tray menu quits.
    let handle = app.clone();
    window.on_window_event(move |event| match event {
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            tray::hide_main(&handle);
        }
        // Back after a while: the update check runs now.
        WindowEvent::Focused(focused) => crate::updater::focus_changed(&handle, *focused),
        _ => {}
    });
    Ok(window)
}
