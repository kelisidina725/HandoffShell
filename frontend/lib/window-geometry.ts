import {
  availableMonitors,
  currentMonitor,
  getCurrentWindow,
  LogicalSize,
  PhysicalPosition,
  PhysicalSize,
  type Monitor,
} from "@tauri-apps/api/window";

/**
 * Window placement: size, position, and remembering where the operator left it.
 *
 * The window is created hidden, so this runs before it is ever seen — a size
 * that does not fit the monitor (DPI scale included) would otherwise show up as
 * a window that opens larger than the screen.
 *
 * Saved rectangles are re-validated on every start: a monitor that has since
 * been unplugged must not strand the window off-screen, and a size remembered
 * from a bigger display is clamped back into the current one.
 */

// v2: the first key was written while the window default was a fixed
// 1280x840 logical, so every record it holds is that default rather than a
// deliberate choice — ignoring them lets the computed size take effect once.
const KEY = "window-geometry-v2";
const SAVE_DELAY_MS = 500;

/** First run: about two thirds of the screen, never a wall of pixels. */
const WIDTH_RATIO = 0.68;
const HEIGHT_RATIO = 0.74;
/** Must match `minWidth` / `minHeight` in tauri.conf.json. */
const MIN_WIDTH = 960;
const MIN_HEIGHT = 620;
const MAX_WIDTH = 1400;
const MAX_HEIGHT = 920;

/** Below this the frame is probably mid-animation or a transient state. */
const MIN_TRACKED_WIDTH = 320;
const MIN_TRACKED_HEIGHT = 240;
/** How much of the window must stay visible for a saved spot to be reused. */
const MIN_VISIBLE_WIDTH = 240;
const MIN_VISIBLE_HEIGHT = 120;

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), Math.max(low, high));
}

function isRect(value: unknown): value is Rect {
  if (!value || typeof value !== "object") return false;
  const rect = value as Record<string, unknown>;
  return ["x", "y", "width", "height"].every(
    (key) => typeof rect[key] === "number" && Number.isFinite(rect[key] as number),
  );
}

function read(): Rect | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isRect(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function visibleWidth(rect: Rect, monitor: Monitor): number {
  return Math.min(rect.x + rect.width, monitor.position.x + monitor.size.width)
    - Math.max(rect.x, monitor.position.x);
}

function visibleHeight(rect: Rect, monitor: Monitor): number {
  return Math.min(rect.y + rect.height, monitor.position.y + monitor.size.height)
    - Math.max(rect.y, monitor.position.y);
}

function overlap(rect: Rect, monitor: Monitor): number {
  return Math.max(0, visibleWidth(rect, monitor)) * Math.max(0, visibleHeight(rect, monitor));
}

/** True when enough of the rectangle still falls on a connected monitor. */
export function landsOnMonitor(rect: Rect, monitors: Monitor[]): boolean {
  return monitors.some(
    (monitor) =>
      visibleWidth(rect, monitor) >= MIN_VISIBLE_WIDTH
      && visibleHeight(rect, monitor) >= MIN_VISIBLE_HEIGHT,
  );
}

/** Shrink and slide a remembered rectangle until it sits inside one monitor. */
export function fitInto(rect: Rect, monitors: Monitor[]): Rect {
  const host = monitors.reduce(
    (best, monitor) => (overlap(rect, monitor) > overlap(rect, best) ? monitor : best),
    monitors[0],
  );
  const width = Math.min(rect.width, host.size.width);
  const height = Math.min(rect.height, host.size.height);
  return {
    x: clamp(rect.x, host.position.x, host.position.x + host.size.width - width),
    y: clamp(rect.y, host.position.y, host.position.y + host.size.height - height),
    width,
    height,
  };
}

/** Two thirds of the monitor in logical units, so a 150% display is not filled. */
export function defaultSize(monitor: Monitor): { width: number; height: number } {
  const scale = monitor.scaleFactor || 1;
  const width = monitor.size.width / scale;
  const height = monitor.size.height / scale;
  return {
    width: Math.round(clamp(width * WIDTH_RATIO, MIN_WIDTH, MAX_WIDTH)),
    height: Math.round(clamp(height * HEIGHT_RATIO, MIN_HEIGHT, MAX_HEIGHT)),
  };
}

function hosted(): boolean {
  // Off-Tauri the app is embedded in an IDE tool window or a browser tab: the
  // window belongs to the host, and every window-plugin call would be noise.
  return !(window as unknown as { __RSSH_IPC_SHIM__?: boolean }).__RSSH_IPC_SHIM__;
}

/** Place the window, then reveal it. The caller owns nothing else. */
export async function applyWindowGeometry(): Promise<void> {
  if (!hosted()) return;

  const win = getCurrentWindow();
  try {
    const monitors = await availableMonitors();
    const saved = read();
    if (saved && monitors.length && landsOnMonitor(saved, monitors)) {
      const rect = fitInto(saved, monitors);
      await win.setSize(new PhysicalSize(rect.width, rect.height));
      await win.setPosition(new PhysicalPosition(rect.x, rect.y));
    } else {
      if (saved) localStorage.removeItem(KEY); // The screen it lived on is gone.
      const monitor = await currentMonitor();
      if (monitor) {
        const size = defaultSize(monitor);
        await win.setSize(new LogicalSize(size.width, size.height));
      }
      await win.center();
    }
  } catch (error) {
    console.warn("[window] placing the window failed", error);
  } finally {
    // Whatever happened above, an invisible window would be a locked door.
    try {
      await win.show();
    } catch (error) {
      console.warn("[window] show failed", error);
    }
  }
}

/** Persist size and position whenever they settle after a move or resize. */
export async function trackWindowGeometry(): Promise<() => void> {
  if (!hosted()) return () => {};

  const win = getCurrentWindow();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  async function save(): Promise<void> {
    if (stopped) return;
    try {
      const [position, size] = await Promise.all([win.outerPosition(), win.outerSize()]);
      if (size.width < MIN_TRACKED_WIDTH || size.height < MIN_TRACKED_HEIGHT) return;
      const rect: Rect = {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
      };
      localStorage.setItem(KEY, JSON.stringify(rect));
    } catch {
      // Window already closing; nothing to record.
    }
  }

  function schedule(): void {
    clearTimeout(timer);
    timer = setTimeout(() => void save(), SAVE_DELAY_MS);
  }

  const unlisten = await Promise.all([win.onMoved(schedule), win.onResized(schedule)]);
  return () => {
    stopped = true;
    clearTimeout(timer);
    for (const stop of unlisten) stop();
  };
}
