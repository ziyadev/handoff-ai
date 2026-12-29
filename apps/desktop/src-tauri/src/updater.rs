//! Auto-update. Checks the latest GitHub release (`latest.json`, written by
//! .github/workflows/desktop-release.yml) a few seconds after launch, every
//! 10 minutes and when the window comes back after a while
//! (update_schedule.rs), downloads a newer version in the background at the
//! lowest CPU and disk priority (low_priority.rs; the updater checks its
//! signature) and keeps it on disk. Nothing pops up: the sidebar shows
//! "Update ready" with Restart to update.
//!
//! Nobody asked: it installs on its own only while the person is away from
//! the computer (10+ minutes without input anywhere, nothing fullscreen in
//! front, presence.rs) and no agent is working
//! (apps/web/src/components/sidebar/app-update.tsx). Otherwise it waits for
//! the app to quit, or the next launch before anything starts. Installing
//! is silent (Windows: the installer's quiet mode, no window), and a window
//! that wasn't in front comes back in the tray, so nothing takes the focus.
//! An install that would ask for an administrator's permission (an MSI or
//! all-users install) never runs unattended: it waits for the next launch,
//! and the sidebar card says so.
//!
//! The whole app is replaced (binary, icon, web app, host and backend); the
//! host pushes the new Convex functions to the existing database on the
//! next start.

use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_updater::{Update, Updater, UpdaterBuilder, UpdaterExt};

use crate::low_priority;
use crate::presence::{self, PresenceReply};
use crate::update_schedule::{self, Schedule};

/// How often the background loop looks at the schedule.
const TICK: Duration = Duration::from_secs(5);
/// On launch with a downloaded update: how long to wait for the server to
/// confirm it is still the newest before starting the old version.
const LAUNCH_CHECK_TIMEOUT: Duration = Duration::from_secs(10);
/// Set to `0` to skip the background checks (the window smoke test: a real
/// release on GitHub must not start a download mid-test). The page and the
/// tray menu still check.
const BACKGROUND_CHECKS_ENV: &str = "HANDOFF_BACKGROUND_UPDATE_CHECKS";
/// Debug builds and `e2e-updates` test builds only (the updater e2e
/// scripts): another `latest.json` and the key its packages are signed
/// with. Release builds ignore both.
#[cfg(any(debug_assertions, feature = "e2e-updates"))]
const TEST_ENDPOINT_ENV: &str = "HANDOFF_UPDATE_ENDPOINT";
#[cfg(any(debug_assertions, feature = "e2e-updates"))]
const TEST_PUBKEY_ENV: &str = "HANDOFF_UPDATE_PUBKEY";
/// Debug builds only: a file that "Restart to update" writes the version to
/// instead of installing anything.
#[cfg(debug_assertions)]
const TEST_INSTALL_ENV: &str = "HANDOFF_UPDATE_FAKE_INSTALL";
/// `<app data>/updates/`: the downloaded package and its version.
const PENDING_DIR: &str = "updates";
const PENDING_BYTES: &str = "pending.bin";
const PENDING_INFO: &str = "pending.json";
const BACKGROUND_MARKER: &str = "relaunch-in-background";

/// What the sidebar and Settings > About & updates show (`update_status`).
/// The background check, the tray menu and the page all move this one
/// state, so a download started by one is seen (and never repeated) by the
/// others.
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
    Downloading {
        version: String,
        downloaded: u64,
        total: Option<u64>,
    },
    /// Downloaded and verified: installs on "Restart to update", while the
    /// person is away, when the app quits or on the next launch.
    Ready {
        version: String,
        notes: Option<String>,
        /// Installing asks for an administrator's permission (an MSI or
        /// all-users install): it never installs unattended, only on
        /// Restart to update or at the next launch.
        needs_permission: bool,
    },
    Error {
        message: String,
    },
    /// Installed from a Linux package (.deb, .rpm): releases only carry an
    /// AppImage to update from, so new versions come from the download page.
    Unsupported,
}

/// The newest release the server announced (even when it is the installed
/// one): its notes are "What's new".
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Release {
    version: String,
    notes: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusReply {
    current_version: String,
    status: Status,
    /// Last check that reached the server (unix ms).
    checked_at: Option<u64>,
    /// After failed checks: when the next one runs (unix ms).
    retry_at: Option<u64>,
    latest: Option<Release>,
}

/// The downloaded package on disk, for the next launch.
#[derive(Serialize, Deserialize)]
struct Pending {
    version: String,
}

pub struct Updates {
    /// A downloaded update waiting for a restart or for the app to quit.
    ready: Mutex<Option<(Update, Vec<u8>)>>,
    status: Mutex<Status>,
    schedule: Mutex<Schedule>,
    checked_at: Mutex<Option<u64>>,
    latest: Mutex<Option<Release>>,
    /// One check or download at a time.
    busy: AtomicBool,
    /// Installing here asks for an administrator's permission (worked out
    /// once).
    needs_permission: OnceLock<bool>,
}

impl Default for Updates {
    fn default() -> Self {
        Self {
            ready: Mutex::new(None),
            status: Mutex::new(Status::Idle),
            schedule: Mutex::new(Schedule::new(now_ms())),
            checked_at: Mutex::new(None),
            latest: Mutex::new(None),
            busy: AtomicBool::new(false),
            needs_permission: OnceLock::new(),
        }
    }
}

/// Who asked for a check: the tray menu reports "up to date" and errors in
/// a dialog; the page and the background loop show them in the app.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Trigger {
    Background,
    Page,
    Tray,
}

/// Whether this copy can replace itself: everything but a Linux package
/// install (the release's Linux update is an AppImage).
fn self_update_supported() -> bool {
    use tauri::utils::config::BundleType;
    !matches!(
        tauri::utils::platform::bundle_type(),
        Some(BundleType::Deb | BundleType::Rpm | BundleType::Pacman)
    )
}

/// Whether replacing the installed app asks for an administrator's
/// permission: a UAC prompt (Windows) or a password prompt (macOS) that
/// switches the screen and minimizes a fullscreen game. An MSI install is
/// always per-machine; otherwise the install folder isn't writable (Program
/// Files, a shared /Applications).
pub fn needs_permission_for(is_msi: bool, location_writable: Option<bool>) -> bool {
    is_msi || location_writable == Some(false)
}

/// The folder the updater replaces files in: the executable's folder
/// (Windows), the folder holding Handoff.app (macOS), the AppImage's folder
/// (Linux).
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn app_bundle_parent(exe: &std::path::Path) -> Option<PathBuf> {
    // Handoff.app/Contents/MacOS/handoff-desktop
    exe.ancestors().nth(4).map(std::path::Path::to_path_buf)
}

fn install_location() -> Option<PathBuf> {
    #[cfg(target_os = "macos")]
    {
        std::env::current_exe()
            .ok()
            .and_then(|exe| app_bundle_parent(&exe))
    }
    #[cfg(windows)]
    {
        std::env::current_exe()
            .ok()
            .and_then(|exe| exe.parent().map(std::path::Path::to_path_buf))
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::env::var_os("APPIMAGE")
            .map(PathBuf::from)
            .and_then(|image| image.parent().map(std::path::Path::to_path_buf))
    }
}

/// Can this user create a file in `dir` (without asking for permission)?
fn dir_writable(dir: &std::path::Path) -> bool {
    let probe = dir.join(format!(".handoff-write-check-{}", std::process::id()));
    let created = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&probe)
        .is_ok();
    if created {
        let _ = std::fs::remove_file(&probe);
    }
    created
}

fn is_msi_install() -> bool {
    #[cfg(windows)]
    {
        use tauri::utils::config::BundleType;
        matches!(tauri::utils::platform::bundle_type(), Some(BundleType::Msi))
    }
    #[cfg(not(windows))]
    {
        false
    }
}

fn needs_permission(app: &AppHandle) -> bool {
    *app.state::<Updates>().needs_permission.get_or_init(|| {
        if fake_install().is_some() {
            return false;
        }
        needs_permission_for(
            is_msi_install(),
            install_location().map(|dir| dir_writable(&dir)),
        )
    })
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| {
            u64::try_from(elapsed.as_millis()).unwrap_or(u64::MAX)
        })
}

fn set_status(app: &AppHandle, status: Status) {
    *app.state::<Updates>().status.lock().unwrap() = status;
}

fn ready_version(app: &AppHandle) -> Option<String> {
    app.state::<Updates>()
        .ready
        .lock()
        .unwrap()
        .as_ref()
        .map(|(update, _)| update.version.clone())
}

fn reply(app: &AppHandle) -> StatusReply {
    let updates = app.state::<Updates>();
    let schedule = updates.schedule.lock().unwrap().clone();
    let status = updates.status.lock().unwrap().clone();
    let checked_at = *updates.checked_at.lock().unwrap();
    let latest = updates.latest.lock().unwrap().clone();
    StatusReply {
        current_version: app.package_info().version.to_string(),
        status,
        checked_at,
        retry_at: (schedule.failures() > 0).then(|| schedule.next_at()),
        latest,
    }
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
        let _ = writeln!(file, "[{}] {line}", now_ms() / 1000);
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

#[cfg(any(debug_assertions, feature = "e2e-updates"))]
fn test_overrides(builder: UpdaterBuilder) -> Result<UpdaterBuilder, String> {
    let mut builder = builder;
    if let Ok(endpoint) = std::env::var(TEST_ENDPOINT_ENV) {
        let url = endpoint.parse().map_err(|error| format!("{error}"))?;
        builder = builder
            .endpoints(vec![url])
            .map_err(|error| error.to_string())?;
    }
    if let Ok(pubkey) = std::env::var(TEST_PUBKEY_ENV) {
        builder = builder.pubkey(pubkey);
    }
    Ok(builder)
}

#[cfg(not(any(debug_assertions, feature = "e2e-updates")))]
#[allow(clippy::unnecessary_wraps)]
fn test_overrides(builder: UpdaterBuilder) -> Result<UpdaterBuilder, String> {
    Ok(builder)
}

/// Debug builds with `HANDOFF_UPDATE_FAKE_INSTALL`: where "installing"
/// writes the version instead.
#[cfg(debug_assertions)]
fn fake_install() -> Option<PathBuf> {
    std::env::var_os(TEST_INSTALL_ENV).map(PathBuf::from)
}

#[cfg(not(debug_assertions))]
fn fake_install() -> Option<PathBuf> {
    None
}

/// The updater, remembering the newest release the server announces (its
/// notes are "What's new" even when it is the installed version).
fn updater(app: &AppHandle) -> Result<Updater, String> {
    let handle = app.clone();
    let builder = app
        .updater_builder()
        .version_comparator(move |current, remote| {
            *handle.state::<Updates>().latest.lock().unwrap() = Some(Release {
                version: remote.version.to_string(),
                notes: remote.notes.clone(),
            });
            update_schedule::is_newer(&current, &remote.version)
        });
    test_overrides(builder)?
        .build()
        .map_err(|error| error.to_string())
}

// ---- the package on disk ---------------------------------------------------

fn pending_dir(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_data_dir()
        .ok()
        .map(|dir| dir.join(PENDING_DIR))
}

/// Keeps the downloaded package for the next launch. The version file is
/// written last: without it the bytes are an unfinished copy.
fn save_pending(app: &AppHandle, version: &str, bytes: &[u8]) -> Result<(), String> {
    let dir = pending_dir(app).ok_or("no app data folder")?;
    clear_pending(app);
    std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    low_priority::write_throttled(&dir.join(PENDING_BYTES), bytes)
        .map_err(|error| error.to_string())?;
    let info = serde_json::to_vec(&Pending {
        version: version.to_owned(),
    })
    .map_err(|error| error.to_string())?;
    std::fs::write(dir.join(PENDING_INFO), info).map_err(|error| error.to_string())
}

fn read_pending(app: &AppHandle) -> Option<Pending> {
    let dir = pending_dir(app)?;
    let info = std::fs::read(dir.join(PENDING_INFO)).ok()?;
    serde_json::from_slice(&info).ok()
}

fn clear_pending(app: &AppHandle) {
    if let Some(dir) = pending_dir(app) {
        let _ = std::fs::remove_file(dir.join(PENDING_INFO));
        let _ = std::fs::remove_file(dir.join(PENDING_BYTES));
    }
}

// ---- installing ------------------------------------------------------------

/// The main window is on screen and in front. Anything else (in the tray,
/// minimized, behind a game) comes back in the tray after an update, so the
/// new version never takes the focus from what the person is doing.
fn main_window_in_front(app: &AppHandle) -> bool {
    app.get_webview_window("main").is_some_and(|window| {
        window.is_visible().unwrap_or(false) && window.is_focused().unwrap_or(false)
    })
}

/// Starts the app again. `in_background`: the window wasn't in front, so
/// the new version starts in the tray (a marker file the next launch reads,
/// so it also works when the Windows installer starts the app). Opening it
/// from the tray shows the screen it was on (the web app saved it).
fn relaunch(app: &AppHandle, in_background: bool) -> ! {
    if in_background {
        mark_background(app);
    }
    app.restart()
}

fn mark_background(app: &AppHandle) {
    if let Some(dir) = pending_dir(app) {
        let _ = std::fs::create_dir_all(&dir);
        let _ = std::fs::write(dir.join(BACKGROUND_MARKER), b"");
    }
}

/// On launch: an update restart left the app in the tray. Read once.
pub fn note_background_relaunch(app: &AppHandle) {
    let Some(marker) = pending_dir(app).map(|dir| dir.join(BACKGROUND_MARKER)) else {
        return;
    };
    let relaunched = std::fs::remove_file(marker).is_ok();
    crate::tray::set_relaunched_in_background(relaunched);
}

fn install_and_restart(app: &AppHandle) -> Result<(), String> {
    if let Some(marker) = fake_install() {
        let version = ready_version(app).ok_or("No downloaded update to install.")?;
        log(app, &format!("test: would install {version} and restart"));
        return std::fs::write(marker, version).map_err(|error| error.to_string());
    }
    let Some((update, bytes)) = app.state::<Updates>().ready.lock().unwrap().take() else {
        return Err("No downloaded update to install.".to_owned());
    };
    // Installed now: the next launch must not install the same file again.
    clear_pending(app);
    let in_background = !main_window_in_front(app);
    log(
        app,
        &format!("installing {} and restarting", update.version),
    );
    // The host and the Convex backend must be gone before their files are
    // replaced (Windows locks running executables).
    crate::stop_host(app);
    // Before installing: on Windows `install` starts the installer and
    // exits this process at once, and the installer starts the new version,
    // so a marker written after it (in `relaunch`) would never exist and
    // the new version would open its window over whatever is in front.
    if in_background {
        mark_background(app);
    }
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
    relaunch(app, in_background)
}

// ---- checking --------------------------------------------------------------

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

/// Downloads `update` and checks its signature on a thread of its own at
/// the lowest CPU and disk priority (progress in the status), so a game or
/// anything else running never feels it.
async fn download_low_priority(
    app: &AppHandle,
    update: &Update,
    version: String,
) -> Result<Vec<u8>, String> {
    let (done, result) = tokio::sync::oneshot::channel();
    let progress = app.clone();
    let update = update.clone();
    std::thread::Builder::new()
        .name("handoff-update-download".to_owned())
        .spawn(move || {
            low_priority::lower_current_thread();
            let mut downloaded: u64 = 0;
            let outcome = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .map_err(|error| error.to_string())
                .and_then(|runtime| {
                    // `download` checks the package's signature against the
                    // public key.
                    runtime
                        .block_on(update.download(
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
                        ))
                        .map_err(|error| error.to_string())
                });
            let _ = done.send(outcome);
        })
        .map_err(|error| error.to_string())?;
    result
        .await
        .map_err(|_| "the download stopped".to_owned())?
}

/// Downloads `update` (progress in the status), keeps it in memory and on
/// disk. A failed download leaves an earlier ready update in place.
async fn fetch(app: &AppHandle, update: Update) -> Result<(), String> {
    let version = update.version.clone();
    let earlier = app.state::<Updates>().status.lock().unwrap().clone();
    log(app, &format!("downloading {version}"));
    set_status(
        app,
        Status::Downloading {
            version: version.clone(),
            downloaded: 0,
            total: None,
        },
    );
    let result = download_low_priority(app, &update, version).await;
    let bytes = match result {
        Ok(bytes) => bytes,
        Err(error) => {
            let message = format!("Couldn't download the update: {error}");
            log(app, &message);
            if matches!(earlier, Status::Ready { .. }) {
                set_status(app, earlier);
            } else {
                set_status(
                    app,
                    Status::Error {
                        message: message.clone(),
                    },
                );
            }
            return Err(message);
        }
    };
    let saved = {
        let app = app.clone();
        let version = update.version.clone();
        let bytes = bytes.clone();
        tauri::async_runtime::spawn_blocking(move || {
            std::thread::Builder::new()
                .name("handoff-update-save".to_owned())
                .spawn(move || {
                    low_priority::lower_current_thread();
                    save_pending(&app, &version, &bytes)
                })
                .map_err(|error| error.to_string())?
                .join()
                .map_err(|_| "the copy on disk stopped".to_owned())?
        })
        .await
    };
    if let Ok(Err(error)) | Err(error) = saved.map_err(|error| error.to_string()) {
        // Still installs from memory; only the next-launch install is lost.
        log(app, &format!("couldn't keep the update on disk: {error}"));
    }
    log(
        app,
        &format!("downloaded {}, ready to install", update.version),
    );
    set_status(
        app,
        Status::Ready {
            version: update.version.clone(),
            notes: update.body.clone(),
            needs_permission: needs_permission(app),
        },
    );
    *app.state::<Updates>().ready.lock().unwrap() = Some((update, bytes));
    Ok(())
}

/// Checks for a newer release and downloads it. A newer release than the
/// one already downloaded replaces it.
pub async fn check(app: AppHandle, trigger: Trigger) {
    let updates = app.state::<Updates>();
    if !self_update_supported() {
        set_status(&app, Status::Unsupported);
        return;
    }
    let Some(_busy) = claim(&updates) else {
        return;
    };
    let ready = ready_version(&app);
    if ready.is_none() {
        set_status(&app, Status::Checking);
    }
    let result = async {
        updater(&app)?
            .check()
            .await
            .map_err(|error| error.to_string())
    }
    .await;
    let now = now_ms();
    updates
        .schedule
        .lock()
        .unwrap()
        .checked(now, result.is_ok());
    let current = app.package_info().version.to_string();
    match result {
        Ok(found) => {
            *updates.checked_at.lock().unwrap() = Some(now);
            match found {
                Some(update) if ready.as_deref() == Some(update.version.as_str()) => {
                    log(
                        &app,
                        &format!("checked: {} is still the newest", update.version),
                    );
                }
                Some(update) => {
                    log(
                        &app,
                        &format!(
                            "checked: {} is available (installed {current})",
                            update.version
                        ),
                    );
                    let _ = fetch(&app, update).await;
                }
                None => {
                    log(&app, &format!("checked: {current} is the latest version"));
                    if ready.is_none() {
                        set_status(&app, Status::UpToDate);
                    }
                }
            }
        }
        Err(error) => {
            log(&app, &format!("update check failed: {error}"));
            if ready.is_none() {
                set_status(
                    &app,
                    Status::Error {
                        message: format!("Couldn't check for updates: {error}"),
                    },
                );
            }
        }
    }
    if trigger == Trigger::Tray {
        tell_tray_result(&app);
    }
}

/// The tray's "Check for updates": a found update shows in the window's
/// sidebar; "up to date" and errors get a dialog.
fn tell_tray_result(app: &AppHandle) {
    let status = app.state::<Updates>().status.lock().unwrap().clone();
    match status {
        Status::Ready { .. } => crate::focus_main(app),
        Status::UpToDate => message(
            app,
            "No updates",
            &format!(
                "Handoff {} is the latest version.",
                app.package_info().version
            ),
            MessageDialogKind::Info,
        ),
        Status::Error { message: text } => message(
            app,
            "Update check failed",
            &text,
            MessageDialogKind::Warning,
        ),
        _ => {}
    }
}

/// The main window got or lost the focus (startup.rs).
pub fn focus_changed(app: &AppHandle, focused: bool) {
    app.state::<Updates>()
        .schedule
        .lock()
        .unwrap()
        .focus_changed(now_ms(), focused);
}

/// The installed version and the update state (polled by the web app).
#[tauri::command]
pub fn update_status(app: AppHandle) -> StatusReply {
    reply(&app)
}

/// "Check now": checks and, when there is a newer version, downloads it
/// (the page polls `update_status` for the progress meanwhile). While a
/// check already runs, returns its state at once.
#[tauri::command]
pub async fn check_for_updates(app: AppHandle) -> StatusReply {
    check(app.clone(), Trigger::Page).await;
    reply(&app)
}

/// "Restart to update" (the web app first waits for agents to finish):
/// installs the downloaded update and relaunches.
#[tauri::command]
pub fn restart_to_update(app: AppHandle) -> Result<(), String> {
    install_and_restart(&app)
}

/// Is the person at the computer, and is a game or fullscreen app in front
/// (presence.rs)? Polled by the web app while an update waits.
#[tauri::command]
pub async fn update_presence() -> PresenceReply {
    let presence = tauri::async_runtime::spawn_blocking(presence::current)
        .await
        .unwrap_or_default();
    PresenceReply {
        presence,
        away_ms: presence::away_ms(),
    }
}

/// Nobody asked: the web app found no agent working and nothing unsent.
/// Installs only if the person is still away and nothing fullscreen is in
/// front (checked again here, right before installing), and never when it
/// would ask for permission.
#[tauri::command]
pub async fn install_update_while_away(app: AppHandle) -> Result<(), String> {
    let now = tauri::async_runtime::spawn_blocking(presence::current)
        .await
        .unwrap_or_default();
    if let Err(hold) =
        presence::may_install_unattended(now, presence::away_ms(), needs_permission(&app))
    {
        log(
            &app,
            &format!("not installing on its own: {}", hold.reason()),
        );
        return Err(format!("Not now: {}.", hold.reason()));
    }
    install_and_restart(&app)
}

/// "Update when they finish", once the agents are done: installs only if
/// the person isn't using the computer right now and nothing fullscreen is
/// in front (checked here, right before installing). Otherwise it refuses
/// ("Not now: …") and the web app keeps waiting, or it installs on quit.
#[tauri::command]
pub async fn install_update_when_quiet(app: AppHandle) -> Result<(), String> {
    let now = tauri::async_runtime::spawn_blocking(presence::current)
        .await
        .unwrap_or_default();
    if let Err(hold) = presence::may_install_requested(now, needs_permission(&app)) {
        log(&app, &format!("update when they finish: waiting, {}", hold.reason()));
        return Err(format!("Not now: {}.", hold.reason()));
    }
    install_and_restart(&app)
}

/// Background checks on the schedule (update_schedule.rs).
pub fn start(app: &AppHandle) {
    if !self_update_supported() {
        set_status(app, Status::Unsupported);
        log(app, "installed from a Linux package: no self-update");
        return;
    }
    if std::env::var(BACKGROUND_CHECKS_ENV).is_ok_and(|value| value == "0") {
        log(app, "background update checks are off");
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(TICK).await;
            let due = app
                .state::<Updates>()
                .schedule
                .lock()
                .unwrap()
                .due(now_ms());
            if due {
                check(app.clone(), Trigger::Background).await;
            }
        }
    });
}

/// On quit: installs an update nobody restarted for. Runs after the host
/// stopped. Never relaunches: the person asked to quit.
pub fn install_on_exit(app: &AppHandle) {
    if fake_install().is_some() {
        return;
    }
    if needs_permission(app) {
        // It would ask for permission right as the person leaves: the copy
        // on disk installs at the next launch instead.
        log(app, "quit: the update needs permission, installing at the next launch");
        return;
    }
    let Some((update, bytes)) = app.state::<Updates>().ready.lock().unwrap().take() else {
        return;
    };
    clear_pending(app);
    log(app, &format!("installing {} on quit", update.version));
    if let Err(error) = update.restart_after_install(false).install(bytes) {
        log(app, &format!("update install on quit failed: {error}"));
    }
}

/// A package from an earlier run is waiting (the app was closed without
/// quitting it: a shutdown, a crash).
pub fn has_pending(app: &AppHandle) -> bool {
    self_update_supported() && fake_install().is_none() && read_pending(app).is_some()
}

/// On launch, before the host starts: installs the package an earlier run
/// downloaded, if the server still announces that version, and relaunches
/// into it. Returns when there was nothing (more) to install; an older,
/// already-installed or superseded package is deleted, and an offline
/// launch keeps it for the next one.
pub async fn install_pending_on_launch(app: &AppHandle) {
    let Some(pending) = read_pending(app) else {
        return;
    };
    if needs_permission(app) && crate::tray::started_in_background() {
        // Started at login or after an update, maybe with nobody watching:
        // no permission prompt. It installs when Handoff is opened.
        log(
            app,
            &format!("launch: {} needs permission, waiting for a launch someone sees", pending.version),
        );
        return;
    }
    let current = app.package_info().version.to_string();
    if !update_schedule::is_newer_str(&current, &pending.version) {
        clear_pending(app);
        return;
    }
    let checked = async {
        let updater = updater(app)?;
        tokio::time::timeout(LAUNCH_CHECK_TIMEOUT, updater.check())
            .await
            .map_err(|_| "timed out".to_owned())?
            .map_err(|error| error.to_string())
    }
    .await;
    let update = match checked {
        Ok(Some(update)) if update.version == pending.version => update,
        Ok(_) => {
            log(
                app,
                &format!(
                    "dropping the downloaded {}: no longer the newest",
                    pending.version
                ),
            );
            clear_pending(app);
            return;
        }
        Err(error) => {
            log(
                app,
                &format!("launch: couldn't confirm {}: {error}", pending.version),
            );
            return;
        }
    };
    let Some(bytes) = pending_dir(app).and_then(|dir| std::fs::read(dir.join(PENDING_BYTES)).ok())
    else {
        clear_pending(app);
        return;
    };
    clear_pending(app);
    log(
        app,
        &format!("launch: installing {} downloaded earlier", update.version),
    );
    // `install` checks the signature again: a damaged file is refused.
    let in_background = crate::tray::started_in_background();
    if in_background {
        mark_background(app);
    }
    match update.install(bytes) {
        Ok(()) => relaunch(app, in_background),
        Err(error) => log(app, &format!("launch install failed: {error}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_per_user_install_updates_without_asking() {
        assert!(!needs_permission_for(false, Some(true)));
        // Can't tell where it lives (a dev build): no prompt expected.
        assert!(!needs_permission_for(false, None));
    }

    #[test]
    fn msi_and_read_only_installs_need_permission() {
        assert!(needs_permission_for(true, Some(true)));
        assert!(needs_permission_for(false, Some(false)));
    }

    #[test]
    fn the_mac_app_is_replaced_in_its_folder() {
        let exe = std::path::Path::new("/Applications/Handoff.app/Contents/MacOS/handoff-desktop");
        assert_eq!(
            app_bundle_parent(exe).as_deref(),
            Some(std::path::Path::new("/Applications"))
        );
    }

    #[test]
    fn a_writable_folder_is_writable_and_left_clean() {
        let dir = std::env::temp_dir().join(format!("handoff-writable-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert!(dir_writable(&dir));
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);
        assert!(!dir_writable(&dir.join("missing")));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
