import { beforeEach, describe, expect, it, vi } from "vitest";

// Stub before the module under test loads — same trap as the panel-state test.
const storage = new Map<string, string>();
(globalThis as Record<string, unknown>).localStorage = {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => void storage.set(k, String(v)),
  removeItem: (k: string) => void storage.delete(k),
  clear: () => storage.clear(),
};

const panel = await import("./bottom-panel.svelte.ts");

beforeEach(() => {
  storage.clear();
});

describe("open flags", () => {
  it("keeps one expanded tab per pane", () => {
    panel.openPanel("pane-a", "snippets");
    panel.openPanel("pane-b", "files");
    expect(panel.tabFor("pane-a")).toBe("snippets");
    expect(panel.tabFor("pane-b")).toBe("files");
    expect(panel.tabFor("pane-c")).toBeNull();
  });

  it("collapses on the same tab and switches on a different one", () => {
    panel.togglePanel("pane", "snippets");
    expect(panel.tabFor("pane")).toBe("snippets");
    panel.togglePanel("pane", "forwards");
    expect(panel.tabFor("pane")).toBe("forwards");
    panel.togglePanel("pane", "forwards");
    expect(panel.tabFor("pane")).toBeNull();
    expect(panel.isOpen("pane")).toBe(false);
  });

  it("drops only the closed pane", () => {
    panel.openPanel("pane-a", "snippets");
    panel.openPanel("pane-b", "forwards");
    panel.clearTab("pane-a");
    expect(panel.isOpen("pane-a")).toBe(false);
    expect(panel.tabFor("pane-b")).toBe("forwards");
  });
});

describe("height", () => {
  it("clamps below the minimum and above the maximum", () => {
    panel.setHeight(panel.BOTTOM_PANEL_MIN_HEIGHT - 60);
    expect(panel.height()).toBe(panel.BOTTOM_PANEL_MIN_HEIGHT);
    panel.setHeight(panel.BOTTOM_PANEL_MAX_HEIGHT + 500);
    expect(panel.height()).toBe(panel.BOTTOM_PANEL_MAX_HEIGHT);
    panel.setHeight(320.6);
    expect(panel.height()).toBe(321);
  });

  it("persists the committed height for the next session", () => {
    panel.setHeight(340);
    panel.commitHeight();
    expect(storage.get("bottom-panel-height")).toBe("340");
  });

  it("falls back to the default when storage holds garbage", async () => {
    storage.set("bottom-panel-height", "not-a-number");
    vi.resetModules();
    const reloaded = await import("./bottom-panel.svelte.ts");
    expect(reloaded.height()).toBe(260);
  });
});
