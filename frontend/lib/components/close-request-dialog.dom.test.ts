import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, tick, unmount } from "svelte";
import CloseRequestDialog from "./CloseRequestDialog.svelte";
import { setLocale } from "../i18n/index.svelte.ts";

const f = vi.hoisted(() => ({ invoke: vi.fn(), toastError: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: f.invoke }));
vi.mock("../stores/toast.svelte.ts", () => ({
    toast: { error: f.toastError, success: vi.fn(), info: vi.fn() },
}));

let component: ReturnType<typeof mount> | undefined;
let onDone: ReturnType<typeof vi.fn>;

async function settle() {
    // The handler chains two or three awaits; drain microtasks until it lands.
    for (let i = 0; i < 6; i += 1) {
        flushSync();
        await Promise.resolve();
    }
    flushSync();
    await tick();
    flushSync();
}

async function render(canBackground = true) {
    const target = document.createElement("div");
    document.body.append(target);
    onDone = vi.fn();
    component = mount(CloseRequestDialog, { target, props: { onDone, canBackground } });
    await settle();
    return target;
}

function button(label: string): HTMLButtonElement | undefined {
    return [...document.querySelectorAll<HTMLButtonElement>("button")].find(
        (el) => el.textContent?.trim() === label,
    );
}

/** Command names in the order they were invoked. */
function calls(): string[] {
    return f.invoke.mock.calls.map(([command]) => String(command));
}

function argsOf(command: string): unknown {
    const call = f.invoke.mock.calls.find(([name]) => name === command);
    return call?.[1];
}

beforeEach(() => {
    f.invoke.mockReset().mockResolvedValue(null);
    f.toastError.mockReset();
    setLocale("en");
});

afterEach(async () => {
    if (component) await unmount(component);
    component = undefined;
    document.body.innerHTML = "";
});

describe("close request dialog", () => {
    it("offers quit, background and cancel", async () => {
        await render();
        expect(document.querySelector("#close-request-title")?.textContent).toContain("Close RSSH?");
        expect(button("Quit")).toBeDefined();
        expect(button("Keep in background")).toBeDefined();
        expect(button("Cancel")).toBeDefined();
    });

    it("hides instead of quitting when the window goes to the background", async () => {
        await render();
        button("Keep in background")!.click();
        await settle();

        expect(calls()).toEqual(["close_request_handled", "hide_window_to_background"]);
        // Labels travel with the request: only the frontend knows the locale.
        expect(argsOf("hide_window_to_background")).toEqual({
            labels: {
                open: "Open RSSH",
                quit: "Quit RSSH",
                tooltip: "RSSH is running in the background",
            },
        });
        expect(onDone).toHaveBeenCalledOnce();
    });

    it("persists the choice only when the checkbox is ticked", async () => {
        await render();
        document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
        flushSync();
        button("Keep in background")!.click();
        await settle();

        expect(argsOf("set_close_behavior")).toEqual({ background: true });
        expect(calls()).toEqual([
            "close_request_handled",
            "set_close_behavior",
            "hide_window_to_background",
        ]);
    });

    it("quits for real without hiding anything", async () => {
        await render();
        button("Quit")!.click();
        await settle();

        expect(calls()).toEqual(["close_request_handled", "quit_app"]);
        expect(onDone).toHaveBeenCalledOnce();
    });

    it("cancelling only clears the outstanding prompt", async () => {
        await render();
        button("Cancel")!.click();
        await settle();

        expect(calls()).toEqual(["close_request_handled"]);
        expect(onDone).toHaveBeenCalledOnce();
    });

    it("hides the background option when the host has no notification area", async () => {
        await render(false);
        expect(button("Keep in background")).toBeUndefined();
        expect(document.querySelector('input[type="checkbox"]')).toBeNull();
        expect(button("Quit")).toBeDefined();
    });

    it("surfaces a refused hide instead of closing silently", async () => {
        f.invoke.mockImplementation(async (command: string) => {
            if (command === "hide_window_to_background") throw new Error("no tray");
            return null;
        });
        await render();
        button("Keep in background")!.click();
        await settle();

        expect(f.toastError).toHaveBeenCalledOnce();
        expect(onDone).toHaveBeenCalledOnce();
    });
});
