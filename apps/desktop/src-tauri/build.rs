/// App commands (`#[tauri::command]` in src/). Listing them makes Tauri check
/// each call against the capabilities: the loading page gets the host ones
/// (capabilities/default.json), the web app the update ones
/// (capabilities/app-updates.json), the quick prompt its own
/// (capabilities/quick-prompt.json).
const COMMANDS: &[&str] = &[
    "host_state",
    "restart_host",
    "open_logs",
    "update_status",
    "check_for_updates",
    "download_update",
    "restart_to_update",
    "quick_prompt_hide",
    "quick_prompt_dispatch",
    "quick_prompt_ready",
];

fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)),
    )
    .expect("failed to run the Tauri build script");
}
