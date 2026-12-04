/**
 * 授权到达提醒：应用内 toast + 把窗口拉回前台。
 *
 * 授权卡片（AI 工具卡 / MCP 会话请求）可能落在后台 tab，窗口也可能被其他
 * 应用盖住甚至最小化到托盘。这里在“需要人审批”的事件到达时做两件事：
 *   1. 弹一条 toast，说明哪个 tab 在等授权；
 *   2. 把主窗口 show → unminimize → setFocus，让它出现在最前面。
 *
 * 只在此处驱动窗口层，避免每条授权链路各写一套、行为漂移。
 * 非 Tauri 宿主（IDE 插件 / 浏览器）没有原生窗口，拉回是 no-op（见 ipc-shim）。
 */

import { getCurrentWindow } from "@tauri-apps/api/window";
import { toast } from "./stores/toast.svelte.ts";
import { t } from "./i18n/index.svelte.ts";

/** 同一 tab 上的连续卡片合并成一次提醒，避免批量提案刷屏。 */
const COOLDOWN_MS = 1200;
const lastNotified = new Map<string, number>();

/**
 * 把窗口拉回前台。顺序与托盘恢复一致（tray.rs show_main）：
 * show → unminimize → setFocus。失败只告警，绝不影响授权流程本身。
 */
export async function raiseWindow(): Promise<void> {
    try {
        const win = getCurrentWindow();
        await win.show();
        await win.unminimize();
        await win.setFocus();
    } catch (error) {
        // 移动端 / 浏览器 / IDE 宿主无原生窗口控制：toast 仍是有效提示。
        console.warn("[attention] window raise skipped:", error);
    }
}

/**
 * 通知有授权在等待用户处理。
 * @param tabId 等待授权的 tab，用于节流与提示文案
 * @param detail 可选的具体内容（命令 / 请求标题），会拼进 toast
 */
export function notifyApproval(tabId: string, detail?: string): void {
    const now = Date.now();
    const previous = lastNotified.get(tabId) ?? 0;
    if (now - previous < COOLDOWN_MS) return;
    lastNotified.set(tabId, now);

    toast.info(detail
        ? t("attention.approval_detail", { detail })
        : t("attention.approval"));
    void raiseWindow();
}

/** 仅供测试：清空节流记录。 */
export function resetAttentionCooldown(): void {
    lastNotified.clear();
}
