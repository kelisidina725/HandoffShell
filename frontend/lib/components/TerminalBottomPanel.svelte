<script lang="ts">
    import { onDestroy } from "svelte";
    import { t, type MessageKey } from "../i18n/index.svelte.ts";
    import * as panel from "../stores/bottom-panel.svelte.ts";
    import BottomQuickCommands from "./BottomQuickCommands.svelte";
    import BottomForwards from "./BottomForwards.svelte";
    import BottomFiles from "./BottomFiles.svelte";
    import BottomProcesses from "./BottomProcesses.svelte";
    import BottomNetwork from "./BottomNetwork.svelte";

    let { tabId }: { tabId: string } = $props();

    type TabDef = {
        id: panel.BottomPanelTab;
        label: MessageKey;
        icon: string;
    };

    const TABS: TabDef[] = [
        { id: "snippets", label: "bottom_panel.tab.snippets", icon: "M3 4.5 6.5 8 3 11.5M8.5 12h4.5" },
        { id: "forwards", label: "bottom_panel.tab.forwards", icon: "M2.5 6h7.5M10 6 7.5 3.5M10 6 7.5 8.5M13.5 10H6M6 10l2.5-2.5M6 10l2.5 2.5" },
        { id: "files", label: "bottom_panel.tab.files", icon: "M2 11.5V5a1 1 0 0 1 1-1h3l1.5 2h4.5a1 1 0 0 1 1 1v4.5a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1Z" },
        { id: "processes", label: "bottom_panel.tab.processes", icon: "M3 10h1.8v3H3zM7.1 6.5H9v3.5H7.1zM11.2 3h1.8v10h-1.8z" },
        { id: "network", label: "bottom_panel.tab.network", icon: "M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2ZM2 8h12M8 2c1.7 2 1.7 10 0 12M8 2c-1.7 2-1.7 10 0 12" },
    ];

    let active = $derived(panel.tabFor(tabId));

    // The file browser owns an SFTP channel; remounting it on every tab switch
    // would reconnect (and re-list) each time. Once opened it stays mounted and
    // is only hidden, so switching back is instant and the directory is kept.
    let filesMounted = $state(false);
    $effect(() => {
        if (active === "files") filesMounted = true;
    });

    // Never let the panel swallow most of the window; the terminal keeps at
    // least ~30% of the viewport even if a taller height was persisted on a
    // bigger screen.
    let viewportHeight = $state(typeof window === "undefined" ? 0 : window.innerHeight);
    let maxHeight = $derived(
        Math.max(
            panel.BOTTOM_PANEL_MIN_HEIGHT,
            Math.min(panel.BOTTOM_PANEL_MAX_HEIGHT, Math.floor((viewportHeight || 900) * 0.7)),
        ),
    );
    let displayHeight = $derived(Math.min(panel.height(), maxHeight));

    type ResizeState = { pointerId: number; startY: number; startHeight: number };
    let resizeState: ResizeState | null = null;

    function handleMove(event: PointerEvent) {
        const state = resizeState;
        if (!state || event.pointerId !== state.pointerId) return;
        event.preventDefault();
        const next = state.startHeight + (state.startY - event.clientY);
        panel.setHeight(Math.min(next, maxHeight));
    }

    function stopResize(event?: PointerEvent) {
        const state = resizeState;
        if (!state || (event && event.pointerId !== state.pointerId)) return;
        window.removeEventListener("pointermove", handleMove);
        window.removeEventListener("pointerup", stopResize);
        window.removeEventListener("pointercancel", stopResize);
        resizeState = null;
        panel.commitHeight();
    }

    function startResize(event: PointerEvent) {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        const handle = event.currentTarget as HTMLElement;
        handle.setPointerCapture(event.pointerId);
        resizeState = {
            pointerId: event.pointerId,
            startY: event.clientY,
            startHeight: displayHeight,
        };
        window.addEventListener("pointermove", handleMove);
        window.addEventListener("pointerup", stopResize);
        window.addEventListener("pointercancel", stopResize);
    }

    function resizeByKeyboard(delta: number) {
        panel.setHeight(Math.min(displayHeight + delta, maxHeight));
        panel.commitHeight();
    }

    onDestroy(stopResize);
</script>

<svelte:window onresize={() => (viewportHeight = window.innerHeight)} />

<div class="bottom-panel">
    {#if active}
        <div class="panel-body" id="terminal-bottom-panel-body" role="tabpanel" style:height={`${displayHeight}px`}>
            {#if filesMounted}
                <div class="slot" class:shown={active === "files"}>
                    <BottomFiles {tabId} />
                </div>
            {/if}
            {#if active === "snippets"}
                <BottomQuickCommands {tabId} />
            {:else if active === "forwards"}
                <BottomForwards {tabId} />
            {:else if active === "processes"}
                <BottomProcesses {tabId} />
            {:else if active === "network"}
                <BottomNetwork {tabId} />
            {/if}
        </div>
        <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions (A focusable ARIA window splitter supports arrow-key resizing.) -->
        <div
            class="resizer"
            role="separator"
            aria-orientation="horizontal"
            aria-label={t("bottom_panel.resize")}
            tabindex="0"
            onpointerdown={startResize}
            onkeydown={(event) => {
                if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                event.preventDefault();
                resizeByKeyboard(event.key === "ArrowUp" ? 24 : -24);
            }}
        ></div>
    {/if}

    <div class="bar" role="tablist" aria-label={t("bottom_panel.label")}>
        {#each TABS as item (item.id)}
            <button
                class="tab"
                class:active={active === item.id}
                type="button"
                role="tab"
                aria-selected={active === item.id}
                aria-controls="terminal-bottom-panel-body"
                title={t(item.label)}
                onclick={() => panel.togglePanel(tabId, item.id)}
            >
                <svg viewBox="0 0 16 16" width="15" height="15" fill="none" aria-hidden="true">
                    <path d={item.icon} stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" />
                </svg>
                <span>{t(item.label)}</span>
            </button>
        {/each}
    </div>
</div>

<style>
    .bottom-panel {
        flex: 0 0 auto;
        display: flex;
        flex-direction: column;
        min-height: 0;
        border-top: 1px solid var(--divider);
        background: var(--bg);
    }

    .panel-body {
        display: flex;
        flex-direction: column;
        min-height: 0;
        overflow: hidden;
        background: var(--surface);
    }

    /* A panel kept alive but not selected: mounted, so its connection and
       directory survive, but out of layout and out of the a11y tree. */
    .slot {
        display: none;
        flex: 1 1 auto;
        min-height: 0;
        min-width: 0;
    }

    .slot.shown {
        display: flex;
        flex-direction: column;
    }

    .resizer {
        flex: 0 0 6px;
        cursor: row-resize;
        background: transparent;
        touch-action: none;
    }

    .resizer:hover,
    .resizer:focus-visible {
        background: var(--accent-soft);
        outline: none;
    }

    .bar {
        flex: 0 0 auto;
        display: flex;
        align-items: center;
        gap: 2px;
        padding: 3px 6px;
        overflow-x: auto;
        scrollbar-width: none;
    }

    .bar::-webkit-scrollbar {
        display: none;
    }

    .tab {
        flex: 0 0 auto;
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 5px 10px;
        border: 0;
        border-radius: var(--radius-sm);
        background: transparent;
        color: var(--text-sub);
        font: inherit;
        font-size: 12px;
        cursor: pointer;
        white-space: nowrap;
    }

    .tab:hover,
    .tab:focus-visible {
        background: color-mix(in srgb, var(--text) 8%, transparent);
        color: var(--text);
        outline: none;
    }

    .tab.active {
        background: var(--accent-soft);
        color: var(--accent);
    }
</style>
