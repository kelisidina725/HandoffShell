/**
 * Terminal bottom panel — the quick-access bar that sits under the terminal
 * region: quick commands, port forwarding, files, processes and network.
 *
 * Same shape as the SFTP side panel: a per-tab open flag (which tab, if any,
 * is expanded for that terminal pane) plus one persisted panel height. Each
 * split pane owns its own flag, so switching panes never leaks the other
 * pane's expansion state.
 */

export type BottomPanelTab = "snippets" | "forwards" | "files" | "processes" | "network";

/** Panel body height in CSS pixels. */
const HEIGHT_STORAGE_KEY = "bottom-panel-height";
export const BOTTOM_PANEL_MIN_HEIGHT = 120;
export const BOTTOM_PANEL_MAX_HEIGHT = 900;
const BOTTOM_PANEL_DEFAULT_HEIGHT = 260;

const hasLocalStorage = typeof localStorage !== "undefined";

function clampHeight(value: number): number {
  if (!Number.isFinite(value)) return BOTTOM_PANEL_DEFAULT_HEIGHT;
  return Math.min(BOTTOM_PANEL_MAX_HEIGHT, Math.max(BOTTOM_PANEL_MIN_HEIGHT, Math.round(value)));
}

function readStoredHeight(): number {
  if (!hasLocalStorage) return BOTTOM_PANEL_DEFAULT_HEIGHT;
  try {
    const raw = localStorage.getItem(HEIGHT_STORAGE_KEY);
    if (raw === null) return BOTTOM_PANEL_DEFAULT_HEIGHT;
    return clampHeight(Number.parseInt(raw, 10));
  } catch {
    return BOTTOM_PANEL_DEFAULT_HEIGHT;
  }
}

let _openByTab = $state<Record<string, BottomPanelTab>>({});
let _height = $state<number>(readStoredHeight());

/** Expanded tab for this pane, or null when the panel is collapsed. */
export function tabFor(tabId: string): BottomPanelTab | null {
  return _openByTab[tabId] ?? null;
}

export function isOpen(tabId: string): boolean {
  return _openByTab[tabId] !== undefined;
}

export function openPanel(tabId: string, tab: BottomPanelTab): void {
  _openByTab[tabId] = tab;
}

/** Same tab again collapses; another tab switches in place. */
export function togglePanel(tabId: string, tab: BottomPanelTab): void {
  if (_openByTab[tabId] === tab) delete _openByTab[tabId];
  else _openByTab[tabId] = tab;
}

export function closePanel(tabId: string): void {
  delete _openByTab[tabId];
}

/** Tab closed: drop its expansion flag (height is global). */
export function clearTab(tabId: string): void {
  delete _openByTab[tabId];
}

export function height(): number {
  return _height;
}

export function setHeight(value: number): void {
  _height = clampHeight(value);
}

/** Persist the current height as the default for future sessions. */
export function commitHeight(): void {
  if (!hasLocalStorage) return;
  try {
    localStorage.setItem(HEIGHT_STORAGE_KEY, String(_height));
  } catch {
    // Storage unavailable (headless test host): stay in-memory.
  }
}
