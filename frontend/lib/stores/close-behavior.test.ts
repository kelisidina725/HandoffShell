import { beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "../i18n/index.svelte.ts";
import * as closeBehavior from "./close-behavior.svelte.ts";

const f = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: f.invoke }));

beforeEach(() => {
    f.invoke.mockReset().mockResolvedValue(null);
    setLocale("en");
});

describe("tray labels", () => {
    it("pushes the wording of the language on screen", async () => {
        setLocale("zh");
        await closeBehavior.pushTrayLabels();

        expect(f.invoke).toHaveBeenCalledWith("set_tray_labels", {
            labels: {
                open: "打开 RSSH",
                quit: "退出 RSSH",
                tooltip: "RSSH 正在后台运行",
            },
        });
    });

    it("stays quiet on a host without a tray", async () => {
        f.invoke.mockRejectedValue(new Error("no tray"));
        await expect(closeBehavior.pushTrayLabels()).resolves.toBeUndefined();
    });
});
