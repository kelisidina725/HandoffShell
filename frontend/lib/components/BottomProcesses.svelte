<script lang="ts">
    import { onMount } from "svelte";
    import { errMsg, t } from "../i18n/index.svelte.ts";
    import * as app from "../stores/app.svelte.ts";
    import { toast } from "../stores/toast.svelte.ts";
    import { detectPlatform, execRemote } from "../remote/exec.ts";
    import type { RemotePlatform } from "../remote/platform.ts";
    import {
        killProcessCommand,
        parseProcessList,
        processCommand,
        supportsForceKill,
        type KillMode,
        type ProcessRow,
    } from "../remote/process-list.ts";

    let { tabId }: { tabId: string } = $props();

    type SortKey = "pid" | "cpu" | "mem" | "command";

    /** Refresh cadences offered in the toolbar; 0 turns polling off. */
    const REFRESH_CHOICES = [0, 3, 5, 10, 30];
    const REFRESH_STORAGE_KEY = "bottom-panel-proc-refresh";

    function readRefreshSeconds(): number {
        if (typeof localStorage === "undefined") return 0;
        try {
            const raw = localStorage.getItem(REFRESH_STORAGE_KEY);
            const value = raw === null ? 0 : Number.parseInt(raw, 10);
            return REFRESH_CHOICES.includes(value) ? value : 0;
        } catch {
            return 0;
        }
    }

    function timeOfDay(): string {
        return new Date().toLocaleTimeString(undefined, {
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
        });
    }

    let rows = $state.raw<ProcessRow[]>([]);
    let loading = $state(true);
    let failed = $state("");
    let filter = $state("");
    let sortKey = $state<SortKey>("cpu");
    let sortDesc = $state(true);
    /** PID awaiting the inline confirmation, so a stray click cannot kill. */
    let pendingPid = $state("");
    let killingPid = $state("");
    let platform = $state<RemotePlatform>("unknown");
    let refreshSeconds = $state(readRefreshSeconds());
    let updatedAt = $state("");
    /** Set while a listing is in flight, so a tick cannot stack requests. */
    let inFlight = false;

    let canForce = $derived(supportsForceKill(platform));

    let visible = $derived.by(() => {
        const needle = filter.trim().toLowerCase();
        const matched = needle
            ? rows.filter((row) =>
                row.command.toLowerCase().includes(needle)
                || row.user.toLowerCase().includes(needle)
                || row.pid.includes(needle)
                || row.details.toLowerCase().includes(needle))
            : rows.slice();
        const direction = sortDesc ? -1 : 1;
        matched.sort((a, b) => {
            if (sortKey === "command") {
                return a.command.localeCompare(b.command) * direction;
            }
            if (sortKey === "pid") {
                return (Number(a.pid) - Number(b.pid)) * direction;
            }
            return (a[sortKey] - b[sortKey]) * direction;
        });
        return matched;
    });

    async function load(options: { silent?: boolean } = {}) {
        const sessionId = app.sessionIdForTab(tabId);
        if (!sessionId) {
            failed = "";
            loading = false;
            rows = [];
            return;
        }
        // A polling tick that lands on a manual refresh would race it; one
        // listing at a time is all the panel ever needs.
        if (inFlight) return;
        inFlight = true;
        if (!options.silent) {
            loading = true;
            failed = "";
        }
        try {
            // Cached per session by the exec layer, so re-detecting on every
            // refresh costs nothing and stays right after a reconnect.
            const detected = await detectPlatform(sessionId);
            platform = detected;
            const command = processCommand(detected);
            if (!command) {
                failed = t("bottom_panel.unsupported");
                rows = [];
                return;
            }
            const result = await execRemote(sessionId, command);
            if (result.exitCode !== 0 && !result.stdout.trim()) {
                // A background tick keeps the last good snapshot: one failed
                // round trip should not blank a table someone is reading.
                if (!options.silent) {
                    failed = result.stderr.trim() || t("bottom_panel.failed");
                    rows = [];
                }
                return;
            }
            rows = parseProcessList(result.stdout);
            updatedAt = timeOfDay();
        } catch (error) {
            if (!options.silent) {
                failed = errMsg(error);
                rows = [];
            }
        } finally {
            inFlight = false;
            loading = false;
        }
    }

    function sortBy(key: SortKey) {
        if (sortKey === key) sortDesc = !sortDesc;
        else {
            sortKey = key;
            // CPU and memory are most useful largest-first; names read A→Z.
            sortDesc = key !== "command";
        }
    }

    async function confirmKill(pid: string, mode: KillMode) {
        const sessionId = app.sessionIdForTab(tabId);
        if (!sessionId) {
            toast.error(t("bottom_panel.kill_failed"));
            pendingPid = "";
            return;
        }
        const command = killProcessCommand(await detectPlatform(sessionId), pid, mode);
        if (!command) {
            toast.error(t("bottom_panel.kill_failed"));
            pendingPid = "";
            return;
        }
        killingPid = pid;
        try {
            const result = await execRemote(sessionId, command);
            if (result.exitCode !== 0) {
                toast.error(result.stderr.trim() || t("bottom_panel.kill_failed"));
            } else {
                toast.success(t(
                    mode === "kill" ? "bottom_panel.kill_forced_done" : "bottom_panel.kill_done",
                    { pid },
                ));
                await load();
            }
        } catch (error) {
            toast.error(errMsg(error));
        } finally {
            killingPid = "";
            pendingPid = "";
        }
    }

    function mark(key: string): string {
        if (sortKey !== key) return "";
        return sortDesc ? " \u25bc" : " \u25b2";
    }

    // Poll only while the cadence is on. A hidden window has no reader, and a
    // kill in flight is about to change the list anyway.
    $effect(() => {
        const seconds = refreshSeconds;
        if (seconds <= 0) return;
        const timer = setInterval(() => {
            if (typeof document !== "undefined" && document.hidden) return;
            if (killingPid || inFlight) return;
            void load({ silent: true });
        }, seconds * 1000);
        return () => clearInterval(timer);
    });

    // Remember the cadence across restarts; it is a preference, not per-session
    // state, so one stored value covers every terminal.
    $effect(() => {
        const seconds = refreshSeconds;
        if (typeof localStorage === "undefined") return;
        try {
            localStorage.setItem(REFRESH_STORAGE_KEY, String(seconds));
        } catch {
            // Storage unavailable: the choice still holds for this window.
        }
    });

    onMount(() => {
        void load();
    });
</script>

<div class="processes">
    <div class="toolbar">
        <input
            class="search"
            type="text"
            autocomplete="off"
            spellcheck={false}
            aria-label={t("bottom_panel.search")}
            placeholder={t("bottom_panel.search")}
            bind:value={filter}
        />
        <span class="count">{t("bottom_panel.count", { count: visible.length })}</span>
        {#if updatedAt}
            <span class="stamp">{t("bottom_panel.updated_at", { time: updatedAt })}</span>
        {/if}
        <select
            class="interval"
            aria-label={t("bottom_panel.auto_refresh")}
            title={t("bottom_panel.auto_refresh")}
            value={refreshSeconds}
            onchange={(event) => {
                const seconds = Number(event.currentTarget.value);
                refreshSeconds = REFRESH_CHOICES.includes(seconds) ? seconds : 0;
            }}
        >
            {#each REFRESH_CHOICES as seconds}
                <option value={seconds}>
                    {seconds === 0
                        ? t("bottom_panel.refresh_off")
                        : t("bottom_panel.refresh_every", { seconds })}
                </option>
            {/each}
        </select>
        <button class="btn btn-sm" type="button" disabled={loading} onclick={() => load()}>
            {t("bottom_panel.refresh")}
        </button>
    </div>

    <div class="table-wrap">
        {#if failed}
            <div class="notice">{failed}</div>
        {:else if loading}
            <div class="notice">{t("common.loading")}</div>
        {:else if visible.length === 0}
            <div class="notice">{filter ? t("bottom_panel.no_matches") : t("bottom_panel.proc.empty")}</div>
        {:else}
            <table>
                <thead>
                    <tr>
                        <th class="num"><button type="button" onclick={() => sortBy("pid")}>{t("bottom_panel.col.pid")}{mark("pid")}</button></th>
                        <th>{t("bottom_panel.col.user")}</th>
                        <th class="num"><button type="button" onclick={() => sortBy("cpu")}>{t("bottom_panel.col.cpu")}{mark("cpu")}</button></th>
                        <th class="num"><button type="button" onclick={() => sortBy("mem")}>{t("bottom_panel.col.mem")}{mark("mem")}</button></th>
                        <th class="num">{t("bottom_panel.col.time")}</th>
                        <th><button type="button" onclick={() => sortBy("command")}>{t("bottom_panel.col.command")}{mark("command")}</button></th>
                        <th class="act"><span class="sr-only">{t("bottom_panel.kill")}</span></th>
                    </tr>
                </thead>
                <tbody>
                    {#each visible as row (row.pid)}
                        <tr data-pid={row.pid}>
                            <td class="num mono">{row.pid}</td>
                            <td class="mono dim">{row.user}</td>
                            <td class="num">{row.cpu.toFixed(1)}</td>
                            <td class="num">{row.mem.toFixed(1)}</td>
                            <td class="num mono dim">{row.etime || "-"}</td>
                            <td class="cmd" title={row.details || row.command}>
                                <span class="name">{row.command}</span>
                                {#if row.details && row.details !== row.command}
                                    <span class="details">{row.details}</span>
                                {/if}
                            </td>
                            <td class="act">
                                {#if pendingPid === row.pid}
                                    <button
                                        class="btn btn-xs btn-danger"
                                        type="button"
                                        title={t("bottom_panel.kill_confirm", { pid: row.pid })}
                                        disabled={killingPid === row.pid}
                                        onclick={() => confirmKill(row.pid, "term")}
                                    >{t("bottom_panel.confirm")}</button>
                                    {#if canForce}
                                        <button
                                            class="btn btn-xs btn-force"
                                            type="button"
                                            title={t("bottom_panel.kill_force_confirm", { pid: row.pid })}
                                            disabled={killingPid === row.pid}
                                            onclick={() => confirmKill(row.pid, "kill")}
                                        >{t("bottom_panel.kill_force")}</button>
                                    {/if}
                                    <button class="btn btn-xs" type="button" onclick={() => (pendingPid = "")}>
                                        {t("common.cancel")}
                                    </button>
                                {:else}
                                    <button
                                        class="btn btn-xs ghost"
                                        type="button"
                                        title={t("bottom_panel.kill_confirm", { pid: row.pid })}
                                        onclick={() => (pendingPid = row.pid)}
                                    >{t("bottom_panel.kill")}</button>
                                {/if}
                            </td>
                        </tr>
                    {/each}
                </tbody>
            </table>
        {/if}
    </div>
</div>

<style>
    .processes {
        display: flex;
        flex-direction: column;
        flex: 1 1 auto;
        min-height: 0;
        height: 100%;
    }

    .toolbar {
        flex: 0 0 auto;
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 6px 10px;
    }

    .search {
        flex: 0 1 260px;
        min-width: 80px;
        margin: 0;
    }

    .count {
        flex: 1 1 auto;
        color: var(--text-sub);
        font-size: 11px;
        text-align: right;
    }

    .stamp {
        flex: 0 0 auto;
        color: var(--text-sub);
        font-size: 10px;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
    }

    .interval {
        flex: 0 0 auto;
        width: auto;
        min-width: 0;
        margin: 0;
        padding: 2px 4px;
        font-size: 11px;
    }

    .table-wrap {
        flex: 1 1 auto;
        min-height: 0;
        overflow: auto;
    }

    .notice {
        padding: 16px;
        color: var(--text-sub);
        font-size: 12px;
        text-align: center;
    }

    table {
        width: 100%;
        border-collapse: collapse;
        table-layout: fixed;
        font-size: 11px;
    }

    /* Fixed widths on the numeric columns; the command column takes whatever
       is left so long command lines ellipsize instead of squeezing the rest. */
    thead th:nth-child(1) { width: 60px; }
    thead th:nth-child(2) { width: 92px; }
    thead th:nth-child(3),
    thead th:nth-child(4) { width: 54px; }
    thead th:nth-child(5) { width: 92px; }
    thead th:nth-child(7) { width: 184px; }

    thead th {
        position: sticky;
        top: 0;
        z-index: 1;
        padding: 4px 8px;
        background: var(--bg);
        border-bottom: 1px solid var(--divider);
        color: var(--text-sub);
        font-weight: 600;
        text-align: left;
        white-space: nowrap;
    }

    thead th button {
        padding: 0;
        border: 0;
        background: transparent;
        color: inherit;
        font: inherit;
        cursor: pointer;
    }

    thead th button:hover {
        color: var(--text);
    }

    tbody td {
        padding: 3px 8px;
        border-bottom: 1px solid color-mix(in srgb, var(--divider) 55%, transparent);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        vertical-align: top;
    }

    tbody tr:hover {
        background: color-mix(in srgb, var(--text) 5%, transparent);
    }

    .num {
        text-align: right;
        font-variant-numeric: tabular-nums;
    }

    .mono {
        font-family: var(--term-font);
    }

    .dim {
        color: var(--text-sub);
    }

    .cmd {
        overflow: hidden;
    }

    .name {
        font-weight: 600;
    }

    .details {
        display: block;
        overflow: hidden;
        color: var(--text-sub);
        font: 10px/1.4 var(--term-font);
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .act {
        text-align: right;
        white-space: nowrap;
    }

    .act button + button {
        margin-left: 4px;
    }

    .btn-xs {
        padding: 1px 7px;
        font-size: 10px;
        line-height: 1.6;
    }

    /* Filled red: the one step that cannot be taken back or intercepted. */
    .btn-force {
        background: var(--error);
        color: var(--white);
    }

    .btn-force:hover {
        background: color-mix(in srgb, var(--error) 85%, var(--black));
    }

    .ghost {
        opacity: 0;
    }

    tbody tr:hover .ghost,
    tbody tr:focus-within .ghost {
        opacity: 1;
    }

    .sr-only {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip: rect(0 0 0 0);
        white-space: nowrap;
    }
</style>
