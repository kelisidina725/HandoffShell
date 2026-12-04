/**
 * Remote process listing: command construction + output parsing.
 *
 * Both platforms are flattened into the same tab-separated shape so a single
 * parser (and a single table) covers them:
 *   pid <TAB> user <TAB> cpu% <TAB> mem% <TAB> etime <TAB> command <TAB> details
 *
 * No Tauri imports here — the panels call `execRemote` separately.
 */

import { isPosix, type RemotePlatform } from "./platform";

export interface ProcessRow {
  /** PID as reported by the host; kept as a string so the UI never re-formats. */
  pid: string;
  user: string;
  /** Percent CPU. Windows reports 0 when the perf counter is unavailable. */
  cpu: number;
  /** Percent of physical memory. */
  mem: number;
  /** `[[dd-]hh:]mm:ss`, empty when the host refused to say. */
  etime: string;
  /** Executable name (no arguments) — the column the operator scans first. */
  command: string;
  /** Full command line (POSIX) or image path (Windows); shown muted. */
  details: string;
}

/** POSIX: `--no-headers` where supported, plain `ps` otherwise (header is skipped by the parser). */
export const POSIX_PROCESS_COMMAND =
  "ps -eo pid,user,pcpu,pmem,etime,comm,args --no-headers 2>/dev/null || " +
  "ps -eo pid,user,pcpu,pmem,etime,comm,args";

const PS_BASE64_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/**
 * PowerShell `-EncodedCommand` takes base64 of UTF-16LE. Encoding by hand keeps
 * the script readable in source (no `\u0000` splicing) and sidesteps the
 * quoting rules of cmd and PowerShell, whichever one SSH lands in.
 */
export function encodePowerShell(script: string): string {
  const bytes = new Uint8Array(script.length * 2);
  for (let i = 0; i < script.length; i += 1) {
    const code = script.charCodeAt(i);
    bytes[i * 2] = code & 0xff;
    bytes[(i * 2) + 1] = code >> 8;
  }
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += PS_BASE64_ALPHABET[b0 >> 2];
    out += PS_BASE64_ALPHABET[((b0 & 0x03) << 4) | (b1 >> 4)];
    out += i + 1 < bytes.length ? PS_BASE64_ALPHABET[((b1 & 0x0f) << 2) | (b2 >> 6)] : "=";
    out += i + 2 < bytes.length ? PS_BASE64_ALPHABET[b2 & 0x3f] : "=";
  }
  return out;
}

/** Wrap a PowerShell script for a single-shot exec on any Windows shell. */
export function powershellCommand(script: string): string {
  return `powershell.exe -NoLogo -NoProfile -NonInteractive -EncodedCommand ${encodePowerShell(script)}`;
}

/**
 * Windows process snapshot. `Get-Process` alone has no CPU percentage, so the
 * perf counter table is read once and joined by PID; when the counters are
 * disabled the column degrades to 0 instead of failing the whole panel.
 */
const WINDOWS_PROCESS_SCRIPT = [
  "$ErrorActionPreference='SilentlyContinue'",
  "try { [Console]::OutputEncoding=New-Object System.Text.UTF8Encoding($false) } catch {}",
  "$sep=[char]9",
  "$total=0.0",
  "$cs=Get-CimInstance Win32_ComputerSystem",
  "if($cs){ $total=[double]$cs.TotalPhysicalMemory }",
  "$cpu=@{}",
  "Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | ForEach-Object {",
  "  $key=[int]$_.IDProcess",
  "  if($key -gt 0){ $cpu[$key]=[double]$_.PercentProcessorTime }",
  "}",
  "foreach($proc in (Get-Process)){",
  "  $procId=[int]$proc.Id",
  "  $c=0",
  "  if($cpu.ContainsKey($procId)){ $c=$cpu[$procId] }",
  "  $m=0",
  "  if($total -gt 0 -and $null -ne $proc.WorkingSet64){ $m=[math]::Round(100.0*[double]$proc.WorkingSet64/$total,1) }",
  "  $e=''",
  "  if($null -ne $proc.StartTime){",
  "    $s=(Get-Date)-$proc.StartTime",
  "    if($s.Days -gt 0){ $e='{0}-{1:00}:{2:00}:{3:00}' -f $s.Days,$s.Hours,$s.Minutes,$s.Seconds }",
  "    else { $e='{0:00}:{1:00}:{2:00}' -f $s.Hours,$s.Minutes,$s.Seconds }",
  "  }",
  "  $path=''",
  "  if($proc.Path){ $path=[string]$proc.Path }",
  "  Write-Output (@($procId,'-',$c,$m,$e,[string]$proc.ProcessName,$path) -join $sep)",
  "}",
].join("\n");

export const WINDOWS_PROCESS_COMMAND = powershellCommand(WINDOWS_PROCESS_SCRIPT);

export function processCommand(platform: RemotePlatform): string | null {
  if (isPosix(platform)) return POSIX_PROCESS_COMMAND;
  if (platform === "windows") return WINDOWS_PROCESS_COMMAND;
  return null;
}

const PROCESS_LINE =
  /^(\d+)\s+(\S+)\s+([\d.]+)\s+([\d.]+)\s+(\S+)\s+(\S+)(?:\s+(.*))?$/;

/**
 * Parse one snapshot. Lines that are not a process record (a header on hosts
 * where `--no-headers` is unsupported, kernel threads with no args) still
 * match as long as the first six columns are present.
 */
export function parseProcessList(output: string): ProcessRow[] {
  const rows: ProcessRow[] = [];
  for (const raw of output.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const match = PROCESS_LINE.exec(line);
    if (!match) continue;
    const cpu = Number.parseFloat(match[3]);
    const mem = Number.parseFloat(match[4]);
    rows.push({
      pid: match[1],
      user: match[2],
      cpu: Number.isFinite(cpu) ? cpu : 0,
      mem: Number.isFinite(mem) ? mem : 0,
      etime: match[5],
      command: match[6],
      details: (match[7] ?? "").trim(),
    });
  }
  return rows;
}

/** `term` asks the process to exit; `kill` cannot be caught or ignored. */
export type KillMode = "term" | "kill";

/**
 * Only POSIX hosts have a second, harder signal. `taskkill /F` is already the
 * only way to end a console process on Windows, so offering "force" there
 * would promise a difference that does not exist.
 */
export function supportsForceKill(platform: RemotePlatform): boolean {
  return isPosix(platform);
}

/** Terminate one process. Refuses anything that is not a plausible PID. */
export function killProcessCommand(
  platform: RemotePlatform,
  pid: string,
  mode: KillMode = "term",
): string | null {
  const raw = pid.trim();
  if (!/^\d+$/.test(raw)) return null;
  const value = Number.parseInt(raw, 10);
  // 0 signals the whole process group and 1 is init — neither is ever the row
  // the operator picked, and signalling them is destructive beyond the click.
  if (!Number.isSafeInteger(value) || value <= 1) return null;
  if (isPosix(platform)) return mode === "kill" ? `kill -KILL ${value}` : `kill -TERM ${value}`;
  if (platform === "windows") return `taskkill.exe /PID ${value} /T /F`;
  return null;
}
