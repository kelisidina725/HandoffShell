import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const appShellSource = readFileSync(
    join(process.cwd(), "frontend/lib/components/AppShell.svelte"),
    "utf8",
);

// The bottom panel lives inside the persistent .main-area, not in the
// transient route chain: it must follow the focused pane of the active SSH
// workspace, and it must not render before startup reconciliation releases
// resource panes (P1 in AGENTS.md).
describe("TerminalBottomPanel mounting", () => {
    it("renders only for an SSH pane, after reconciliation", () => {
        expect(appShellSource).toContain("&& bottomPanelTab?.type === \"ssh\"");
        expect(appShellSource).toMatch(
            /let bottomPanelVisible = \$derived\(\s*resourcePanesAllowed[\s\S]*?bottomPanelTab\?\.type === "ssh"/,
        );
    });

    it("binds the panel to the focused pane", () => {
        expect(appShellSource).toContain("<TerminalBottomPanel tabId={app.activePaneId()} />");
    });

    it("sits inside .main-area after the terminal region", () => {
        const mainArea = appShellSource.indexOf('<div class="main-area">');
        const terminalRegion = appShellSource.indexOf('<div class="terminal-region">');
        const panel = appShellSource.indexOf("<TerminalBottomPanel");
        expect(mainArea).toBeGreaterThan(-1);
        expect(terminalRegion).toBeGreaterThan(mainArea);
        expect(panel).toBeGreaterThan(terminalRegion);
    });

    it("never renders from the transient route chain", () => {
        expect(appShellSource).not.toContain('activeRouteTab?.type === "ssh"');
    });
});
