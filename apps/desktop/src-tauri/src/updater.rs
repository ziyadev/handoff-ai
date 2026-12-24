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

use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_updater::{Update, UpdaterExt};

/// Let the host start before the first check.
const FIRST_CHECK_DELAY: Duration = Duration::from_secs(20);
const CHECK_EVERY: Duration = Duration::from_secs(4 * 60 * 60);

#[derive(Default)]
pub struct Updates {
    /// A downloaded update waiting for a restart or for the app to quit.
    ready: Mutex<Option<(Update, Vec<u8>)>>,
    /// One check or download at a time.
    busy: AtomicBool,
    /// The restart question is open.
    asking: AtomicBool,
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

fn install_and_restart(app: &AppHandle) {
    let Some((update, bytes)) = app.state::<Updates>().ready.lock().unwrap().take() else {
        return;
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
                install_and_restart(&handle);
            }
        });
}

/// Checks for a newer release and downloads it. `manual` (tray menu) also
/// reports "up to date" and errors; the background check stays quiet.
pub async fn check(app: AppHandle, manual: bool) {
    let updates = app.state::<Updates>();
    if updates.ready.lock().unwrap().is_some() {
        ask_to_restart(&app);
        return;
    }
    if updates.busy.swap(true, Ordering::SeqCst) {
        return;
    }
    let result = download(&app).await;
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
            log(&app, &format!("update check failed: {error}"));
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

async fn download(app: &AppHandle) -> Result<bool, String> {
    let current = app.package_info().version.to_string();
    let updater = app.updater().map_err(|error| error.to_string())?;
    let Some(update) = updater.check().await.map_err(|error| error.to_string())? else {
        log(app, &format!("checked: {current} is the latest version"));
        return Ok(false);
    };
    log(
        app,
        &format!("downloading {} (installed {current})", update.version),
    );
    let bytes = update
        .download(|_, _| {}, || {})
        .await
        .map_err(|error| error.to_string())?;
    log(
        app,
        &format!("downloaded {}, waiting for a restart", update.version),
    );
    *app.state::<Updates>().ready.lock().unwrap() = Some((update, bytes));
    Ok(true)
}

/// Background checks: shortly after launch, then every few hours.
pub fn start(app: &AppHandle) {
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
