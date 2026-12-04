import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const f = vi.hoisted(() => ({
  monitors: vi.fn(),
  current: vi.fn(),
  setSize: vi.fn(async () => {}),
  setPosition: vi.fn(async () => {}),
  center: vi.fn(async () => {}),
  show: vi.fn(async () => {}),
  outerPosition: vi.fn(async () => ({ x: 0, y: 0 })),
  outerSize: vi.fn(async () => ({ width: 1280, height: 840 })),
  onMoved: vi.fn(async () => () => {}),
  onResized: vi.fn(async () => () => {}),
}));

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    setSize: f.setSize,
    setPosition: f.setPosition,
    center: f.center,
    show: f.show,
    outerPosition: f.outerPosition,
    outerSize: f.outerSize,
    onMoved: f.onMoved,
    onResized: f.onResized,
  }),
  availableMonitors: f.monitors,
  currentMonitor: f.current,
  PhysicalPosition: class { constructor(public x: number, public y: number) {} },
  PhysicalSize: class { constructor(public width: number, public height: number) {} },
  LogicalSize: class { constructor(public width: number, public height: number) {} },
}));

const { applyWindowGeometry, defaultSize, fitInto, landsOnMonitor, trackWindowGeometry } =
  await import("./window-geometry");

/** 1920x1080 at 125% — the logical screen is 1536x864, not 1920x1080. */
const scaled = {
  name: "scaled",
  position: { x: 0, y: 0 },
  size: { width: 1920, height: 1080 },
  scaleFactor: 1.25,
};
const secondary = {
  name: "secondary",
  position: { x: 1920, y: 0 },
  size: { width: 1920, height: 1080 },
  scaleFactor: 1,
};

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  delete (window as unknown as { __RSSH_IPC_SHIM__?: boolean }).__RSSH_IPC_SHIM__;
  f.monitors.mockResolvedValue([scaled, secondary]);
  f.current.mockResolvedValue(scaled);
});
afterEach(() => {
  localStorage.clear();
});

describe("window geometry", () => {
  it("sizes the first run by the logical screen, not the physical pixels", () => {
    // 1536x864 logical -> ~1044x639 logical; the old fixed 1280x840 filled it.
    expect(defaultSize(scaled)).toEqual({ width: 1044, height: 639 });
  });

  it("never opens larger than the minimum on a small screen", () => {
    const tiny = { ...scaled, size: { width: 1366, height: 768 }, scaleFactor: 1 };
    expect(defaultSize(tiny)).toEqual({ width: 960, height: 620 });
  });

  it("accepts a rectangle that still straddles a connected monitor", () => {
    expect(landsOnMonitor({ x: 100, y: 80, width: 1280, height: 840 }, [scaled, secondary])).toBe(true);
    expect(landsOnMonitor({ x: 2100, y: 100, width: 1280, height: 840 }, [scaled, secondary])).toBe(true);
  });

  it("rejects a rectangle left behind by a monitor that is gone", () => {
    expect(landsOnMonitor({ x: 4000, y: 0, width: 1280, height: 840 }, [scaled])).toBe(false);
    expect(landsOnMonitor({ x: -1200, y: 0, width: 1280, height: 840 }, [scaled])).toBe(false);
  });

  it("shrinks a size remembered from a bigger screen and keeps it inside", () => {
    const fitted = fitInto({ x: 1700, y: 900, width: 2400, height: 1600 }, [scaled, secondary]);
    // It mostly overlapped the secondary monitor (x 1920..3840).
    expect(fitted).toEqual({ x: 1920, y: 0, width: 1920, height: 1080 });
  });

  it("reopens at the remembered size and position", async () => {
    localStorage.setItem("window-geometry-v2", JSON.stringify({ x: 100, y: 90, width: 1200, height: 800 }));
    await applyWindowGeometry();
    expect(f.setSize).toHaveBeenCalledWith({ width: 1200, height: 800 });
    expect(f.setPosition).toHaveBeenCalledWith({ x: 100, y: 90 });
    expect(f.center).not.toHaveBeenCalled();
    expect(f.show).toHaveBeenCalled();
  });

  it("centres at the computed size when nothing was saved", async () => {
    await applyWindowGeometry();
    expect(f.setSize).toHaveBeenCalledWith({ width: 1044, height: 639 });
    expect(f.center).toHaveBeenCalled();
    expect(f.show).toHaveBeenCalled();
  });

  it("drops a saved spot that no longer lands on any monitor", async () => {
    localStorage.setItem("window-geometry-v2", JSON.stringify({ x: 5000, y: 0, width: 1280, height: 840 }));
    await applyWindowGeometry();
    expect(f.setPosition).not.toHaveBeenCalled();
    expect(f.center).toHaveBeenCalled();
    expect(localStorage.getItem("window-geometry-v2")).toBeNull();
  });

  it("still reveals the window when placing it fails", async () => {
    f.monitors.mockRejectedValue(new Error("no window"));
    await applyWindowGeometry();
    expect(f.show).toHaveBeenCalled();
  });

  it("records the window after a move settles", async () => {
    vi.useFakeTimers();
    f.outerPosition.mockResolvedValue({ x: 300, y: 200 });
    f.outerSize.mockResolvedValue({ width: 1500, height: 950 });
    const stop = await trackWindowGeometry();
    // The module hands onMoved its own debounce; call it the way the plugin would.
    const schedule = f.onMoved.mock.calls[0][0] as () => void;
    schedule();
    await vi.advanceTimersByTimeAsync(600);
    vi.useRealTimers();
    stop();
    expect(JSON.parse(localStorage.getItem("window-geometry-v2")!)).toEqual({
      x: 300, y: 200, width: 1500, height: 950,
    });
  });

  it("stays out of the way when the app is hosted inside an IDE", async () => {
    (window as unknown as { __RSSH_IPC_SHIM__?: boolean }).__RSSH_IPC_SHIM__ = true;
    localStorage.setItem("window-geometry-v2", JSON.stringify({ x: 2100, y: 120, width: 1400, height: 900 }));
    await applyWindowGeometry();
    const stop = await trackWindowGeometry();
    stop();
    expect(f.setSize).not.toHaveBeenCalled();
    expect(f.show).not.toHaveBeenCalled();
    expect(f.onMoved).not.toHaveBeenCalled();
  });
});
