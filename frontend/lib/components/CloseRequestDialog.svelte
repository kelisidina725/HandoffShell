<!-- Route both through the single native window dispatcher: closing sends a
     reply, jumping to any screen closes the overlay first. -->
<script lang="ts">
    import Modal from "./Modal.svelte";
    import { t, errMsg } from "../i18n/index.svelte.ts";
    import { toast } from "../stores/toast.svelte.ts";
    import * as closeBehavior from "../stores/close-behavior.svelte.ts";

    let {
        onDone,
        canBackground = true,
    }: {
        /** Fired once the choice is applied (or dismissed). */
        onDone: () => void;
        /** Host has a notification area, so "keep running" is offerable. */
        canBackground?: boolean;
    } = $props();

    let remember = $state(false);
    let busy = $state(false);

    async function choose(choice: closeBehavior.CloseChoice) {
        if (busy) return;
        busy = true;
        try {
            await closeBehavior.resolveClose(choice, choice === "background" && remember);
        } catch (error) {
            // Refused when the host has no tray to come back from: say so rather
            // than leaving the window looking like it ignored the click.
            toast.error(errMsg(error));
        } finally {
            busy = false;
            onDone();
        }
    }
</script>

<!-- Esc and a scrim click cancel, which is the choice that loses nothing. -->
<Modal
    onClose={() => choose("cancel")}
    class="stack"
    aria-labelledby="close-request-title"
    aria-describedby="close-request-body"
>
    <h3 id="close-request-title" class="dialog-title">{t("close_prompt.title")}</h3>
    <p id="close-request-body" class="dialog-body">{t("close_prompt.body")}</p>
    {#if canBackground}
        <label class="remember">
            <input type="checkbox" bind:checked={remember} />
            <span>{t("close_prompt.remember")}</span>
        </label>
    {/if}
    <div class="modal-actions">
        <button class="btn btn-sm" type="button" onclick={() => choose("cancel")}>
            {t("common.cancel")}
        </button>
        <button class="btn btn-sm" type="button" onclick={() => choose("quit")}>
            {t("close_prompt.quit")}
        </button>
        {#if canBackground}
            <button class="btn btn-sm btn-primary" type="button" onclick={() => choose("background")}>
                {t("close_prompt.background")}
            </button>
        {/if}
    </div>
</Modal>

<style>
    .remember {
        display: flex;
        align-items: center;
        gap: 8px;
        font-size: 12px;
        color: var(--text-sub);
        cursor: pointer;
        user-select: none;
    }
    .remember input {
        margin: 0;
        accent-color: var(--accent);
    }
</style>
