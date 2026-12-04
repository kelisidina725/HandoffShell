import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import BottomProcesses from "./BottomProcesses.svelte";
import BottomNetwork from "./BottomNetwork.svelte";
import * as app from "../stores/app.svelte.ts";
import { setLocale } from "../i18n/index.svelte.ts";

const execRemote = vi.hoisted(() => vi.fn());
const detectPlatform = vi.hoisted(() => vi.fn());
vi.mock("../remote/exec.ts", () => ({
    execRemote,
    detectPlatform,
    LISTING_TIMEOUT_MS: 20000,
}));

const PS_OUTPUT = [
    "    1 root      0.5  0.1  10:00 init /sbin/init splash",
    " 4242 www       12.5  3.0  01:02:03 nginx nginx: worker process",
].join("\n");

const SS_OUTPUT = [
    "@@rssh-tcp",
    'LISTEN 0 4096 0.0.0.0:22 0.0.0.0:* users:(("sshd",pid=812,fd=3))',
    "@@rssh-udp",
    "UNCONN 0 0 0.0.0.0:68 0.0.0.0:*",
    "@@rssh-est",
    'ESTAB 0 0 10.0.0.5:22 10.0.0.9:51514 users:(("sshd",pid=1200,fd=4))',
].join("\n");

let host: HTMLElement;
let component: ReturnType<typeof mount> | null = null;

function mountPanel(panel: typeof BottomProcesses) {
    component = mount(panel, { target: host, props: { tabId: "left" } });
    flushSync();
}

function rowTexts(selector: string): string[] {
    return [...host.querySelectorAll(selector)].map((node) => node.textContent?.trim() ?? "");
}

beforeEach(() => {
    setLocale("en");
    host = document.createElement("div");
    document.body.append(host);
    if (!app.tabs().some((tab) => tab.id === "left")) {
        app.addTab({ id: "left", type: "ssh", label: "Left", meta: {} });
    }
    app.registerSession({ tabId: "left", sessionId: "s1", type: "ssh" });
    execRemote.mockReset();
    detectPlatform.mockReset();
    detectPlatform.mockResolvedValue("linux");
    localStorage.removeItem("bottom-panel-proc-refresh");
});

afterEach(() => {
    if (component) unmount(component);
    component = null;
    host.remove();
});

describe("BottomProcesses", () => {
    it("renders the snapshot sorted by CPU descending", async () => {
        execRemote.mockResolvedValue({ stdout: PS_OUTPUT, stderr: "", exitCode: 0 });
        mountPanel(BottomProcesses);

        await vi.waitFor(() => expect(host.querySelectorAll("tbody tr")).toHaveLength(2));
        expect(rowTexts("tbody tr[data-pid] .name")).toEqual(["nginx", "init"]);
        expect(host.querySelector(".count")?.textContent).toBe("2 rows");
        expect(execRemote).toHaveBeenCalledWith("s1", expect.stringContaining("ps -eo"));
    });

    it("filters rows by command, user and pid", async () => {
        execRemote.mockResolvedValue({ stdout: PS_OUTPUT, stderr: "", exitCode: 0 });
        mountPanel(BottomProcesses);
        await vi.waitFor(() => expect(host.querySelectorAll("tbody tr")).toHaveLength(2));

        const search = host.querySelector<HTMLInputElement>(".search")!;
        search.value = "www";
        search.dispatchEvent(new Event("input"));
        flushSync();

        expect(host.querySelectorAll("tbody tr")).toHaveLength(1);
        expect(host.querySelector(".count")?.textContent).toBe("1 rows");
    });

    it("requires a second click before signalling, then reloads", async () => {
        execRemote.mockResolvedValue({ stdout: PS_OUTPUT, stderr: "", exitCode: 0 });
        mountPanel(BottomProcesses);
        await vi.waitFor(() => expect(host.querySelectorAll("tbody tr")).toHaveLength(2));

        const firstRow = host.querySelector<HTMLTableRowElement>("tbody tr[data-pid='4242']")!;
        firstRow.querySelector<HTMLButtonElement>("td.act button")!.click();
        flushSync();

        // Only the confirmation appeared; nothing was executed yet.
        expect(execRemote).toHaveBeenCalledTimes(1);
        const confirm = firstRow.querySelector<HTMLButtonElement>("td.act button")!;
        expect(confirm.textContent?.trim()).toBe("Confirm");

        execRemote.mockResolvedValue({ stdout: "", stderr: "", exitCode: 0 });
        confirm.click();
        await vi.waitFor(() =>
            expect(execRemote).toHaveBeenCalledWith("s1", "kill -TERM 4242"),
        );
    });

    it("escalates to SIGKILL from the same confirmation row", async () => {
        execRemote.mockResolvedValue({ stdout: PS_OUTPUT, stderr: "", exitCode: 0 });
        mountPanel(BottomProcesses);
        await vi.waitFor(() => expect(host.querySelectorAll("tbody tr")).toHaveLength(2));

        const row = host.querySelector<HTMLTableRowElement>("tbody tr[data-pid='4242']")!;
        row.querySelector<HTMLButtonElement>("td.act button")!.click();
        flushSync();

        const actions = [...row.querySelectorAll<HTMLButtonElement>("td.act button")];
        expect(actions.map((node) => node.textContent?.trim())).toEqual(["Confirm", "Force", "Cancel"]);

        execRemote.mockResolvedValue({ stdout: "", stderr: "", exitCode: 0 });
        actions[1].click();
        await vi.waitFor(() => expect(execRemote).toHaveBeenCalledWith("s1", "kill -KILL 4242"));
    });

    it("does not offer a force option where taskkill is already forced", async () => {
        detectPlatform.mockResolvedValue("windows");
        execRemote.mockResolvedValue({ stdout: PS_OUTPUT, stderr: "", exitCode: 0 });
        mountPanel(BottomProcesses);
        await vi.waitFor(() => expect(host.querySelectorAll("tbody tr")).toHaveLength(2));

        const row = host.querySelector<HTMLTableRowElement>("tbody tr[data-pid='4242']")!;
        row.querySelector<HTMLButtonElement>("td.act button")!.click();
        flushSync();

        const actions = [...row.querySelectorAll<HTMLButtonElement>("td.act button")];
        expect(actions.map((node) => node.textContent?.trim())).toEqual(["Confirm", "Cancel"]);
    });

    it("polls at the chosen cadence and stops when turned off", async () => {
        vi.useFakeTimers();
        try {
            execRemote.mockResolvedValue({ stdout: PS_OUTPUT, stderr: "", exitCode: 0 });
            mountPanel(BottomProcesses);
            await vi.advanceTimersByTimeAsync(0);
            flushSync();
            expect(execRemote).toHaveBeenCalledTimes(1);

            const select = host.querySelector<HTMLSelectElement>(".interval")!;
            expect(select.value).toBe("0");

            select.value = "3";
            select.dispatchEvent(new Event("change", { bubbles: true }));
            flushSync();
            // Effects (timer + persistence) flush on the next microtask.
            await vi.advanceTimersByTimeAsync(0);
            expect(localStorage.getItem("bottom-panel-proc-refresh")).toBe("3");

            await vi.advanceTimersByTimeAsync(3000);
            flushSync();
            expect(execRemote).toHaveBeenCalledTimes(2);

            // A background window has no reader: the tick is skipped.
            Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
            await vi.advanceTimersByTimeAsync(3000);
            expect(execRemote).toHaveBeenCalledTimes(2);
            delete (document as { hidden?: boolean }).hidden;

            // Back off to "Off" and the timer goes with it.
            select.value = "0";
            select.dispatchEvent(new Event("change", { bubbles: true }));
            flushSync();
            await vi.advanceTimersByTimeAsync(9000);
            expect(execRemote).toHaveBeenCalledTimes(2);
        } finally {
            vi.useRealTimers();
        }
    });

    it("remembers the chosen cadence across mounts", async () => {
        localStorage.setItem("bottom-panel-proc-refresh", "10");
        execRemote.mockResolvedValue({ stdout: PS_OUTPUT, stderr: "", exitCode: 0 });
        mountPanel(BottomProcesses);
        await vi.waitFor(() => expect(host.querySelectorAll("tbody tr")).toHaveLength(2));

        expect(host.querySelector<HTMLSelectElement>(".interval")!.value).toBe("10");
    });

    it("reports a host whose platform has no command set", async () => {
        detectPlatform.mockResolvedValue("unknown");
        execRemote.mockResolvedValue({ stdout: "", stderr: "", exitCode: 0 });
        mountPanel(BottomProcesses);

        await vi.waitFor(() =>
            expect(host.querySelector(".notice")?.textContent).toContain("not supported"),
        );
        expect(host.querySelectorAll("tbody tr")).toHaveLength(0);
    });

    it("shows nothing to run when the tab has no session", async () => {
        app.unregisterSession("left");
        mountPanel(BottomProcesses);
        await vi.waitFor(() => expect(host.querySelector(".notice")).not.toBeNull());
        expect(execRemote).not.toHaveBeenCalled();
    });
});

describe("BottomNetwork", () => {
    it("lists listeners only, then reveals established sockets", async () => {
        execRemote.mockResolvedValue({ stdout: SS_OUTPUT, stderr: "", exitCode: 0 });
        mountPanel(BottomNetwork);

        await vi.waitFor(() => expect(host.querySelectorAll("tbody tr")).toHaveLength(2));
        expect(rowTexts("tbody tr td:nth-child(2)")).toEqual(["22", "68"]);

        const toggle = host.querySelector<HTMLInputElement>(".toggle input")!;
        toggle.checked = false;
        toggle.dispatchEvent(new Event("change"));
        flushSync();

        expect(host.querySelectorAll("tbody tr")).toHaveLength(3);
        expect(rowTexts("tbody tr td:nth-child(5)")).toContain("ESTAB");
    });

    it("explains a POSIX host without iproute2", async () => {
        detectPlatform.mockResolvedValue("macos");
        execRemote.mockResolvedValue({ stdout: "@@rssh-tcp\n", stderr: "", exitCode: 0 });
        mountPanel(BottomNetwork);

        await vi.waitFor(() =>
            expect(host.querySelector(".notice")?.textContent).toContain("iproute2"),
        );
    });
});
