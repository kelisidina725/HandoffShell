import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import BottomForwards from "./BottomForwards.svelte";
import * as app from "../stores/app.svelte.ts";
import { setLocale } from "../i18n/index.svelte.ts";

const invokeMock = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));

const execRemote = vi.hoisted(() => vi.fn());
const detectPlatform = vi.hoisted(() => vi.fn());
vi.mock("../remote/exec.ts", () => ({ execRemote, detectPlatform, LISTING_TIMEOUT_MS: 20000 }));

/** Same shape `ss -Htlnp` produces; two sockets share port 80 (v4 + v6). */
const SS_OUTPUT = [
    "@@rssh-tcp",
    'LISTEN 0 4096 0.0.0.0:22 0.0.0.0:* users:(("sshd",pid=812,fd=3))',
    'LISTEN 0 4096 [::]:22 [::]:* users:(("sshd",pid=812,fd=3))',
    'LISTEN 0 4096 0.0.0.0:80 0.0.0.0:* users:(("nginx",pid=900,fd=6))',
    "@@rssh-udp",
    "UNCONN 0 0 0.0.0.0:68 0.0.0.0:*",
    "@@rssh-est",
    'ESTAB 0 0 10.0.0.5:22 10.0.0.9:51514 users:(("sshd",pid=1200,fd=4))',
].join("\n");

const forward = {
    id: "f1",
    name: "DB tunnel",
    profile_id: "p1",
    group_id: null,
    rules: [{ type: "local", local_port: 5433, remote_host: "127.0.0.1", remote_port: 5432 }],
};

let host: HTMLElement;
let component: ReturnType<typeof mount> | null = null;

async function render() {
    component = mount(BottomForwards, { target: host, props: { tabId: "left" } });
    flushSync();
    // Let the port listing settle.
    await vi.waitFor(() => {
        expect(host.querySelectorAll(".port").length).toBeGreaterThan(0);
    });
}

function buttons(): HTMLButtonElement[] {
    return [...host.querySelectorAll<HTMLButtonElement>(".row .btn")];
}

beforeEach(() => {
    setLocale("en");
    vi.clearAllMocks();
    detectPlatform.mockResolvedValue("linux");
    execRemote.mockResolvedValue({ exitCode: 0, stdout: SS_OUTPUT, stderr: "" });
    invokeMock.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
        if (command === "list_forwards") return [forward];
        if (command === "list_profiles") return [{ id: "p1", name: "prod", host: "example.com", port: 22, group_id: null }];
        if (command === "create_forward") return null;
        if (command === "forward_start") return "active-1";
        if (command === "forward_rule_start") return null;
        if (command === "open_external_url") return null;
        return null;
    });

    host = document.createElement("div");
    document.body.append(host);
    if (!app.tabs().some((tab) => tab.id === "left")) {
        app.addTab({ id: "left", type: "ssh", label: "Left", meta: { profileId: "p1" } });
    }
    app.registerSession({ tabId: "left", sessionId: "s1", type: "ssh" });
});

afterEach(async () => {
    if (component) await unmount(component);
    component = null;
    document.body.innerHTML = "";
});

describe("port forwarding panel", () => {
    it("lists listening TCP ports once, ignoring v4/v6 duplicates and UDP", async () => {
        await render();
        const ports = [...host.querySelectorAll(".port")].map((node) => node.textContent?.trim());
        expect(ports).toEqual(["22", "80"]);
        const processes = [...host.querySelectorAll(".process")].map((node) => node.textContent?.trim());
        expect(processes).toEqual(["sshd", "nginx"]);
    });

    it("forwards a port through a one-rule record and reports the local address", async () => {
        await render();
        buttons()[0].click();
        await vi.waitFor(() => {
            expect(invokeMock).toHaveBeenCalledWith("forward_rule_start", { activeId: "active-1", ruleIndex: 0 });
        });

        const created = invokeMock.mock.calls.find((call) => call[0] === "create_forward");
        expect(created?.[1]).toMatchObject({
            forward: {
                profile_id: "p1",
                rules: [{ type: "local", local_port: 22, remote_host: "127.0.0.1", remote_port: 22 }],
            },
        });
        await vi.waitFor(() => {
            expect(host.querySelector(".active")?.textContent).toContain("localhost:22");
        });
    });

    it("reuses the record on a second click instead of creating another one", async () => {
        await render();
        buttons()[0].click();
        await vi.waitFor(() => {
            expect(invokeMock.mock.calls.some((call) => call[0] === "forward_start")).toBe(true);
        });
        invokeMock.mockClear();
        buttons()[0].click();
        await vi.waitFor(() => {
            expect(invokeMock.mock.calls.some((call) => call[0] === "forward_start")).toBe(true);
        });
        expect(invokeMock.mock.calls.some((call) => call[0] === "create_forward")).toBe(false);
    });

    it("opens the browser on the forwarded port when asked to", async () => {
        await render();
        buttons()[1].click();
        await vi.waitFor(() => {
            expect(invokeMock).toHaveBeenCalledWith("open_external_url", { url: "http://127.0.0.1:22" });
        });
    });

    it("rejects a malformed manual port without calling the backend", async () => {
        await render();
        const input = host.querySelector<HTMLInputElement>(".quick input")!;
        input.value = "99999";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        flushSync();

        host.querySelector<HTMLButtonElement>(".quick button")!.click();
        flushSync();
        expect(invokeMock.mock.calls.some((call) => call[0] === "create_forward")).toBe(false);
    });

    it("accepts host:port in the manual field", async () => {
        await render();
        const input = host.querySelector<HTMLInputElement>(".quick input")!;
        input.value = "10.0.0.7:3000";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        flushSync();

        host.querySelector<HTMLButtonElement>(".quick button")!.click();
        await vi.waitFor(() => {
            expect(invokeMock.mock.calls.some((call) => call[0] === "create_forward")).toBe(true);
        });
        const created = invokeMock.mock.calls.find((call) => call[0] === "create_forward");
        expect((created?.[1] as any).forward.rules[0]).toMatchObject({ remote_host: "10.0.0.7", remote_port: 3000 });
    });

    it("still lists saved forwards below the discovered ports", async () => {
        await render();
        expect(host.textContent).toContain("DB tunnel");
        expect(host.textContent).toContain("localhost:5433");
    });
});
