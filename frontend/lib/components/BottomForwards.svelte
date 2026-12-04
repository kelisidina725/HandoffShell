<script lang="ts">
    import { onMount } from "svelte";
    import { invoke } from "@tauri-apps/api/core";
    import { errMsg, t } from "../i18n/index.svelte.ts";
    import * as app from "../stores/app.svelte.ts";
    import { toast } from "../stores/toast.svelte.ts";
    import { detectPlatform, execRemote } from "../remote/exec.ts";
    import { networkCommand, parseNetworkOutput, portOf, type NetworkRow } from "../remote/network-list.ts";

    let { tabId }: { tabId: string } = $props();

    let forwards = $state.raw<app.Forward[]>([]);
    let profiles = $state.raw<app.Profile[]>([]);
    let loading = $state(true);

    /** Listening sockets on the remote, one row per port. */
    let ports = $state.raw<{ port: number; process: string; address: string }[]>([]);
    let portsLoading = $state(false);
    let portsError = $state("");
    /** Port whose forward is being set up, so the row can show progress. */
    let pendingPort = $state(0);
    /** Port -> local port actually bound (equal to the remote port by default). */
    let forwarded = $state<Record<number, string>>({});
    let manualPort = $state("");

    let profileId = $derived(app.tabs().find((tab) => tab.id === tabId)?.meta?.profileId ?? "");

    onMount(() => {
        void reloadForwards();
        void loadPorts();
    });

    async function reloadForwards() {
        try {
            const [loadedForwards, loadedProfiles] = await Promise.all([
                app.loadForwards(),
                app.loadProfiles(),
            ]);
            forwards = loadedForwards;
            profiles = loadedProfiles;
        } catch (error) {
            toast.error(errMsg(error));
        } finally {
            loading = false;
        }
    }

    async function loadPorts() {
        const sessionId = app.sessionIdForTab(tabId);
        if (!sessionId) {
            ports = [];
            return;
        }
        portsLoading = true;
        portsError = "";
        try {
            const platform = await detectPlatform(sessionId);
            const command = networkCommand(platform);
            if (!command) {
                portsError = t("bottom_panel.unsupported");
                ports = [];
                return;
            }
            const result = await execRemote(sessionId, command);
            if (result.exitCode !== 0 && !result.stdout.trim()) {
                portsError = result.stderr.trim() || t("bottom_panel.failed");
                ports = [];
                return;
            }
            ports = listeningPorts(parseNetworkOutput(result.stdout, platform));
        } catch (error) {
            portsError = errMsg(error);
            ports = [];
        } finally {
            portsLoading = false;
        }
    }

    /** TCP listeners, collapsed to one row per port (ss prints v4 and v6). */
    function listeningPorts(rows: NetworkRow[]) {
        const seen = new Map<number, { port: number; process: string; address: string }>();
        for (const row of rows) {
            if (row.proto !== "tcp") continue;
            if (!(row.remote === "-" || /LISTEN/.test(row.state))) continue;
            const port = Number.parseInt(portOf(row.local), 10);
            if (!Number.isFinite(port) || port <= 0 || seen.has(port)) continue;
            seen.set(port, { port, process: row.process || "", address: row.local });
        }
        return [...seen.values()].sort((left, right) => left.port - right.port);
    }

    function profileName(id: string): string {
        return profiles.find((profile) => profile.id === id)?.name ?? "?";
    }

    function ruleSummary(rule: app.ForwardRule): string {
        if (rule.type === "dynamic") return `SOCKS localhost:${rule.local_port}`;
        if (rule.type === "remote") return `remote:${rule.remote_port} → localhost:${rule.local_port}`;
        return `localhost:${rule.local_port} → ${rule.remote_host}:${rule.remote_port}`;
    }

    function openForward(forward: app.Forward) {
        app.openTab({
            id: `fwd:${forward.id}:${Date.now()}`,
            type: "forward",
            label: forward.name,
            meta: {
                forwardId: forward.id,
                name: forward.name,
                ruleCount: String(forward.rules.length),
                profileName: profileName(forward.profile_id),
            },
        });
    }

    /**
     * Forward one remote port to the same local port.
     *
     * There is no ephemeral-forward command, so this reuses the saved-forward
     * machinery: a one-rule record named after the port is created the first
     * time and reused afterwards, which keeps the list free of duplicates and
     * lets the operator find the tunnel again tomorrow.
     */
    async function forwardPort(port: number, remoteHost: string, openAfter: boolean) {
        if (pendingPort) return;
        if (!profileId) {
            toast.error(t("bottom_panel.forwards.no_profile"));
            return;
        }
        pendingPort = port;
        try {
            const existing = forwards.find((forward) =>
                forward.profile_id === profileId
                && forward.rules.length === 1
                && forward.rules[0].type === "local"
                && forward.rules[0].remote_port === port);
            const forward: app.Forward = existing ?? {
                id: `fwd-port-${profileId}-${port}`,
                name: `${t("bottom_panel.forwards.temp_name")} ${port}`,
                profile_id: profileId,
                group_id: null,
                rules: [{ type: "local", local_port: port, remote_host: remoteHost || "127.0.0.1", remote_port: port }],
            };
            if (!existing) {
                await invoke("create_forward", { forward });
                forwards = [...forwards, forward].sort((left, right) => left.name.localeCompare(right.name));
            }
            const localPort = forward.rules[0].local_port;
            const activeId = await invoke<string>("forward_start", { forwardId: forward.id });
            await invoke("forward_rule_start", { activeId, ruleIndex: 0 });
            forwarded = { ...forwarded, [port]: `localhost:${localPort}` };
            toast.success(t("bottom_panel.forwards.started", { target: `localhost:${localPort}` }));
            if (openAfter) {
                await invoke("open_external_url", { url: `http://127.0.0.1:${localPort}` }).catch((error) => {
                    toast.error(errMsg(error));
                });
            }
        } catch (error) {
            toast.error(errMsg(error));
        } finally {
            pendingPort = 0;
        }
    }

    function submitManual() {
        const raw = manualPort.trim();
        if (!raw) return;
        const [host, portText] = raw.includes(":") ? raw.split(":") : ["127.0.0.1", raw];
        const port = Number.parseInt(portText, 10);
        if (!Number.isInteger(port) || port <= 0 || port > 65535) {
            toast.error(t("bottom_panel.forwards.bad_port"));
            return;
        }
        manualPort = "";
        void forwardPort(port, host, false);
    }
</script>

<div class="forwards">
    <form class="quick" onsubmit={(event) => { event.preventDefault(); submitManual(); }}>
        <input
            type="text"
            inputmode="numeric"
            placeholder={t("bottom_panel.forwards.port_placeholder")}
            aria-label={t("bottom_panel.forwards.port_placeholder")}
            bind:value={manualPort}
        />
        <button class="btn btn-sm btn-accent" type="submit" disabled={!manualPort.trim()}>
            {t("bottom_panel.forwards.forward")}
        </button>
    </form>

    <div class="section-head">
        <span class="section-title">{t("bottom_panel.forwards.ports_title")}</span>
        <button class="btn btn-sm" type="button" disabled={portsLoading} onclick={loadPorts}>
            {t("bottom_panel.refresh")}
        </button>
    </div>

    <div class="list">
        {#if portsError}
            <div class="empty">{portsError}</div>
        {:else if ports.length === 0}
            <div class="empty">{portsLoading ? t("common.loading") : t("bottom_panel.forwards.ports_empty")}</div>
        {:else}
            {#each ports as entry (entry.port)}
                <div class="row">
                    <code class="port">{entry.port}</code>
                    <span class="process">{entry.process || "—"}</span>
                    {#if forwarded[entry.port]}
                        <span class="active">{t("bottom_panel.forwards.active", { target: forwarded[entry.port] })}</span>
                    {:else}
                        <span class="spacer"></span>
                    {/if}
                    <button
                        class="btn btn-xs"
                        type="button"
                        disabled={pendingPort === entry.port}
                        onclick={() => forwardPort(entry.port, "127.0.0.1", false)}
                    >{pendingPort === entry.port ? t("common.loading") : t("bottom_panel.forwards.forward")}</button>
                    <button
                        class="btn btn-xs"
                        type="button"
                        disabled={pendingPort === entry.port}
                        onclick={() => forwardPort(entry.port, "127.0.0.1", true)}
                    >{t("bottom_panel.forwards.forward_open")}</button>
                </div>
            {/each}
        {/if}
    </div>

    <div class="section-head">
        <span class="section-title">{t("bottom_panel.forwards.saved")}</span>
    </div>

    <div class="list">
        {#each forwards as forward (forward.id)}
            <div class="row">
                <div class="info">
                    <span class="name">{forward.name}</span>
                    <span class="meta">{profileName(forward.profile_id)}</span>
                    <code class="rules">
                        {#each forward.rules as rule, index (index)}
                            <span class="rule">{ruleSummary(rule)}</span>
                        {/each}
                    </code>
                </div>
                <button class="btn btn-sm" type="button" onclick={() => openForward(forward)}>
                    {t("bottom_panel.forwards.open")}
                </button>
            </div>
        {:else}
            <div class="empty">
                {loading ? t("common.loading") : t("bottom_panel.forwards.empty")}
            </div>
        {/each}
    </div>
</div>

<style>
    .forwards {
        display: flex;
        flex-direction: column;
        flex: 1 1 auto;
        min-height: 0;
        height: 100%;
    }

    .quick {
        display: flex;
        gap: 6px;
        padding: 8px 10px 4px;
        flex: 0 0 auto;
    }

    .quick input {
        flex: 1 1 auto;
        min-width: 0;
    }

    .section-head {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 4px 10px;
        flex: 0 0 auto;
    }

    .section-title {
        flex: 1 1 auto;
        font-size: 11px;
        font-weight: 600;
        letter-spacing: 0.04em;
        text-transform: uppercase;
        color: var(--text-dim);
    }

    .list {
        flex: 1 1 auto;
        min-height: 0;
        overflow-y: auto;
        padding: 0 10px 8px;
        display: flex;
        flex-direction: column;
        gap: 2px;
    }

    .row {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 5px 8px;
        border-radius: var(--radius-sm);
    }

    .row:hover {
        background: color-mix(in srgb, var(--text) 6%, transparent);
    }

    .port {
        flex: 0 0 auto;
        min-width: 44px;
        font: 12px/1.5 var(--term-font);
        color: var(--accent);
    }

    .process {
        flex: 0 1 auto;
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-size: 11px;
        color: var(--text-sub);
    }

    .active {
        flex: 1 1 auto;
        font-size: 11px;
        color: var(--success);
    }

    .spacer {
        flex: 1 1 auto;
    }

    .info {
        display: flex;
        flex-direction: column;
        gap: 1px;
        min-width: 0;
        flex: 1 1 auto;
    }

    .name {
        font-size: 12px;
        font-weight: 600;
    }

    .meta {
        font-size: 11px;
        color: var(--text-sub);
    }

    .rules {
        display: flex;
        flex-wrap: wrap;
        gap: 4px 10px;
        font: 11px/1.5 var(--term-font);
        color: var(--text-sub);
        overflow-wrap: anywhere;
    }

    .empty {
        padding: 12px;
        text-align: center;
        color: var(--text-sub);
        font-size: 12px;
    }

    .btn-xs {
        padding: 1px 7px;
        font-size: 10px;
        line-height: 1.6;
    }
</style>
