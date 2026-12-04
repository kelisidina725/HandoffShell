<script lang="ts">
    import { t } from "../i18n/index.svelte.ts";
    import * as app from "../stores/app.svelte.ts";
    import SftpBrowser from "./SftpBrowser.svelte";

    let { tabId }: { tabId: string } = $props();

    // The same browser the side panel uses, mounted inline. It opens its own
    // SFTP channel over this session's SSH connection, so browsing files here
    // does not disturb whatever the terminal is doing.
    let sessionId = $derived(app.sessionIdForTab(tabId) ?? "");
    let meta = $derived({
        ...(app.tabs().find((tab) => tab.id === tabId)?.meta ?? {}),
        sessionId,
    });
</script>

<div class="files">
    {#if sessionId}
        <SftpBrowser {meta} embedded />
    {:else}
        <p class="hint">{t("bottom_panel.files.no_session")}</p>
    {/if}
</div>

<style>
    .files {
        display: flex;
        flex-direction: column;
        flex: 1 1 auto;
        min-height: 0;
        min-width: 0;
    }

    .hint {
        margin: 0;
        padding: 16px;
        color: var(--text-sub);
        font-size: 12px;
        line-height: 1.6;
    }
</style>
