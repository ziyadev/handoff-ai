//! Auto-update. Checks the latest GitHub release (`latest.json`, written by
//! .github/workflows/desktop-release.yml) shortly after launch and every few
//! hours, downloads a newer version in the background, then asks to restart.
//! "Later" installs it when the app quits. The whole app is replaced (binary,
//! icon, web app, host and backend); the host pushes the new Convex functions
//! to the existing database on the next start.

use std::io::Write;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_updater::{Update, UpdaterExt};

/// Let the host start before the first check.
const FIRST_CHECK_DELAY: Duration = Duration::from_secs(20);
const CHECK_EVERY: Duration = Duration::from_secs(4 * 60 * 60);
/// Set to `0` to skip the background checks (the window smoke test: a real
/// release on GitHub must not pop a dialog up mid-test). Settings and the
/// tray menu still check.
const BACKGROUND_CHECKS_ENV: &str = "HANDOFF_BACKGROUND_UPDATE_CHECKS";

/// What Settings > About & updates shows (`update_status`). The background
/// check, the tray menu and the page all move this one state, so a download
/// started by one is seen (and never repeated) by the others.
#[derive(Clone, Default, Serialize)]
#[serde(
    tag = "state",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Status {
    /// Not checked yet this launch.
    #[default]
    Idle,
    Checking,
    UpToDate,
    /// A newer version, not downloaded yet.
    Available {
        version: String,
        notes: Option<String>,
        date: Option<String>,
    },
    Downloading {
        version: String,
        downloaded: u64,
        total: Option<u64>,
    },
    /// Downloaded: installs on "Restart now" or when the app quits.
    Ready {
        version: String,
        notes: Option<String>,
    },
    Error {
        message: String,
    },
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusReply {
    current_version: String,
    status: Status,
}

#[derive(Default)]
pub struct Updates {
    /// A downloaded update waiting for a restart or for the app to quit.
    ready: Mutex<Option<(Update, Vec<u8>)>>,
    /// Found by a check from the page, waiting for "Download & install".
    available: Mutex<Option<Update>>,
    status: Mutex<Status>,
    /// One check or download at a time.
    busy: AtomicBool,
    /// The restart question is open.
    asking: AtomicBool,
    /// The restart question waits for the quick prompt to close.
    deferred: AtomicBool,
}

fn set_status(app: &AppHandle, status: Status) {
    *app.state::<Updates>().status.lock().unwrap() = status;
}

fn reply(app: &AppHandle) -> StatusReply {
    StatusReply {
        current_version: app.package_info().version.to_string(),
        status: app.state::<Updates>().status.lock().unwrap().clone(),
    }
}

/// `pub_date` as written in latest.json (RFC 3339), for the page to format.
fn published(update: &Update) -> Option<String> {
    update
        .raw_json
        .get("pub_date")
        .and_then(|value| value.as_str())
        .map(str::to_owned)
}

/// Appends a line to `<app data>/logs/updater.log` ("Show logs" in the tray).
/// stderr is not visible on Windows (GUI subsystem), so this is the only
/// record of why a background check found or installed nothing.
fn log(app: &AppHandle, line: &str) {
    eprintln!("{line}");
    let Ok(dir) = app.path().app_data_dir().map(|dir| dir.join("logs")) else {
        return;
    };
    let _ = std::fs::create_dir_all(&dir);
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join("updater.log"))
    {
        let secs = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |elapsed| elapsed.as_secs());
        let _ = writeln!(file, "[{secs}] {line}");
    }
}

fn message(app: &AppHandle, title: &str, text: &str, kind: MessageDialogKind) {
    app.dialog()
        .message(text)
        .title(title)
        .kind(kind)
        .buttons(MessageDialogButtons::Ok)
        .show(|_| {});
}

fn install_and_restart(app: &AppHandle) -> Result<(), String> {
    let Some((update, bytes)) = app.state::<Updates>().ready.lock().unwrap().take() else {
        return Err("No downloaded update to install.".to_owned());
    };
    // The host and the Convex backend must be gone before their files are
    // replaced (Windows locks running executables).
    crate::stop_host(app);
    if let Err(error) = update.install(bytes) {
        log(app, &format!("update install failed: {error}"));
        message(
            app,
            "Update failed",
            &format!("Handoff couldn't install the update: {error}"),
            MessageDialogKind::Error,
        );
    }
    // Restarts on the new version (on Windows the installer has already
    // taken over and relaunches Handoff itself).
    app.restart();
}

fn ask_to_restart(app: &AppHandle) {
    let updates = app.state::<Updates>();
    let Some(version) = updates
        .ready
        .lock()
        .unwrap()
        .as_ref()
        .map(|(update, _)| update.version.clone())
    else {
        return;
    };
    // The question is a modal dialog: over the quick prompt it would take its
    // keyboard (Esc, typing) away. It waits for the prompt to close.
    if crate::quick::is_shown(app) {
        updates.deferred.store(true, Ordering::SeqCst);
        return;
    }
    if updates.asking.swap(true, Ordering::SeqCst) {
        return;
    }
    let handle = app.clone();
    app.dialog()
        .message(format!(
            "Handoff {version} is ready. Restart now to update?\n\nIf you choose Later, it installs the next time you quit Handoff."
        ))
        .title("Update ready")
        .kind(MessageDialogKind::Info)
        .buttons(MessageDialogButtons::OkCancelCustom(
            "Restart now".to_owned(),
            "Later".to_owned(),
        ))
        .show(move |restart| {
            handle.state::<Updates>().asking.store(false, Ordering::SeqCst);
            if restart {
                let _ = install_and_restart(&handle);
            }
        });
}

/// The quick prompt closed: a restart question it held back asks now.
pub fn after_quick_prompt(app: &AppHandle) {
    if app
        .state::<Updates>()
        .deferred
        .swap(false, Ordering::SeqCst)
    {
        ask_to_restart(app);
    }
}

/// The restart question is open (a modal dialog).
pub fn asking(app: &AppHandle) -> bool {
    app.state::<Updates>().asking.load(Ordering::SeqCst)
}

/// Checks for a newer release and downloads it. `manual` (tray menu) also
/// reports "up to date" and errors; the background check stays quiet (the
/// outcome still shows in Settings > About & updates).
pub async fn check(app: AppHandle, manual: bool) {
    let updates = app.state::<Updates>();
    if updates.ready.lock().unwrap().is_some() {
        ask_to_restart(&app);
        return;
    }
    if updates.busy.swap(true, Ordering::SeqCst) {
        return;
    }
    let result = check_and_download(&app).await;
    updates.busy.store(false, Ordering::SeqCst);
    match result {
        Ok(true) => ask_to_restart(&app),
        Ok(false) if manual => message(
            &app,
            "No updates",
            &format!(
                "Handoff {} is the latest version.",
                app.package_info().version
            ),
            MessageDialogKind::Info,
        ),
        Ok(false) => {}
        Err(error) => {
            if manual {
                message(
                    &app,
                    "Update check failed",
                    &format!("Handoff couldn't check for updates: {error}"),
                    MessageDialogKind::Warning,
                );
            }
        }
    }
}

/// Asks the update server; sets the status. `None`: up to date.
async fn find(app: &AppHandle) -> Result<Option<Update>, String> {
    set_status(app, Status::Checking);
    let result = async {
        let updater = app.updater().map_err(|error| error.to_string())?;
        updater.check().await.map_err(|error| error.to_string())
    }
    .await;
    let current = app.package_info().version.to_string();
    match &result {
        Ok(Some(update)) => log(
            app,
            &format!(
                "checked: {} is available (installed {current})",
                update.version
            ),
        ),
        Ok(None) => log(app, &format!("checked: {current} is the latest version")),
        Err(error) => log(app, &format!("update check failed: {error}")),
    }
    match &result {
        Ok(Some(update)) => set_status(
            app,
            Status::Available {
                version: update.version.clone(),
                notes: update.body.clone(),
                date: published(update),
            },
        ),
        Ok(None) => set_status(app, Status::UpToDate),
        Err(error) => set_status(
            app,
            Status::Error {
                message: format!("Couldn't check for updates: {error}"),
            },
        ),
    }
    result
}

/// Downloads `update` (progress in the status) and keeps it for the restart.
async fn fetch(app: &AppHandle, update: Update) -> Result<(), String> {
    let version = update.version.clone();
    log(app, &format!("downloading {version}"));
    set_status(
        app,
        Status::Downloading {
            version: version.clone(),
            downloaded: 0,
            total: None,
        },
    );
    let progress = app.clone();
    let mut downloaded: u64 = 0;
    let result = update
        .download(
            move |chunk, total| {
                downloaded += chunk as u64;
                set_status(
                    &progress,
                    Status::Downloading {
                        version: version.clone(),
                        downloaded,
                        total,
                    },
                );
            },
            || {},
        )
        .await;
    match result {
        Ok(bytes) => {
            log(
                app,
                &format!("downloaded {}, waiting for a restart", update.version),
            );
            set_status(
                app,
                Status::Ready {
                    version: update.version.clone(),
                    notes: update.body.clone(),
                },
            );
            *app.state::<Updates>().ready.lock().unwrap() = Some((update, bytes));
            Ok(())
        }
        Err(error) => {
            let message = format!("Couldn't download the update: {error}");
            log(app, &message);
            set_status(
                app,
                Status::Error {
                    message: message.clone(),
                },
            );
            Err(message)
        }
    }
}

async fn check_and_download(app: &AppHandle) -> Result<bool, String> {
    let Some(update) = find(app).await? else {
        return Ok(false);
    };
    fetch(app, update).await?;
    Ok(true)
}

/// Clears `busy` when dropped, so an early return never leaves it set.
struct Busy<'a>(&'a AtomicBool);

impl Drop for Busy<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

fn claim(updates: &Updates) -> Option<Busy<'_>> {
    if updates.busy.swap(true, Ordering::SeqCst) {
        None
    } else {
        Some(Busy(&updates.busy))
    }
}

/// The installed version and the update state (polled by the page).
#[tauri::command]
pub fn update_status(app: AppHandle) -> StatusReply {
    reply(&app)
}

/// "Check for updates" in Settings: checks without downloading. While a check
/// or download already runs, or an update is ready, returns that state.
#[tauri::command]
pub async fn check_for_updates(app: AppHandle) -> StatusReply {
    let updates = app.state::<Updates>();
    if updates.ready.lock().unwrap().is_some() {
        return reply(&app);
    }
    let Some(_busy) = claim(&updates) else {
        return reply(&app);
    };
    if let Ok(found) = find(&app).await {
        *updates.available.lock().unwrap() = found;
    }
    reply(&app)
}

/// "Download & install": downloads the update the last check found (or checks
/// again), with progress in `update_status`. Ends in `ready` or `error`.
#[tauri::command]
pub async fn download_update(app: AppHandle) -> StatusReply {
    let updates = app.state::<Updates>();
    if updates.ready.lock().unwrap().is_some() {
        return reply(&app);
    }
    let Some(_busy) = claim(&updates) else {
        return reply(&app);
    };
    let found = updates.available.lock().unwrap().take();
    let update = match found {
        Some(update) => Some(update),
        None => find(&app).await.ok().flatten(),
    };
    if let Some(update) = update {
        let _ = fetch(&app, update).await;
    }
    reply(&app)
}

/// "Restart now": installs the downloaded update and relaunches.
#[tauri::command]
pub fn restart_to_update(app: AppHandle) -> Result<(), String> {
    install_and_restart(&app)
}

/// Background checks: shortly after launch, then every few hours.
pub fn start(app: &AppHandle) {
    if std::env::var(BACKGROUND_CHECKS_ENV).is_ok_and(|value| value == "0") {
        log(app, "background update checks are off");
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(FIRST_CHECK_DELAY).await;
        loop {
            check(app.clone(), false).await;
            tokio::time::sleep(CHECK_EVERY).await;
        }
    });
}

/// On quit: installs an update the user postponed. Runs after the host stopped.
pub fn install_on_exit(app: &AppHandle) {
    let Some((update, bytes)) = app.state::<Updates>().ready.lock().unwrap().take() else {
        return;
    };
    if let Err(error) = update.install(bytes) {
        log(app, &format!("update install on quit failed: {error}"));
    }
}
