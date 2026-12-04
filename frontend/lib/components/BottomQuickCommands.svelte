<script lang="ts">
    import { onMount } from "svelte";
    import { errMsg, t } from "../i18n/index.svelte.ts";
    import * as app from "../stores/app.svelte.ts";
    import { toast } from "../stores/toast.svelte.ts";
    import { snippetPreview, type Snippet } from "../terminal/snippet-parameters";

    let { tabId }: { tabId: string } = $props();

    let snippets = $state.raw<Snippet[]>([]);
    let loading = $state(true);
    let filter = $state("");
    let selected = $state<Snippet | null>(null);
    let values = $state<Record<string, string>>({});

    let filtered = $derived.by(() => {
        const needle = filter.trim().toLowerCase();
        if (!needle) return snippets;
        return snippets.filter((snippet) =>
            snippet.name.toLowerCase().includes(needle)
            || snippet.command.toLowerCase().includes(needle),
        );
    });
    let parameters = $derived(selected?.parameters ?? []);
    let preview = $derived(
        selected ? snippetPreview(selected, new Map(Object.entries(values))) : [],
    );
    let complete = $derived(parameters.every(({ name }) => !!values[name]));

    onMount(() => {
        app.loadSnippets()
            .then((result) => { snippets = result; })
            .catch((error) => toast.error(errMsg(error)))
            .finally(() => { loading = false; });
    });

    function send(text: string): boolean {
        if (app.sendSnippetToTerminal(tabId, text)) return true;
        toast.error(t("snippet.picker.target_unavailable"));
        return false;
    }

    function choose(snippet: Snippet) {
        if (!snippet.parameters?.length) {
            send(snippet.command);
            return;
        }
        selected = snippet;
        values = Object.fromEntries(
            snippet.parameters.map(({ name, defaultValue }) => [name, defaultValue ?? ""]),
        );
    }

    function submit() {
        if (!selected || !complete) return;
        send(preview.map((part) => part.text).join(""));
    }
</script>

<div class="quick-commands">
    {#if selected}
        <div class="param-step">
            <div class="param-head">
                <button class="link" type="button" onclick={() => (selected = null)}>
                    &larr; {t("common.back")}
                </button>
                <strong class="param-title">{selected.name}</strong>
            </div>
            <pre class="preview"><code>{#each preview as part}<span class:empty={!!part.parameterName && !part.text}>{part.text || part.parameterName || ""}</span>{/each}</code></pre>
            <div class="fields">
                {#each parameters as { name } (name)}
                    <label>
                        <span>{name}</span>
                        <input
                            type="text"
                            autocomplete="off"
                            spellcheck={false}
                            value={values[name] ?? ""}
                            oninput={(event) => {
                                values = { ...values, [name]: event.currentTarget.value };
                            }}
                        />
                    </label>
                {/each}
            </div>
            <div class="actions">
                <button class="btn btn-sm btn-accent" type="button" disabled={!complete} onclick={submit}>
                    {t("bottom_panel.snippets.send")}
                </button>
            </div>
        </div>
    {:else}
        <div class="search-row">
            <input
                class="search"
                type="text"
                autocomplete="off"
                spellcheck={false}
                aria-label={t("bottom_panel.snippets.search")}
                placeholder={t("bottom_panel.snippets.search")}
                bind:value={filter}
            />
        </div>
        <div class="list">
            {#each filtered as snippet (snippet)}
                <button class="row" type="button" onclick={() => choose(snippet)}>
                    <span class="name">{snippet.name}</span>
                    <code class="cmd">{#each snippetPreview(snippet) as part}<span class:marked={!!part.parameterName}>{part.text}</span>{/each}</code>
                </button>
            {:else}
                <div class="empty">
                    {loading
                        ? t("common.loading")
                        : t(filter ? "snippet.picker.no_matches" : "bottom_panel.snippets.empty")}
                </div>
            {/each}
        </div>
    {/if}
</div>

<style>
    .quick-commands {
        display: flex;
        flex-direction: column;
        flex: 1 1 auto;
        min-height: 0;
        height: 100%;
    }

    .search-row {
        flex: 0 0 auto;
        padding: 8px 10px 4px;
    }

    .search {
        width: 100%;
        margin: 0;
    }

    .list {
        flex: 1 1 auto;
        min-height: 0;
        overflow-y: auto;
        padding: 0 6px 8px;
    }

    .row {
        display: flex;
        flex-direction: column;
        gap: 2px;
        width: 100%;
        padding: 6px 10px;
        border: 0;
        border-radius: var(--radius-sm);
        background: transparent;
        color: var(--text);
        font: inherit;
        text-align: left;
        cursor: pointer;
    }

    .row:hover,
    .row:focus-visible {
        background: color-mix(in srgb, var(--text) 8%, transparent);
        outline: none;
    }

    .name {
        font-size: 12px;
        font-weight: 600;
    }

    .cmd {
        display: block;
        max-width: 100%;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font: 11px/1.5 var(--term-font);
        color: var(--text-sub);
    }

    .marked {
        text-decoration: underline var(--text-dim);
        text-underline-offset: 3px;
    }

    .empty {
        padding: 16px;
        text-align: center;
        color: var(--text-sub);
        font-size: 12px;
    }

    .param-step {
        display: flex;
        flex-direction: column;
        flex: 1 1 auto;
        min-height: 0;
        overflow-y: auto;
        padding: 8px 12px 12px;
        gap: 8px;
    }

    .param-head {
        display: flex;
        align-items: center;
        gap: 10px;
        min-width: 0;
    }

    .param-title {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-size: 12px;
    }

    .link {
        flex: 0 0 auto;
        padding: 2px 4px;
        border: 0;
        border-radius: var(--radius-xs);
        background: transparent;
        color: var(--accent);
        font: inherit;
        font-size: 12px;
        cursor: pointer;
    }

    .link:hover {
        background: var(--accent-soft);
    }

    .preview {
        margin: 0;
        padding: 8px 10px;
        border-radius: var(--radius-sm);
        background: var(--term-bg);
        color: var(--term-fg);
        white-space: pre-wrap;
        overflow-wrap: anywhere;
        user-select: text;
    }

    .preview code {
        font: 12px/1.6 var(--term-font);
    }

    .preview .empty {
        padding: 0;
        color: var(--text-sub);
        text-align: left;
        text-decoration: underline dotted;
        text-underline-offset: 3px;
    }

    .fields {
        display: grid;
        gap: 8px;
    }

    .fields label {
        display: grid;
        gap: 3px;
        color: var(--text-sub);
        font-size: 11px;
    }

    .fields input {
        width: 100%;
        min-width: 0;
        margin: 0;
        font-family: var(--term-font);
    }

    .actions {
        display: flex;
        justify-content: flex-end;
    }
</style>
