<script lang="ts">
    import { onMount } from "svelte";
    import { errMsg, t } from "../i18n/index.svelte.ts";
    import * as app from "../stores/app.svelte.ts";
    import { detectPlatform, execRemote } from "../remote/exec.ts";
    import {
        networkCommand,
        parseNetworkOutput,
        portOf,
        type NetworkRow,
    } from "../remote/network-list.ts";

    let { tabId }: { tabId: string } = $props();

    type SortKey = "port" | "state" | "process";

    let rows = $state.raw<NetworkRow[]>([]);
    let loading = $state(true);
    let failed = $state("");
    let filter = $state("");
    let sortKey = $state<SortKey>("port");
    let sortDesc = $state(false);
    /** Listeners only by default: established sockets are the noisy majority. */
    let listenersOnly = $state(true);

    let visible = $derived.by(() => {
        const needle = filter.trim().toLowerCase();
        const base = listenersOnly
            ? rows.filter((row) => row.remote === "-" || /LISTEN|UNCONN/.test(row.state))
            : rows;
        const matched = needle
            ? base.filter((row) =>
                row.local.toLowerCase().includes(needle)
                || row.remote.toLowerCase().includes(needle)
                || row.process.toLowerCase().includes(needle)
                || row.pid.includes(needle)
                || row.state.toLowerCase().includes(needle))
            : base.slice();
        const direction = sortDesc ? -1 : 1;
        matched.sort((a, b) => {
            if (sortKey === "process") {
                return (a.process.localeCompare(b.process) || a.local.localeCompare(b.local)) * direction;
            }
            if (sortKey === "state") {
                return (a.state.localeCompare(b.state) || a.local.localeCompare(b.local)) * direction;
            }
            const left = Number.parseInt(portOf(a.local), 10);
            const right = Number.parseInt(portOf(b.local), 10);
            if (Number.isFinite(left) && Number.isFinite(right) && left !== right) {
                return (left - right) * direction;
            }
            return a.local.localeCompare(b.local) * direction;
        });
        return matched;
    });

    let listenerCount = $derived(
        rows.filter((row) => row.remote === "-" || /LISTEN|UNCONN/.test(row.state)).length,
    );

    async function load() {
        const sessionId = app.sessionIdForTab(tabId);
        if (!sessionId) {
            failed = "";
            loading = false;
            rows = [];
            return;
        }
        loading = true;
        failed = "";
        try {
            const detected = await detectPlatform(sessionId);
            const command = networkCommand(detected);
            if (!command) {
                failed = t("bottom_panel.unsupported");
                rows = [];
                return;
            }
            const result = await execRemote(sessionId, command);
            if (result.exitCode !== 0 && !result.stdout.trim()) {
                failed = result.stderr.trim() || t("bottom_panel.failed");
                rows = [];
                return;
            }
            rows = parseNetworkOutput(result.stdout, detected);
            if (rows.length === 0) {
                // `ss` is missing on non-Linux POSIX hosts; say so instead of
                // rendering an empty table that looks like "no sockets".
                failed = detected === "linux" ? "" : t("bottom_panel.network.needs_ss");
            }
        } catch (error) {
            failed = errMsg(error);
            rows = [];
        } finally {
            loading = false;
        }
    }

    function sortBy(key: SortKey) {
        if (sortKey === key) sortDesc = !sortDesc;
        else {
            sortKey = key;
            sortDesc = false;
        }
    }

    function mark(key: string): string {
        if (sortKey !== key) return "";
        return sortDesc ? " \u25bc" : " \u25b2";
    }

    onMount(() => {
        void load();
    });
</script>

<div class="network">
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
        <label class="toggle">
            <input type="checkbox" bind:checked={listenersOnly} />
            <span>{t("bottom_panel.network.listeners_only")}</span>
        </label>
        <span class="count">{t("bottom_panel.count", { count: visible.length })}</span>
        <button class="btn btn-sm" type="button" disabled={loading} onclick={load}>
            {t("bottom_panel.refresh")}
        </button>
    </div>

    <div class="table-wrap">
        {#if failed}
            <div class="notice">{failed}</div>
        {:else if loading}
            <div class="notice">{t("common.loading")}</div>
        {:else if visible.length === 0}
            <div class="notice">
                {filter
                    ? t("bottom_panel.no_matches")
                    : listenersOnly && listenerCount === 0
                        ? t("bottom_panel.network.empty")
                        : t("bottom_panel.network.empty_established")}
            </div>
        {:else}
            <table>
                <thead>
                    <tr>
                        <th class="proto">{t("bottom_panel.col.proto")}</th>
                        <th class="num"><button type="button" onclick={() => sortBy("port")}>{t("bottom_panel.col.port")}{mark("port")}</button></th>
                        <th>{t("bottom_panel.col.local")}</th>
                        <th>{t("bottom_panel.col.remote")}</th>
                        <th><button type="button" onclick={() => sortBy("state")}>{t("bottom_panel.col.state")}{mark("state")}</button></th>
                        <th class="num">{t("bottom_panel.col.pid")}</th>
                        <th><button type="button" onclick={() => sortBy("process")}>{t("bottom_panel.col.process")}{mark("process")}</button></th>
                    </tr>
                </thead>
                <tbody>
                    {#each visible as row, index (row.proto + row.local + row.remote + row.state + row.pid + index)}
                        <tr>
                            <td class="proto">{row.proto}</td>
                            <td class="num mono">{portOf(row.local)}</td>
                            <td class="mono addr" title={row.local}>{row.local}</td>
                            <td class="mono addr dim" title={row.remote}>{row.remote}</td>
                            <td class="mono dim">{row.state || "-"}</td>
                            <td class="num mono dim">{row.pid || "-"}</td>
                            <td class="proc" title={row.process}>{row.process || "-"}</td>
                        </tr>
                    {/each}
                </tbody>
            </table>
        {/if}
    </div>
</div>

<style>
    .network {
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
        flex: 0 1 220px;
        min-width: 80px;
        margin: 0;
    }

    .toggle {
        display: flex;
        align-items: center;
        gap: 4px;
        color: var(--text-sub);
        font-size: 11px;
        white-space: nowrap;
        cursor: pointer;
    }

    .toggle input {
        margin: 0;
    }

    .count {
        flex: 1 1 auto;
        color: var(--text-sub);
        font-size: 11px;
        text-align: right;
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
        font-size: 11px;
        table-layout: fixed;
    }

    /* Pinned widths for proto/port/state/pid; the three address and name
       columns share the rest and ellipsize. */
    thead th:nth-child(1) { width: 46px; }
    thead th:nth-child(2) { width: 58px; }
    thead th:nth-child(5) { width: 84px; }
    thead th:nth-child(6) { width: 58px; }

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
        overflow: hidden;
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

    .proto {
        text-transform: uppercase;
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
</style>
