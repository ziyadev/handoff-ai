//! Files agents present in the thread: "Open with default app" and "Show in
//! folder" (Finder, Explorer, the desktop's file manager) for the web app's
//! `open_path` / `reveal_path` (apps/web/src/lib/local-files.ts).
//!
//! Only paths inside the roots the local runtime allows (the agents'
//! sandboxes, the copies it keeps of files presented from them and the
//! folders registered in Handoff, which it writes to
//! `<data dir>/file-roots.json`, packages/runtime/src/local/files.ts) are
//! opened, after resolving symlinks, so a link out of a root is refused.
//! Credential folders never are, inside a root or not.

use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager};

/// Written by the runtime: `{ "roots": [...], "registered": [...] }`.
const ROOTS_FILE: &str = "file-roots.json";

/// Folders that hold logins and keys (the runtime's list).
const SECRET_SEGMENTS: &[&str] = &[
    ".ssh",
    ".gnupg",
    ".aws",
    ".claude",
    ".codex",
    ".copilot",
    ".config",
    ".docker",
    ".kube",
    ".netrc",
    ".git-credentials",
    ".npmrc",
    ".env",
];

/// The allowed roots, resolved (missing ones dropped).
fn allowed_roots(app: &AppHandle) -> Result<Vec<PathBuf>, String> {
    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?;
    Ok(roots_in(&data_dir))
}

fn roots_in(data_dir: &Path) -> Vec<PathBuf> {
    let Ok(text) = std::fs::read_to_string(data_dir.join(ROOTS_FILE)) else {
        return Vec::new();
    };
    let Ok(value) = serde_json::from_str::<serde_json::Value>(&text) else {
        return Vec::new();
    };
    value
        .get("roots")
        .and_then(serde_json::Value::as_array)
        .map(|roots| {
            roots
                .iter()
                .filter_map(serde_json::Value::as_str)
                .filter_map(|root| std::fs::canonicalize(root).ok())
                .collect()
        })
        .unwrap_or_default()
}

fn has_secret_segment(path: &Path) -> bool {
    path.components().any(|component| {
        let segment = component.as_os_str().to_string_lossy().to_lowercase();
        SECRET_SEGMENTS.contains(&segment.as_str())
    })
}

/// The real path of `raw` when it exists inside one of `roots`.
fn allowed_path(raw: &str, roots: &[PathBuf]) -> Result<PathBuf, String> {
    let given = Path::new(raw);
    if !given.is_absolute() {
        return Err("Use the file's full path.".into());
    }
    let real = std::fs::canonicalize(given)
        .map_err(|_| format!("{raw} isn't on this computer anymore."))?;
    if has_secret_segment(&real) || !roots.iter().any(|root| real.starts_with(root)) {
        return Err("Handoff only opens files in your folders and agent workspaces.".into());
    }
    Ok(real)
}

/// Opens a presented file (or folder) with the computer's default app.
#[tauri::command]
pub fn open_path(app: AppHandle, path: String) -> Result<(), String> {
    let real = allowed_path(&path, &allowed_roots(&app)?)?;
    tauri_plugin_opener::open_path(real.to_string_lossy().to_string(), None::<&str>)
        .map_err(|error| error.to_string())
}

/// Shows a presented file selected in its folder (Finder, Explorer, ...).
#[tauri::command]
pub fn reveal_path(app: AppHandle, path: String) -> Result<(), String> {
    let real = allowed_path(&path, &allowed_roots(&app)?)?;
    tauri_plugin_opener::reveal_item_in_dir(real).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("handoff-files-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::canonicalize(dir).unwrap()
    }

    #[test]
    fn only_paths_inside_the_roots() {
        let base = scratch("roots");
        let data = base.join("data");
        let sandboxes = data.join("sandboxes");
        let outside = base.join("outside");
        std::fs::create_dir_all(sandboxes.join("run").join(".claude")).unwrap();
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(sandboxes.join("run").join("a.png"), "png").unwrap();
        std::fs::write(sandboxes.join("run").join(".claude").join("c.json"), "{}").unwrap();
        std::fs::write(outside.join("secret.txt"), "secret").unwrap();
        std::fs::write(
            data.join(ROOTS_FILE),
            serde_json::json!({ "roots": [sandboxes.to_string_lossy()] }).to_string(),
        )
        .unwrap();
        let roots = roots_in(&data);
        assert_eq!(roots, vec![sandboxes.clone()]);

        let inside = sandboxes.join("run").join("a.png");
        assert_eq!(
            allowed_path(&inside.to_string_lossy(), &roots).unwrap(),
            inside
        );
        assert!(allowed_path(&outside.join("secret.txt").to_string_lossy(), &roots).is_err());
        assert!(allowed_path(
            &sandboxes
                .join("run")
                .join(".claude")
                .join("c.json")
                .to_string_lossy(),
            &roots
        )
        .is_err());
        assert!(allowed_path(
            &sandboxes.join("run").join("gone.png").to_string_lossy(),
            &roots
        )
        .is_err());
        assert!(allowed_path("relative/a.png", &roots).is_err());
        #[cfg(unix)]
        {
            let link = sandboxes.join("run").join("escape.txt");
            std::os::unix::fs::symlink(outside.join("secret.txt"), &link).unwrap();
            assert!(allowed_path(&link.to_string_lossy(), &roots).is_err());
        }
        let _ = std::fs::remove_dir_all(&base);
    }
}
