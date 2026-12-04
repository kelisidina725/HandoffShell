<script lang="ts">
  import { onMount } from "svelte";
  import { invoke } from "@tauri-apps/api/core";
  import * as mcp from "../mcp/store.svelte.ts";
  import { t, errMsg } from "../i18n/index.svelte.ts";
  import { writeText } from "../clipboard.ts";

  let busy = $state(false);
  let error = $state("");
  let copiedEndpoint = $state<mcp.Endpoint | null>(null);
  const copied = $derived(copiedEndpoint !== null
    && copiedEndpoint.url === mcp.endpoint()?.url
    && copiedEndpoint.token === mcp.endpoint()?.token);

  /** Where bin/rssh-mcp(.exe) sits, as reported by the desktop host. */
  interface StdioEntry { command: string; exists: boolean }
  let stdio = $state<StdioEntry | null>(null);
  let stdioCopied = $state(false);

  /** Exactly what the client wants pasted: no editing, no path hunting. */
  const stdioSnippet = $derived(stdio
    ? JSON.stringify({ mcpServers: { rssh: { command: stdio.command, args: [] } } }, null, 2)
    : "");

  onMount(() => {
    void act(mcp.refresh);
    void loadStdio();
  });

  async function loadStdio() {
    try {
      stdio = (await invoke<StdioEntry>("mcp_stdio_entry")) ?? null;
    } catch {
      // Browser dev build has no host to ask; the block simply stays hidden.
      stdio = null;
    }
  }

  async function copyStdio() {
    if (!stdioSnippet) return;
    await writeText(stdioSnippet);
    stdioCopied = true;
  }

  async function act(action: () => Promise<unknown>) {
    if (busy) return;
    busy = true;
    error = "";
    try { await action(); }
    catch (e) { error = errMsg(e); }
    finally { busy = false; }
  }

  async function copyConnection() {
    const endpoint = mcp.endpoint();
    if (!endpoint) return;
    await writeText(JSON.stringify({ url: endpoint.url, headers: { Authorization: `Bearer ${endpoint.token}` } }, null, 2));
    copiedEndpoint = endpoint;
  }
</script>

<div class="mode">
  <div class="connection-title">{t("mcp.stdio_title")}</div>
  <div class="hint">{t("mcp.stdio_hint")}</div>
  {#if stdio}
    <pre class="code-block">{stdioSnippet}</pre>
    <div class="actions">
      <button class="btn btn-sm" onclick={copyStdio}>{t(stdioCopied ? "about.copied" : "mcp.stdio_copy")}</button>
      {#if !stdio.exists}
        <span class="hint">{t("mcp.stdio_missing")}</span>
      {/if}
    </div>
  {/if}
</div>

<div class="mode">
  <div class="connection-title">{t("mcp.http_title")}</div>
</div>

<div class="connection-head">
  <div class="connection-body">
    <div class="connection-title">{t(mcp.endpoint() ? "mcp.running" : "mcp.stopped")}</div>
    <div class="hint">{t("mcp.description")}</div>
    <div class="hint">{t("mcp.start_hint")}</div>
  </div>
  <button class="btn btn-sm" disabled={busy} onclick={() => act(mcp.endpoint() ? mcp.stop : mcp.start)}>
    {t(mcp.endpoint() ? "mcp.stop" : "mcp.start")}
  </button>
</div>

{#if mcp.endpoint()}
  <div class="row">
    <label for="mcp-url">{t("mcp.url")}</label>
    <input id="mcp-url" type="text" readonly value={mcp.endpoint()!.url} />
  </div>
  <div class="row">
    <label for="mcp-token">{t("mcp.token")}</label>
    <input id="mcp-token" type="password" readonly value={mcp.endpoint()!.token} />
  </div>
  <div class="hint">{t("mcp.connection_hint")}</div>
  <div class="actions">
    <button class="btn btn-sm" disabled={busy} onclick={() => act(copyConnection)}>{t(copied ? "about.copied" : "mcp.copy")}</button>
  </div>
{/if}

{#if error || mcp.error()}<div class="error" role="alert">{error || mcp.error()}</div>{/if}

<style>
  .mode { display: flex; flex-direction: column; gap: 6px; }
  .mode + .mode, .mode + .connection-head { margin-top: 14px; }
  .connection-head { display: flex; align-items: center; gap: 12px; }
  .connection-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
  .connection-title { font-size: 13px; font-weight: 600; color: var(--text); text-transform: uppercase; letter-spacing: 0.04em; }
  .connection-head .btn { flex-shrink: 0; }
  .hint { font-size: 11px; color: var(--text-dim); line-height: 1.5; }
  .row { display: flex; flex-direction: column; gap: 4px; }
  .row label { font-size: 12px; color: var(--text-sub); }
  .row input { width: 100%; min-width: 0; box-sizing: border-box; }
  .actions { display: flex; gap: 8px; align-items: center; margin-top: 4px; }
  .code-block {
    font-family: var(--term-font);
    font-size: 12px;
    background: var(--surface);
    padding: 12px;
    border-radius: var(--radius-sm);
    overflow-x: auto;
    white-space: pre;
    color: var(--text-sub);
    margin: 0;
  }
  .error { color: var(--error); font-size: 12px; overflow-wrap: anywhere; }
</style>
