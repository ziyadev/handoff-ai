//! Opt-in crash reports for panics in the shell.
//!
//! The panic hook writes a small JSON file to
//! `<data dir>/crash-reports/pending/` only when the person turned crash
//! reports on (`<data dir>/crash-reports.json` says `"enabled": true`, the
//! file the host writes from Settings). The file holds the panic's source
//! location and the app version, never the panic message (it can quote paths
//! or anything else). The host sends it through its allowlist scrubber, or
//! deletes it unread when reports are off (apps/desktop/host/src/crash-reports.ts).
//!
//! A panic in release builds aborts the process (`panic = "abort"`), so the
//! hook only writes a local file: the host, which outlives nothing but starts
//! with the next launch, does the sending.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

/// The host writes it; `enabled` is the switch.
pub const SETTINGS_FILE: &str = "crash-reports.json";
/// Under the data dir: where panic reports wait for the host.
pub const PENDING_DIR: [&str; 2] = ["crash-reports", "pending"];
/// A crash loop never fills the disk.
const MAX_PENDING: usize = 20;
/// The settings file is tiny; anything larger is not ours.
const MAX_SETTINGS_BYTES: u64 = 4096;

/// Whether the person turned crash reports on.
pub fn enabled(data_dir: &Path) -> bool {
    let file = data_dir.join(SETTINGS_FILE);
    let small = fs::metadata(&file)
        .map(|meta| meta.len() <= MAX_SETTINGS_BYTES)
        .unwrap_or(false);
    if !small {
        return false;
    }
    fs::read_to_string(&file)
        .ok()
        .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
        .and_then(|value| value.get("enabled").and_then(serde_json::Value::as_bool))
        .unwrap_or(false)
}

fn pending_dir(data_dir: &Path) -> PathBuf {
    PENDING_DIR
        .iter()
        .fold(data_dir.to_path_buf(), |dir, part| dir.join(part))
}

/// The report for a panic at `location` (file, line, column): no message.
pub fn report_json(version: &str, location: Option<(&str, u32, u32)>) -> serde_json::Value {
    let mut report = serde_json::json!({
        "source": "rust",
        "kind": "panic",
        "errorType": "panic",
        "appVersion": version,
    });
    if let Some((file, line, column)) = location {
        report["location"] = serde_json::json!({
            "file": file,
            "line": line,
            "column": column,
        });
    }
    report
}

/// Writes one report (whole, then renamed), unless MAX_PENDING already wait.
pub fn write_report(data_dir: &Path, report: &serde_json::Value) -> io::Result<Option<PathBuf>> {
    let dir = pending_dir(data_dir);
    fs::create_dir_all(&dir)?;
    let waiting = fs::read_dir(&dir)?
        .filter_map(Result::ok)
        .filter(|entry| entry.path().extension().is_some_and(|ext| ext == "json"))
        .count();
    if waiting >= MAX_PENDING {
        return Ok(None);
    }
    let millis = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis())
        .unwrap_or_default();
    let name = format!("rust-{millis}-{}", std::process::id());
    let temp = dir.join(format!("{name}.tmp"));
    let file = dir.join(format!("{name}.json"));
    fs::write(&temp, report.to_string())?;
    fs::rename(&temp, &file)?;
    Ok(Some(file))
}

/// Installs the panic hook, ahead of the default one (which still prints).
pub fn install(data_dir: PathBuf, version: String) {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        if enabled(&data_dir) {
            let location = info
                .location()
                .map(|location| (location.file(), location.line(), location.column()));
            // A report is never worth a second panic.
            let _ = write_report(&data_dir, &report_json(&version, location));
        }
        previous(info);
    }));
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "handoff-crash-{name}-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn pending(data_dir: &Path) -> Vec<PathBuf> {
        fs::read_dir(pending_dir(data_dir))
            .map(|entries| entries.filter_map(Result::ok).map(|entry| entry.path()).collect())
            .unwrap_or_default()
    }

    #[test]
    fn off_unless_the_settings_say_enabled() {
        let dir = temp_dir("settings");
        assert!(!enabled(&dir));
        fs::write(dir.join(SETTINGS_FILE), "{not json").unwrap();
        assert!(!enabled(&dir));
        fs::write(dir.join(SETTINGS_FILE), r#"{"enabled":false}"#).unwrap();
        assert!(!enabled(&dir));
        fs::write(dir.join(SETTINGS_FILE), r#"{"enabled":"yes"}"#).unwrap();
        assert!(!enabled(&dir));
        fs::write(dir.join(SETTINGS_FILE), r#"{"enabled":true,"installId":"x"}"#).unwrap();
        assert!(enabled(&dir));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn the_report_has_no_message() {
        let report = report_json("0.1.52", Some(("src/lib.rs", 10, 4)));
        let keys: Vec<&String> = report.as_object().unwrap().keys().collect();
        assert_eq!(keys.len(), 5);
        for key in ["source", "kind", "errorType", "appVersion", "location"] {
            assert!(report.get(key).is_some(), "{key}");
        }
        assert_eq!(report["location"]["file"], "src/lib.rs");
        assert!(report_json("0.1.52", None).get("location").is_none());
    }

    #[test]
    fn pending_reports_are_capped() {
        let dir = temp_dir("cap");
        let report = report_json("0.1.52", None);
        for _ in 0..MAX_PENDING + 5 {
            let _ = write_report(&dir, &report).unwrap();
            // Distinct file names (millisecond clock).
            std::thread::sleep(std::time::Duration::from_millis(2));
        }
        assert_eq!(pending(&dir).len(), MAX_PENDING);
        fs::remove_dir_all(dir).unwrap();
    }

    /// The desktop e2e (apps/desktop/e2e/crash-reports.ts) runs this with
    /// `HANDOFF_CRASH_E2E_DIR=<the host's data dir>`: a real panic through the
    /// real hook, whose file the running host then sends (or must not).
    #[test]
    #[ignore = "run by the desktop e2e"]
    fn e2e_panic_writes_a_report_when_enabled() {
        let dir = PathBuf::from(std::env::var("HANDOFF_CRASH_E2E_DIR").expect("HANDOFF_CRASH_E2E_DIR"));
        let before = pending(&dir).len();
        install(dir.clone(), "0.1.99".to_owned());
        let result = std::thread::spawn(|| {
            panic!("e2e panic reading /home/dana/private/notes.txt for dana@example.com");
        })
        .join();
        let _ = std::panic::take_hook();
        assert!(result.is_err());
        let expected = if enabled(&dir) { before + 1 } else { before };
        assert_eq!(pending(&dir).len(), expected);
        for file in pending(&dir) {
            let text = fs::read_to_string(file).unwrap();
            assert!(!text.contains("dana"), "{text}");
        }
    }

    #[test]
    fn a_panic_with_reports_on_leaves_a_file_without_its_message() {
        let dir = temp_dir("hook");
        fs::write(dir.join(SETTINGS_FILE), r#"{"enabled":true}"#).unwrap();
        let report = report_json("0.1.52", Some((file!(), line!(), column!())));
        let written = write_report(&dir, &report).unwrap().unwrap();
        let text = fs::read_to_string(written).unwrap();
        assert!(text.contains("src/crash.rs"), "{text}");
        assert!(!text.contains("message"));
        fs::remove_dir_all(dir).unwrap();
    }
}
