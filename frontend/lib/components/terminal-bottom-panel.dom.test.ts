import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import TerminalBottomPanel from "./TerminalBottomPanel.svelte";
import * as app from "../stores/app.svelte.ts";
import * as panel from "../stores/bottom-panel.svelte.ts";
import { setLocale } from "../i18n/index.svelte.ts";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

const snippets = [
  { name: "Uptime", command: "uptime" },
  {
    name: "Restart",
    command: "systemctl restart svc",
    parameters: [{ name: "svc", defaultValue: null }],
  },
];
const forwards = [
  { id: "f1", name: "DB tunnel", profile_id: "p1", group_id: null, rules: [
    { type: "local", local_port: 5433, remote_host: "127.0.0.1", remote_port: 5432 },
  ] },
];
const profiles = [{ id: "p1", name: "prod", host: "example.com", port: 22, group_id: null }];

let host: HTMLElement;
let component: ReturnType<typeof mount>;
let sendText: (text: string) => void;

function tabs() {
    return [...host.querySelectorAll<HTMLButtonElement>(".bar .tab")];
}
function openTab(index: number) {
    tabs()[index].click();
    flushSync();
}
function rows() {
    return [...host.querySelectorAll<HTMLButtonElement>(".quick-commands .row")];
}

async function render() {
    component = mount(TerminalBottomPanel, { target: host, props: { tabId: "left" } });
    flushSync();
}

beforeEach(async () => {
    setLocale("en");
    vi.clearAllMocks();
    invoke.mockImplementation(async (command: string) => {
        if (command === "load_snippets") return snippets;
        if (command === "list_forwards") return forwards;
        if (command === "list_profiles") return profiles;
        // The inline file browser opens a channel and lists the home directory.
        if (command === "sftp_connect_session") return "sftp-1";
        if (command === "sftp_home") return "/root";
        if (command === "sftp_list") return [];
        return null;
    });
    host = document.createElement("div");
    document.body.append(host);

    if (!app.tabs().some((tab) => tab.id === "left")) {
        app.addTab({ id: "left", type: "ssh", label: "Left", meta: {} });
    }
    app.setActiveWorkspace("left");
    app.setActivePane("left");
    app.setTerminalConnectionStatus("left", "connected");
    sendText = vi.fn();
    app.registerTerminalControls("left", {
        sendText,
        getSelection: () => "",
        paste: vi.fn(),
        writeControl: vi.fn(),
        sendArrow: vi.fn(),
        focus: vi.fn(),
    });
    await render();
});

afterEach(() => {
    unmount(component);
    host.remove();
    panel.clearTab("left");
});

describe("bar", () => {
    it("lists all five entries, all of them selectable", () => {
        const labels = tabs().map((tab) => tab.textContent?.trim());
        expect(labels).toEqual(["Quick commands", "Port forwarding", "Files", "Processes", "Network"]);
        expect(tabs().map((tab) => tab.disabled)).toEqual([false, false, false, false, false]);
    });

    it("collapses when the open tab is clicked again", () => {
        openTab(0);
        expect(host.querySelector(".panel-body")).not.toBeNull();
        openTab(0);
        expect(host.querySelector(".panel-body")).toBeNull();
    });

    it("switches content when another tab is clicked", () => {
        openTab(0);
        openTab(1);
        expect(host.querySelector(".quick-commands")).toBeNull();
        expect(host.querySelector(".forwards")).not.toBeNull();
    });

    it("resizes with the keyboard", () => {
        openTab(0);
        const before = panel.height();
        host.querySelector<HTMLElement>(".resizer")!.dispatchEvent(
            new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }),
        );
        flushSync();
        expect(panel.height()).toBeGreaterThan(before);
    });
});

describe("quick commands", () => {
    it("sends a parameterless snippet straight to the bound terminal", async () => {
        openTab(0);
        await vi.waitFor(() => expect(rows()).toHaveLength(2));
        rows()[0].click();
        flushSync();
        expect(sendText).toHaveBeenCalledWith("uptime");
    });

    it("asks for parameters before sending", async () => {
        openTab(0);
        await vi.waitFor(() => expect(rows()).toHaveLength(2));
        rows()[1].click();
        flushSync();

        const input = host.querySelector<HTMLInputElement>(".fields input")!;
        input.value = "nginx";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        flushSync();
        host.querySelector<HTMLButtonElement>(".quick-commands .btn-accent")!.click();
        flushSync();

        expect(sendText).toHaveBeenCalledWith("systemctl restart nginx");
    });
});

describe("port forwarding", () => {
    it("opens a saved forward in its own tab", async () => {
        openTab(1);
        await vi.waitFor(() => {
            expect(host.querySelectorAll(".forwards .row").length).toBe(1);
        });
        host.querySelector<HTMLButtonElement>(".forwards .row .btn")!.click();
        flushSync();

        const forward = app.tabs().find((tab) => tab.type === "forward");
        expect(forward?.label).toBe("DB tunnel");
        expect(forward?.meta?.forwardId).toBe("f1");
    });
});

describe("files", () => {
    it("asks for a session before rendering the browser", () => {
        openTab(2);
        flushSync();
        expect(host.querySelector(".files .sftp")).toBeNull();
        expect(host.querySelector(".files .hint")?.textContent).toContain("no live session");
    });

    it("renders the file browser inline instead of opening the side panel", async () => {
        app.registerSession({ tabId: "left", sessionId: "s1", type: "ssh" });
        openTab(2);
        // The browser mounts its own SFTP channel over the tab's session.
        await vi.waitFor(() => {
            expect(host.querySelector(".files .sftp")).not.toBeNull();
        });
        expect(app.sftpOpenForTab("left")).toBe(false);
        // Embedded: the side panel's title row and close button are gone.
        expect(host.querySelector(".files .sftp .toolbar")).toBeNull();
    });

    it("keeps the browser mounted while another panel is selected", async () => {
        app.registerSession({ tabId: "left", sessionId: "s1", type: "ssh" });
        openTab(2);
        await vi.waitFor(() => {
            expect(host.querySelector(".files .sftp")).not.toBeNull();
        });
        openTab(0);
        // Still in the DOM (hidden), so its directory and channel survive.
        expect(host.querySelector(".files .sftp")).not.toBeNull();
        expect(host.querySelector(".slot")?.classList.contains("shown")).toBe(false);
    });
});
