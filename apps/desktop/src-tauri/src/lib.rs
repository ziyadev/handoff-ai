//! Handoff desktop shell.
//!
//! Runs the host (`resources/host.js`) with the bundled bun sidecar, shows a
//! small splash window (`src/index.html`) until the host prints
//! `HANDOFF_READY <url>`, then opens the first-run onboarding or the main
//! window on the local web app (startup.rs).
//! Everything else (Convex, the runtime, the web server) lives in the host; see
//! docs/desktop-local-design.md.

mod actions;
mod crash;
mod desktop;
mod files;
mod low_priority;
mod notify;
mod presence;
mod quick;
mod startup;
mod tray;
mod update_schedule;
mod updater;

use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tauri::webview::{NewWindowFeatures, NewWindowResponse};
use tauri::{AppHandle, Manager, RunEvent, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;
use tauri_plugin_window_state::StateFlags;

const MAIN_WINDOW: &str = "main";
const APP_HOST: &str = "127.0.0.1";
const APP_PORT: u16 = 14_000;
const READY_PREFIX: &str = "HANDOFF_READY ";
const STATUS_PREFIX: &str = "HANDOFF_STATUS ";
const ERROR_PREFIX: &str = "HANDOFF_ERROR ";
const ONBOARDING_PREFIX: &str = "HANDOFF_ONBOARDING ";
/// Log lines kept for the error screen.
const LOG_LINES: usize = 80;
/// How long the host gets to stop the backend cleanly before it is killed.
const SHUTDOWN_GRACE: Duration = Duration::from_secs(6);
/// `HANDOFF_DEV_URL=http://localhost:4000 tauri dev`: skip the host and load
/// the dev stack (`bun run dev`) instead.
const DEV_URL_ENV: &str = "HANDOFF_DEV_URL";

#[derive(Default)]
struct Host {
    child: Mutex<Option<CommandChild>>,
    exited: Arc<AtomicBool>,
    quitting: AtomicBool,
    ready: AtomicBool,
    /// Set when the host failed: shown by the splash.
    error: Mutex<Option<String>>,
    /// Last `HANDOFF_ERROR` line, the reason given when the host exits.
    last_error: Mutex<Option<String>>,
    status: Mutex<Option<String>>,
    log: Mutex<VecDeque<String>>,
    /// The web app's URL once the host is ready (`HANDOFF_READY <url>`).
    app_url: Mutex<Option<Url>>,
    /// `HANDOFF_ONBOARDING <url>`, read by the `HANDOFF_READY` that follows.
    onboarding_next: Mutex<Option<Url>>,
    /// The first-run onboarding's URL while it still has to be finished.
    onboarding: Mutex<Option<Url>>,
}

/// What the splash shows; it asks on load, then gets pushed updates.
#[derive(serde::Serialize)]
struct HostState {
    status: Option<String>,
    error: Option<String>,
    log: Vec<String>,
}

static POPUP_COUNTER: AtomicU64 = AtomicU64::new(0);

impl Host {
    fn remember(&self, line: &str) {
        let mut log = self.log.lock().unwrap();
        if log.len() == LOG_LINES {
            log.pop_front();
        }
        log.push_back(line.to_owned());
    }
}

/// The local web app, the loading page and blank popups stay in the app.
fn is_app_url(url: &Url) -> bool {
    match url.scheme() {
        "tauri" | "about" | "data" | "blob" => true,
        "http" | "https" => match url.host_str() {
            Some("tauri.localhost") => true,
            Some(APP_HOST) | Some("localhost") => {
                url.port_or_known_default() == Some(APP_PORT) || dev_url().is_some()
            }
            _ => false,
        },
        _ => false,
    }
}

/// The web app's URL: the dev stack's, or the host's once it is ready.
fn app_url(app: &AppHandle) -> Option<Url> {
    dev_url().or_else(|| app.state::<Host>().app_url.lock().unwrap().clone())
}

fn dev_url() -> Option<Url> {
    std::env::var(DEV_URL_ENV)
        .ok()
        .and_then(|value| Url::parse(&value).ok())
}

fn open_in_browser(url: &Url) {
    if let Err(error) = tauri_plugin_opener::open_url(url.as_str(), None::<&str>) {
        eprintln!("could not open {url} in the browser: {error}");
    }
}

/// `window.open`: vendor sign-in popups open `about:blank` first and are then
/// pointed at the vendor (apps/web/src/lib/auth-popup.ts), so a blank popup is
/// created in-app and hands its first real URL to the system browser. Any
/// other new window goes straight to the browser.
fn new_window_handler(
    app: AppHandle,
) -> impl Fn(Url, NewWindowFeatures) -> NewWindowResponse<tauri::Wry> + Send + 'static {
    move |url, features| {
        if url.scheme() != "about" {
            open_in_browser(&url);
            return NewWindowResponse::Deny;
        }
        let label = format!("popup-{}", POPUP_COUNTER.fetch_add(1, Ordering::SeqCst));
        let popup = WebviewWindowBuilder::new(&app, label, WebviewUrl::External(url))
            .window_features(features)
            .title("Connecting…")
            .visible(false)
            .on_navigation(|target| {
                if target.scheme() == "about" {
                    return true;
                }
                open_in_browser(target);
                false
            })
            .build();
        match popup {
            Ok(window) => {
                // The popup never shows: once its URL went to the browser it is
                // useless, and the sign-in status comes from Convex anyway.
                let handle = window.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_secs(30));
                    let _ = handle.close();
                });
                NewWindowResponse::Create { window }
            }
            Err(_) => NewWindowResponse::Deny,
        }
    }
}

fn main_window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window(MAIN_WINDOW)
}

/// Calls a function of the splash (`window.handoff.*` in src/index.html).
fn call_page(app: &AppHandle, function: &str, args: &[serde_json::Value]) {
    let Some(window) = app.get_webview_window(startup::SPLASH_WINDOW) else {
        return;
    };
    let args = args
        .iter()
        .map(|value| value.to_string())
        .collect::<Vec<_>>()
        .join(",");
    let _ = window.eval(format!(
        "window.handoff && window.handoff.{function}({args})"
    ));
}

fn show_error(app: &AppHandle, message: &str) {
    let host = app.state::<Host>();
    *host.error.lock().unwrap() = Some(message.to_owned());
    *host.app_url.lock().unwrap() = None;
    tray::set_status(app, "Stopped: open Handoff for details");
    quick::hide(app);
    host.ready.store(false, Ordering::SeqCst);
    let lines: Vec<String> = host.log.lock().unwrap().iter().cloned().collect();
    // The splash shows the error: a new one asks for it (`host_state`) when
    // it loads, one already open gets it now.
    startup::on_failure(app);
    call_page(
        app,
        "showError",
        &[serde_json::json!(message), serde_json::json!(lines)],
    );
}

fn handle_stdout(app: &AppHandle, line: &str) {
    let host = app.state::<Host>();
    if let Some(url) = line.strip_prefix(READY_PREFIX) {
        let Ok(url) = Url::parse(url.trim()) else {
            return;
        };
        host.ready.store(true, Ordering::SeqCst);
        *host.app_url.lock().unwrap() = Some(url.clone());
        tray::set_status(app, "Handoff is running");
        startup::on_ready(app, &url);
    } else if let Some(url) = line.strip_prefix(ONBOARDING_PREFIX) {
        *host.onboarding_next.lock().unwrap() = Url::parse(url.trim()).ok();
    } else if line.starts_with(desktop::DESKTOP_PREFIX) {
        if let Some(payload) = desktop::parse(line) {
            desktop::apply(app, payload);
        }
    } else if line.starts_with(notify::NOTIFY_PREFIX) {
        if let Some(payload) = notify::parse(line) {
            notify::show(app, payload);
        }
    } else if let Some(text) = line.strip_prefix(STATUS_PREFIX) {
        host.remember(text);
        *host.status.lock().unwrap() = Some(text.to_owned());
        call_page(app, "setStatus", &[serde_json::json!(text)]);
    } else if let Some(text) = line.strip_prefix(ERROR_PREFIX) {
        host.remember(text);
        *host.last_error.lock().unwrap() = Some(text.to_owned());
    } else {
        host.remember(line);
    }
}

fn spawn_host(app: &AppHandle) -> Result<(), String> {
    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?;
    let resources = app
        .path()
        .resource_dir()
        .map_err(|error| error.to_string())?
        .join("resources");
    std::fs::create_dir_all(&data_dir).map_err(|error| error.to_string())?;
    let host_js = resources.join("host.js");
    if !host_js.exists() {
        return Err(format!(
            "{} is missing. Build it with `bun run build:resources` in apps/desktop.",
            host_js.display()
        ));
    }
    let (mut events, child) = app
        .shell()
        .sidecar("handoff-bun")
        .map_err(|error| error.to_string())?
        .args([host_js.to_string_lossy().to_string()])
        .current_dir(&data_dir)
        .env("HANDOFF_DATA_DIR", &data_dir)
        .env("HANDOFF_RESOURCES_DIR", &resources)
        .env("HANDOFF_EXIT_ON_STDIN_CLOSE", "1")
        // Crash reports name the version (host crash-reports.ts).
        .env("HANDOFF_APP_VERSION", app.package_info().version.to_string())
        // Killing the host also kills what it started (Convex backend, agent CLIs).
        .set_process_group(true)
        .kill_on_drop(true)
        .spawn()
        .map_err(|error| error.to_string())?;

    let host = app.state::<Host>();
    host.exited.store(false, Ordering::SeqCst);
    host.ready.store(false, Ordering::SeqCst);
    *host.last_error.lock().unwrap() = None;
    *host.error.lock().unwrap() = None;
    *host.status.lock().unwrap() = None;
    *host.onboarding_next.lock().unwrap() = None;
    host.log.lock().unwrap().clear();
    *host.child.lock().unwrap() = Some(child);
    tray::set_status(app, "Starting…");

    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        while let Some(event) = events.recv().await {
            match event {
                CommandEvent::Stdout(bytes) => {
                    for line in String::from_utf8_lossy(&bytes).lines() {
                        handle_stdout(&app, line.trim_end());
                    }
                }
                CommandEvent::Stderr(bytes) => {
                    for line in String::from_utf8_lossy(&bytes).lines() {
                        app.state::<Host>().remember(line.trim_end());
                    }
                }
                CommandEvent::Error(error) => app.state::<Host>().remember(&error),
                CommandEvent::Terminated(payload) => {
                    let host = app.state::<Host>();
                    host.exited.store(true, Ordering::SeqCst);
                    host.child.lock().unwrap().take();
                    if host.quitting.load(Ordering::SeqCst) {
                        break;
                    }
                    let reason = host.last_error.lock().unwrap().clone().unwrap_or_else(|| {
                        format!(
                            "Handoff's background service stopped (exit code {}).",
                            payload
                                .code
                                .map_or_else(|| "none".to_owned(), |code| code.to_string())
                        )
                    });
                    show_error(&app, &reason);
                    break;
                }
                _ => {}
            }
        }
    });
    Ok(())
}

/// Writes a command line to the host's stdin (`desktop-stop`, desktop.rs).
pub(crate) fn write_to_host(app: &AppHandle, line: &[u8]) {
    if let Some(child) = app.state::<Host>().child.lock().unwrap().as_mut() {
        let _ = child.write(line);
    }
}

/// Asks the host to stop (it stops the Convex backend cleanly), then kills
/// its whole process group if it is still running after the grace period.
pub(crate) fn stop_host(app: &AppHandle) {
    let host = app.state::<Host>();
    host.quitting.store(true, Ordering::SeqCst);
    let Some(mut child) = host.child.lock().unwrap().take() else {
        return;
    };
    let _ = child.write(b"shutdown\n");
    let deadline = Instant::now() + SHUTDOWN_GRACE;
    while Instant::now() < deadline && !host.exited.load(Ordering::SeqCst) {
        std::thread::sleep(Duration::from_millis(100));
    }
    // Also reaps anything the host left behind in its process group.
    let _ = child.kill();
}

#[tauri::command]
fn host_state(host: tauri::State<'_, Host>) -> HostState {
    HostState {
        status: host.status.lock().unwrap().clone(),
        error: host.error.lock().unwrap().clone(),
        log: host.log.lock().unwrap().iter().cloned().collect(),
    }
}

#[tauri::command]
fn restart_host(app: AppHandle) -> Result<(), String> {
    stop_host(&app);
    app.state::<Host>().quitting.store(false, Ordering::SeqCst);
    spawn_host(&app)
}

#[tauri::command]
fn open_logs(app: AppHandle) -> Result<(), String> {
    let logs = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?
        .join("logs");
    tauri_plugin_opener::open_path(logs.to_string_lossy().to_string(), None::<&str>)
        .map_err(|error| error.to_string())
}

/// The tray icon, a second launch, the Dock: the main window, or the
/// onboarding or splash before it.
fn focus_main(app: &AppHandle) {
    startup::focus(app);
}

/// The web app's pages, not the loading page nor the desktop sign-in route
/// (which only redirects).
fn is_web_app_page(url: &Url, base: &Url) -> bool {
    url.origin() == base.origin() && !url.path().starts_with("/api/")
}

/// The main window finished loading a page of the web app: past the desktop
/// sign-in, or a sign-in / sign-out (each is a full page load). The quick
/// window follows it, so it has the same session.
pub(crate) fn on_main_page_loaded(app: &AppHandle, url: &Url) {
    let Some(base) = app_url(app) else {
        return;
    };
    if is_web_app_page(url, &base) {
        // Off the event loop: building a webview from an event handler
        // deadlocks on Windows.
        let app = app.clone();
        tauri::async_runtime::spawn(async move { quick::on_main_loaded(&app, &base) });
    }
}

/// The host (Convex backend, agents, web app) and the background update
/// checks.
fn start_stack(app: &AppHandle) {
    if let Err(error) = spawn_host(app) {
        app.state::<Host>().remember(&error);
        show_error(app, &error);
    }
    updater::start(app);
}

pub fn run() {
    let app = tauri::Builder::default()
        // First: a second launch focuses the running app instead of starting
        // another host on the same ports.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            focus_main(app);
        }))
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        // "Launch at login" in the tray menu; it starts Handoff in the tray.
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .arg(tray::BACKGROUND_ARG)
                .build(),
        )
        // Size, position and maximized state of the main window, kept between
        // launches (sign-in popups are never remembered).
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_state_flags(
                    StateFlags::SIZE
                        | StateFlags::POSITION
                        | StateFlags::MAXIMIZED
                        | StateFlags::FULLSCREEN,
                )
                .with_filter(|label| label == MAIN_WINDOW)
                .build(),
        )
        .manage(Host::default())
        .manage(updater::Updates::default())
        .manage(quick::Quick::default())
        .manage(tray::Tray::default())
        .manage(notify::Notifications::default())
        .manage(desktop::Desktop::default())
        .invoke_handler(tauri::generate_handler![
            host_state,
            restart_host,
            open_logs,
            updater::update_status,
            updater::check_for_updates,
            updater::restart_to_update,
            updater::update_presence,
            updater::install_update_while_away,
            updater::install_update_when_quiet,
            quick::quick_prompt_hide,
            quick::quick_prompt_dispatch,
            startup::finish_onboarding,
            startup::onboarding_window_ready,
            quick::quick_prompt_ready,
            files::open_path,
            files::reveal_path,
            actions::open_url
        ])
        .setup(|app| {
            let handle = app.handle().clone();
            // First: a panic from here on leaves an opt-in crash report.
            if let Ok(data_dir) = handle.path().app_data_dir() {
                crash::install(data_dir, handle.package_info().version.to_string());
            }
            // Before anything asks whether this launch starts in the tray.
            updater::note_background_relaunch(&handle);
            // A click on an agent's notification opens its thread (notify.rs).
            notify::listen(&handle);
            // Before the tray: its menu shows the shortcut.
            quick::register_shortcut(&handle);
            if let Err(error) = tray::build(&handle) {
                eprintln!("tray icon unavailable: {error}");
            }
            if let Some(url) = dev_url() {
                startup::build_main_window(
                    &handle,
                    WebviewUrl::External(url.clone()),
                    !tray::started_in_background(),
                )?;
                tray::set_status(&handle, "Handoff is running");
            } else {
                // Launched at login: straight to the tray, no splash.
                if !tray::started_in_background() {
                    startup::show_splash(&handle);
                }
                if updater::has_pending(&handle) {
                    // An update downloaded before a shutdown or crash
                    // installs first, before anything starts.
                    tauri::async_runtime::spawn(async move {
                        updater::install_pending_on_launch(&handle).await;
                        start_stack(&handle);
                    });
                } else {
                    start_stack(&handle);
                }
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building the Handoff app");

    app.run(|app, event| match event {
        // Windows come and go (the splash, the onboarding): the app only
        // quits when asked to (Quit, the splash or onboarding closing).
        RunEvent::ExitRequested {
            code: None, api, ..
        } => api.prevent_exit(),
        RunEvent::Exit => {
            stop_host(app);
            updater::install_on_exit(app);
        }
        // macOS: a click on the Dock icon brings the hidden window back.
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => focus_main(app),
        _ => {}
    });
}
