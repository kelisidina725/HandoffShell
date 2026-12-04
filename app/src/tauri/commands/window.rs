use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, State};
use uuid::Uuid;

use crate::error::{AppError, AppResult};
use crate::platform::window::{open_app_window, AppWindowPurpose};
use rssh_core::state::AppState;

/// Settings key holding what the window's close button does.
pub const CLOSE_SETTING: &str = "close_action";
const CLOSE_BACKGROUND: &str = "background";
const CLOSE_ASK: &str = "ask";

/// How long the frontend may sit on a close request before the next one is
/// treated as "the UI is stuck, just quit". Without this a hung webview would
/// leave a window nobody can close.
const ANSWER_GRACE: Duration = Duration::from_millis(2500);

/// Close policy, kept in memory so the close path never waits on the database.
///
/// `asked_at` records an unanswered "what should I do?" prompt; see
/// [`CloseBehavior::answer_overdue`].
pub struct CloseBehavior {
    background: AtomicBool,
    asked_at: Mutex<Option<Instant>>,
}

impl CloseBehavior {
    pub fn new(background: bool) -> Self {
        Self {
            background: AtomicBool::new(background),
            asked_at: Mutex::new(None),
        }
    }

    /// True when closing should hide the window instead of destroying it.
    pub fn background(&self) -> bool {
        self.background.load(Ordering::Relaxed)
    }

    pub fn set_background(&self, value: bool) {
        self.background.store(value, Ordering::Relaxed);
    }

    /// Record that we just asked the frontend, and report whether the previous
    /// question was still unanswered after the grace period.
    pub fn note_ask(&self) -> bool {
        let mut slot = self.asked_at.lock().unwrap_or_else(|e| e.into_inner());
        let overdue = slot.map(|at| at.elapsed() > ANSWER_GRACE).unwrap_or(false);
        *slot = Some(Instant::now());
        overdue
    }

    /// The frontend answered (or dismissed) the prompt.
    pub fn clear_ask(&self) {
        let mut slot = self.asked_at.lock().unwrap_or_else(|e| e.into_inner());
        *slot = None;
    }
}

/// Apply host title policy to the invoking window only.
#[tauri::command]
pub async fn set_app_window_title(window: tauri::Window, title: String) -> AppResult<()> {
    crate::platform::window::set_app_window_title(&window, &title).map_err(|error| {
        AppError::other(
            "window_title_failed",
            serde_json::json!({ "err": error.to_string() }),
        )
    })
}

/// Encode the frontend clone payload as a JavaScript string literal.
///
/// The frontend reads `window.__rssh_clone` as a string and parses it once
/// during startup, so the JSON payload must remain quoted in the script.
fn clone_init_script(clone: &str) -> AppResult<String> {
    let json_literal = serde_json::to_string(clone).map_err(|e| {
        AppError::other(
            "window_clone_encode_failed",
            serde_json::json!({ "err": e.to_string() }),
        )
    })?;
    Ok(format!("window.__rssh_clone = {};", json_literal))
}

/// Open a new in-process Tauri window with a clone payload.
///
/// The new window boots the same frontend; `AppShell` reads
/// `window.__rssh_clone` on mount and auto-creates the cloned tab. Windows
/// share `AppState` (sessions, DB, PTY registry) via `Arc<Mutex<..>>`, so
/// spawning a new window is cheap and does not fork the backend.
///
/// MUST stay `async`: on Windows, `WebviewWindowBuilder::build()` deadlocks
/// when called from a synchronous command because WebView2 needs the main
/// thread's message loop to create the webview controller. Async commands run
/// off the main event-loop thread, so the build completes.
#[tauri::command]
pub async fn open_tab_in_new_window(app: AppHandle, clone: String) -> AppResult<()> {
    let init_script = clone_init_script(&clone)?;
    let label = format!("rssh-{}", Uuid::new_v4().simple());
    open_app_window(&app, &label, "RSSH", &init_script, AppWindowPurpose::Tab)
        .await
        .map_err(|e| {
            AppError::other(
                "window_open_failed",
                serde_json::json!({ "err": e.to_string() }),
            )
        })?;
    Ok(())
}

/// Persist the close choice and apply it to this run, so the very next click on
/// the X button honours it without a restart.
#[tauri::command]
pub async fn set_close_behavior(
    state: State<'_, Arc<AppState>>,
    behavior: State<'_, CloseBehavior>,
    background: bool,
) -> AppResult<()> {
    let value = if background {
        CLOSE_BACKGROUND
    } else {
        CLOSE_ASK
    };
    let runtime = tauri::async_runtime::handle();
    let _guard = runtime.inner().enter();
    rssh_core::commands::settings::set_setting(
        state.inner().as_ref(),
        CLOSE_SETTING.to_string(),
        value.to_string(),
    )?;
    behavior.set_background(background);
    Ok(())
}

/// Hide the main window instead of closing it: ssh sessions, port forwards and
/// the MCP bridge all keep running because nothing is torn down.
///
/// The tray icon is created first. If that fails (no notification area) the
/// window stays visible — a hidden app with no way back would be a trap.
#[tauri::command]
pub async fn hide_window_to_background(
    app: AppHandle,
    window: tauri::Window,
    labels: crate::tauri_host::tray::Labels,
) -> AppResult<()> {
    if let Some(cache) = app.try_state::<crate::tauri_host::tray::LabelCache>() {
        cache.set(labels.clone());
    }
    crate::tauri_host::tray::ensure(&app, &labels).map_err(|err| {
        AppError::other("window_background_failed", serde_json::json!({ "err": err }))
    })?;
    window.hide().map_err(|err| {
        AppError::other("window_background_failed", serde_json::json!({ "err": err.to_string() }))
    })
}

/// Cache the tray wording for this run. The close handler runs on the native
/// event loop, which cannot ask the frontend what language it is showing, so the
/// frontend pushes its strings at startup and again whenever the locale changes.
#[tauri::command]
pub fn set_tray_labels(
    cache: State<'_, crate::tauri_host::tray::LabelCache>,
    labels: crate::tauri_host::tray::Labels,
) {
    cache.set(labels);
}

/// Quit for real. Distinct from closing the window, whose handler may divert to
/// the background — "退出" must never bounce back into a hidden window.
#[tauri::command]
pub async fn quit_app(app: AppHandle) {
    app.exit(0);
}

/// Tell the close path its question was answered, so the next close asks again
/// instead of being mistaken for a stuck frontend.
#[tauri::command]
pub fn close_request_handled(behavior: State<'_, CloseBehavior>) {
    behavior.clear_ask();
}

#[cfg(all(test, any(windows, macos, linux)))]
mod tests {
    use super::*;

    #[test]
    fn close_behavior_remembers_the_background_choice() {
        let behavior = CloseBehavior::new(false);
        assert!(!behavior.background());
        behavior.set_background(true);
        assert!(behavior.background());
    }

    #[test]
    fn an_answered_prompt_does_not_count_as_overdue() {
        let behavior = CloseBehavior::new(false);
        // First question, then an immediate second click: still inside the
        // grace period, so neither is mistaken for a stuck frontend.
        assert!(!behavior.note_ask());
        assert!(!behavior.note_ask());
        // The dialog answering clears the record; the next close asks cleanly.
        behavior.clear_ask();
        assert!(!behavior.note_ask());
    }

    #[test]
    fn clone_payload_becomes_quoted_init_script() {
        let clone = r#"{"type":"ssh","label":"prod"}"#;
        let script = clone_init_script(clone).unwrap();
        assert_eq!(
            script,
            r#"window.__rssh_clone = "{\"type\":\"ssh\",\"label\":\"prod\"}";"#
        );
    }

    #[test]
    fn clone_payload_escapes_script_sensitive_text() {
        let clone = "{\"label\":\"line\nquote \\\"\"}";
        let script = clone_init_script(clone).unwrap();
        let literal = script
            .strip_prefix("window.__rssh_clone = ")
            .and_then(|value| value.strip_suffix(';'))
            .unwrap();
        assert_eq!(serde_json::from_str::<String>(literal).unwrap(), clone);
    }
}
