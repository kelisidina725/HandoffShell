//! Notification-area entry point for "keep running after close".
//!
//! The icon is created on demand — someone who always quits never sees it — and
//! only on hosts where the OS gives us a notification area. Its labels come from
//! the frontend, which is the only side that knows the UI language: the dialog
//! path passes them along, and the native close path reads the cached copy
//! pushed at startup, so the menu always matches whatever the window speaks.

use std::sync::Mutex;

/// Menu wording supplied by the frontend. Missing fields keep the English
/// fallback rather than leaving an empty menu item.
#[derive(Clone, serde::Deserialize)]
#[serde(default)]
pub struct Labels {
    pub open: String,
    pub quit: String,
    pub tooltip: String,
}

impl Default for Labels {
    fn default() -> Self {
        Self {
            open: "Open RSSH".to_string(),
            quit: "Quit RSSH".to_string(),
            tooltip: "RSSH is running in the background".to_string(),
        }
    }
}

/// Last labels the frontend pushed. The close handler runs on the native event
/// loop with no frontend call to piggyback on, so it reads this.
#[derive(Default)]
pub struct LabelCache(Mutex<Option<Labels>>);

impl LabelCache {
    pub fn set(&self, labels: Labels) {
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) = Some(labels);
    }

    pub fn get(&self) -> Labels {
        self.0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
            .unwrap_or_default()
    }
}

#[cfg(any(windows, macos))]
mod supported {
    use super::Labels;
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
    use tauri::Manager;

    const TRAY_ID: &str = "rssh-tray";
    const OPEN_ID: &str = "rssh-tray-open";
    const QUIT_ID: &str = "rssh-tray-quit";

    /// Bring the main window back from the notification area.
    pub fn show_main(app: &tauri::AppHandle) {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    }

    pub fn ensure(app: &tauri::AppHandle, labels: &Labels) -> Result<(), String> {
        let open = MenuItem::with_id(app, OPEN_ID, &labels.open, true, None::<&str>)
            .map_err(|e| e.to_string())?;
        let quit = MenuItem::with_id(app, QUIT_ID, &labels.quit, true, None::<&str>)
            .map_err(|e| e.to_string())?;
        let menu = Menu::with_items(app, &[&open, &quit]).map_err(|e| e.to_string())?;

        if let Some(tray) = app.tray_by_id(TRAY_ID) {
            // Survives from an earlier hide: refresh the wording instead of
            // stacking a second icon.
            let _ = tray.set_menu(Some(menu));
            let _ = tray.set_tooltip(Some(labels.tooltip.as_str()));
            return Ok(());
        }

        let mut builder = TrayIconBuilder::with_id(TRAY_ID)
            .menu(&menu)
            // Left click restores; the menu is on right click.
            .show_menu_on_left_click(false)
            .tooltip(labels.tooltip.as_str())
            .on_menu_event(|app, event| match event.id.as_ref() {
                OPEN_ID => show_main(app),
                QUIT_ID => app.exit(0),
                _ => {}
            })
            .on_tray_icon_event(|tray, event| {
                if let TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                } = event
                {
                    show_main(tray.app_handle());
                }
            });
        match app.default_window_icon() {
            Some(icon) => builder = builder.icon(icon.clone()),
            // A tray with no image is an invisible tray — say so instead of
            // hiding the window behind an icon nobody can see.
            None => return Err("the app has no window icon to put in the tray".into()),
        }
        builder.build(app).map_err(|e| e.to_string())?;
        Ok(())
    }
}

#[cfg(not(any(windows, macos)))]
mod supported {
    use super::Labels;

    /// No notification area here: the frontend hides the option entirely (it
    /// reads the `backgroundWindow` capability). A refusal keeps the window on
    /// screen rather than stranding the app somewhere unreachable.
    pub fn ensure(_app: &tauri::AppHandle, _labels: &Labels) -> Result<(), String> {
        Err("this platform has no notification area".into())
    }
}

pub use supported::ensure;
