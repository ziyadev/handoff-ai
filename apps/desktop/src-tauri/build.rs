/// App commands (`#[tauri::command]` in src/). Listing them makes Tauri check
/// each call against the capabilities: the splash gets the host ones
/// (capabilities/default.json), the onboarding window its own
/// (capabilities/onboarding.json), the web app the update ones
/// (capabilities/app-updates.json), the quick prompt its own
/// (capabilities/quick-prompt.json), the main window open / reveal for
/// presented files (capabilities/presented-files.json), and the actions of
/// the buttons agents put under messages (capabilities/ui-actions.json).
const COMMANDS: &[&str] = &[
    "host_state",
    "restart_host",
    "open_logs",
    "update_status",
    "check_for_updates",
    "restart_to_update",
    "update_presence",
    "install_update_while_away",
    "install_update_when_quiet",
    "quick_prompt_hide",
    "quick_prompt_dispatch",
    "finish_onboarding",
    "onboarding_window_ready",
    "quick_prompt_ready",
    "open_path",
    "reveal_path",
    "open_url",
];

fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)),
    )
    .expect("failed to run the Tauri build script");
}
