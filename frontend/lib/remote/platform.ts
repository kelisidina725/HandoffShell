/**
 * Remote shell platform classification.
 *
 * The process/network panels need to know whether the far side answers to
 * POSIX tools or to Windows ones, and the only reliable signal over a plain
 * SSH exec channel is what the shell itself reports. Kept free of Tauri
 * imports so the parsers stay unit-testable.
 */

export type RemotePlatform = "linux" | "macos" | "windows" | "unix" | "unknown";

/** `uname -s` first, since it is silent and instant on every POSIX host. */
export const UNAME_PROBE_COMMAND = "uname -s 2>/dev/null";

/**
 * Fallback for Windows: `uname` is missing (cmd/PowerShell) unless the host
 * also ships Git Bash, so ask Windows directly. Both probes are short enough
 * to stay well under the exec command-length cap.
 */
export const WINDOWS_PROBE_COMMAND =
  'powershell.exe -NoLogo -NoProfile -NonInteractive -Command "(Get-CimInstance Win32_OperatingSystem).Caption"';

/** Last resort: `ver` exists in every cmd.exe, including Server Core. */
export const CMD_PROBE_COMMAND = "cmd /c ver";

/**
 * Map `uname -s` output onto a platform. MINGW/MSYS/CYGWIN mean a Git Bash or
 * MSYS shell on Windows — still Windows for the purpose of picking commands.
 */
export function classifyUnames(output: string): RemotePlatform {
  const text = output.trim().toUpperCase();
  if (!text) return "unknown";
  if (/^(MINGW|MSYS|CYGWIN)/.test(text)) return "windows";
  if (text.includes("LINUX")) return "linux";
  if (text.includes("DARWIN")) return "macos";
  if (/(FREEBSD|OPENBSD|NETBSD|SUNOS|AIX|UNIX)/.test(text)) return "unix";
  return "unknown";
}

/** True when the platform can run the POSIX command set. */
export function isPosix(platform: RemotePlatform): boolean {
  return platform === "linux" || platform === "macos" || platform === "unix";
}

/** True when the platform needs `ps`-compatible process listing exactly. */
export function supportsPsEtime(platform: RemotePlatform): boolean {
  return isPosix(platform);
}
