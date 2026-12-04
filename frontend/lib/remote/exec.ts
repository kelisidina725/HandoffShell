/**
 * One-shot remote exec for the terminal bottom panels.
 *
 * Reuses the plugin exec channel (`plugin_exec`) rather than adding a new
 * backend command: it already carries the session-ownership check, the
 * 60 s ceiling, the 256 KiB output cap and the "SSH or local shell only"
 * guard. Those are exactly the properties a read-only ops panel wants.
 */

import { invoke } from "@tauri-apps/api/core";
import { classifyUnames, CMD_PROBE_COMMAND, UNAME_PROBE_COMMAND, WINDOWS_PROBE_COMMAND, type RemotePlatform } from "./platform";

export interface ExecResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
}

/** Backend shape: serde keeps `exit_code`; older builds renamed it. */
interface RawExecResult {
  stdout?: string;
  stderr?: string;
  exitCode?: number | null;
  exit_code?: number | null;
}

/** Probe timeout — short, because a hung probe just delays the panel. */
const PROBE_TIMEOUT_MS = 5_000;
/** Listing timeout: `ps`/`netstat` on a loaded host can take a few seconds. */
export const LISTING_TIMEOUT_MS = 20_000;

export async function execRemote(
  sessionId: string,
  command: string,
  timeoutMs: number = LISTING_TIMEOUT_MS,
): Promise<ExecResult> {
  const raw = await invoke<RawExecResult>("plugin_exec", { sessionId, command, timeoutMs });
  return {
    stdout: raw?.stdout ?? "",
    stderr: raw?.stderr ?? "",
    exitCode: raw?.exitCode ?? raw?.exit_code ?? null,
  };
}

/**
 * Platform cache. One probe per session is enough — a session id identifies a
 * single connection, and the cost of a wrong guess (a wasted 5 s probe on tab
 * open) is only paid when the cache is cold. Capped so a long-lived process
 * cannot grow it without bound.
 */
const PLATFORM_CACHE_LIMIT = 64;
const platformCache = new Map<string, RemotePlatform>();

export function cachedPlatform(sessionId: string): RemotePlatform | null {
  return platformCache.get(sessionId) ?? null;
}

export function forgetPlatform(sessionId: string): void {
  platformCache.delete(sessionId);
}

async function probe(sessionId: string, command: string): Promise<string> {
  try {
    const result = await execRemote(sessionId, command, PROBE_TIMEOUT_MS);
    return result.stdout;
  } catch {
    // A probe that cannot run is not an error the user needs to see; the next
    // probe (or the unsupported-platform notice) says more.
    return "";
  }
}

/**
 * Detect the remote shell platform once per session.
 *
 * `uname` answers instantly on every POSIX host. Windows without Git Bash has
 * no `uname`, so the fallbacks ask Windows directly; `ver` covers Server Core
 * images where PowerShell may be stripped out.
 */
export async function detectPlatform(sessionId: string): Promise<RemotePlatform> {
  const cached = platformCache.get(sessionId);
  if (cached) return cached;

  let platform = classifyUnames(await probe(sessionId, UNAME_PROBE_COMMAND));
  if (platform === "unknown") {
    if (/windows/i.test(await probe(sessionId, WINDOWS_PROBE_COMMAND))) platform = "windows";
  }
  if (platform === "unknown") {
    if (/windows/i.test(await probe(sessionId, CMD_PROBE_COMMAND))) platform = "windows";
  }

  if (platformCache.size >= PLATFORM_CACHE_LIMIT) {
    const oldest = platformCache.keys().next();
    if (!oldest.done) platformCache.delete(oldest.value);
  }
  platformCache.set(sessionId, platform);
  return platform;
}
