use crate::cli::CliStatus;
use tauri::AppHandle;

// Both commands shell out (the CLI's `version` probe, file copies during
// install) and wait for the child process. Tauri runs *synchronous* commands on
// the main thread, so doing that work inline freezes the whole window until the
// binary starts — which is what "opening the CLI settings page lags" actually
// is. Push the work onto a blocking pool thread and await it instead.

#[tauri::command]
pub async fn cli_status(app: AppHandle) -> Result<CliStatus, String> {
    tauri::async_runtime::spawn_blocking(move || crate::cli::cli_status(app))
        .await
        .map_err(|error| format!("cli status task failed: {error}"))
}

#[tauri::command]
pub async fn cli_install(app: AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || crate::cli::cli_install(app))
        .await
        .map_err(|error| format!("cli install task failed: {error}"))?
        .map_err(|error| error.to_string())
}
