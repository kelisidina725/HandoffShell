import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, tick, unmount } from "svelte";
import AppearanceSettings from "./AppearanceSettings.svelte";
import * as layout from "../stores/layout.svelte.ts";
import * as runtime from "../stores/runtime.svelte.ts";
import { setLocale } from "../i18n/index.svelte.ts";

const invokeMock = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));

let component: ReturnType<typeof mount> | undefined;
let stopViewport: (() => void) | undefined;

async function settle() {
    for (let i = 0; i < 6; i += 1) {
        flushSync();
        await Promise.resolve();
    }
    flushSync();
    await tick();
    flushSync();
}

/** The switch inside the card whose copy mentions `label`. */
function switchNear(label: string): HTMLInputElement | undefined {
    const row = [...document.querySelectorAll(".toggle-row")].find((el) =>
        el.textContent?.includes(label),
    );
    return row?.querySelector<HTMLInputElement>('input[type="checkbox"]') ?? undefined;
}

beforeEach(async () => {
    invokeMock.mockReset().mockImplementation(async (command: string) => {
        if (command === "get_runtime_capabilities") {
            return {
                ...runtime.capabilities(),
                // The host reports a notification area, so the switch exists.
                backgroundWindow: true,
                terminalPolicy: {
                    imageStorageLimitMb: 128,
                    imagePixelLimit: 16_000_000,
                    outputBacklogLimitBytes: 8_000_000,
                    gpuRenderDefault: false,
                },
            };
        }
        // The stored choice from a previous session.
        if (command === "get_setting") return "background";
        return command === "list_fonts" ? [] : null;
    });
    await runtime.load();
    setLocale("en");
    window.innerWidth = 900;
    stopViewport = layout.observeViewport();
});

afterEach(async () => {
    if (component) await unmount(component);
    component = undefined;
    stopViewport?.();
    stopViewport = undefined;
    document.body.innerHTML = "";
});

describe("close-to-background switch", () => {
    it("reflects the stored choice and saves a new one", async () => {
        const target = document.createElement("div");
        document.body.append(target);
        component = mount(AppearanceSettings, { target });
        await settle();

        const toggle = switchNear("Keep running after closing the window");
        expect(toggle).toBeDefined();
        expect(toggle!.checked).toBe(true);

        toggle!.click();
        await settle();

        expect(invokeMock).toHaveBeenCalledWith("set_close_behavior", { background: false });
    });
});
