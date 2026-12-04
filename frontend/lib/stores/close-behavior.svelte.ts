/**
 * What the window's X button does.
 *
 * `ask` (the default) hands the decision to a small dialog every time; the
 * dialog can remember "keep running in the background", which is stored in the
 * settings table so the next launch starts in that mode.
 *
 * The native side keeps its own copy of the flag (see `CloseBehavior` in Rust)
 * so the close path never waits on the database — every write here goes through
 * one command that updates both.
 */
import { invoke } from "@tauri-apps/api/core";
import { t } from "../i18n/index.svelte.ts";

const SETTING_KEY = "close_action";
const BACKGROUND = "background";

let _background = $state(false);
let _loaded = false;

/** True when closing the window hides it instead of exiting. */
export function backgroundOnClose(): boolean {
  return _background;
}

/** Read the persisted choice once. Browser/IDE hosts have no settings table. */
export async function loadCloseBehavior(): Promise<boolean> {
  if (_loaded) return _background;
  _loaded = true;
  try {
    const value = await invoke<string | null>("get_setting", { key: SETTING_KEY });
    _background = value === BACKGROUND;
  } catch {
    // Non-Tauri host: keep the default (ask) rather than failing startup.
  }
  return _background;
}

/** Persist the choice and apply it immediately — no restart needed. */
export async function setBackgroundOnClose(on: boolean): Promise<void> {
  _background = on;
  _loaded = true;
  await invoke("set_close_behavior", { background: on });
}

export type CloseChoice = "quit" | "background" | "cancel";

/**
 * Apply what the user picked in the close dialog.
 *
 * The outstanding-prompt marker is cleared first, so the next close asks again
 * instead of looking like a frontend that never answered.
 */
export async function resolveClose(choice: CloseChoice, remember = false): Promise<void> {
  await invoke("close_request_handled");
  if (choice === "cancel") return;
  if (choice === "quit") {
    await invoke("quit_app");
    return;
  }
  if (remember) await setBackgroundOnClose(true);
  await invoke("hide_window_to_background", { labels: trayLabels() });
}

/** Tray wording follows the UI language; the native side cannot know it. */
function trayLabels(): { open: string; quit: string; tooltip: string } {
  return {
    open: t("tray.open"),
    quit: t("tray.quit"),
    tooltip: t("tray.tooltip"),
  };
}

/**
 * Hand the tray wording to the native side.
 *
 * The close handler runs on the native event loop, so it cannot ask the
 * frontend what language is on screen — it reads this cached copy. Pushed at
 * startup and again after a language change.
 */
export async function pushTrayLabels(): Promise<void> {
  try {
    await invoke("set_tray_labels", { labels: trayLabels() });
  } catch {
    // Non-Tauri host: no tray to label.
  }
}
