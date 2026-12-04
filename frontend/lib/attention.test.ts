import { beforeEach, describe, expect, it, vi } from "vitest";

const show = vi.fn(async () => {});
const unminimize = vi.fn(async () => {});
const setFocus = vi.fn(async () => {});

vi.mock("@tauri-apps/api/window", () => ({
    getCurrentWindow: () => ({ show, unminimize, setFocus }),
}));

beforeEach(() => {
    show.mockReset().mockResolvedValue(undefined);
    unminimize.mockReset().mockResolvedValue(undefined);
    setFocus.mockReset().mockResolvedValue(undefined);
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
});

describe("approval attention", () => {
    it("brings the window to front in show → unminimize → focus order", async () => {
        const { raiseWindow } = await import("./attention.ts");
        await raiseWindow();
        expect(show).toHaveBeenCalledTimes(1);
        expect(unminimize).toHaveBeenCalledTimes(1);
        expect(setFocus).toHaveBeenCalledTimes(1);
        expect(show.mock.invocationCallOrder[0]).toBeLessThan(unminimize.mock.invocationCallOrder[0]);
        expect(unminimize.mock.invocationCallOrder[0]).toBeLessThan(setFocus.mock.invocationCallOrder[0]);
    });

    it("coalesces repeated proposals for the same tab", async () => {
        const flush = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); };
        const { notifyApproval, resetAttentionCooldown } = await import("./attention.ts");
        const { toasts, dismiss } = await import("./stores/toast.svelte.ts");
        resetAttentionCooldown();
        for (const t of toasts()) dismiss(t.id);

        notifyApproval("tab-a", "cmd one");
        notifyApproval("tab-a", "cmd two");
        expect(toasts()).toHaveLength(1);
        await flush();
        expect(setFocus).toHaveBeenCalledTimes(1);

        // A different tab is a separate notification.
        notifyApproval("tab-b", "cmd three");
        expect(toasts()).toHaveLength(2);

        // After the cooldown the same tab can notify again.
        vi.advanceTimersByTime(1500);
        notifyApproval("tab-a", "cmd four");
        expect(toasts()).toHaveLength(3);
    });

    it("keeps working when the host has no native window", async () => {
        setFocus.mockRejectedValueOnce(new Error("no window"));
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const { raiseWindow } = await import("./attention.ts");
        await expect(raiseWindow()).resolves.toBeUndefined();
        expect(warn).toHaveBeenCalled();
        warn.mockRestore();
    });
});
