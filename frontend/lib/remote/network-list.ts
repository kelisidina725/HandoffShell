/**
 * Remote socket listing: command construction + output parsing.
 *
 * Rows are normalized to one shape for both platforms so the panel renders a
 * single table:
 *   proto | local address | peer address | state | pid | process
 *
 * POSIX uses `ss` (iproute2). Its column layout has been stable for a decade
 * and needs no remote-side `awk`, so the sections are separated by markers and
 * parsed here — one format fewer to maintain than a shell-formatted variant.
 */

import { isPosix, type RemotePlatform } from "./platform";
import { powershellCommand } from "./process-list";

export interface NetworkRow {
  /** Lowercase `tcp` / `udp`. */
  proto: string;
  /** Local `address:port` exactly as the host printed it. */
  local: string;
  /** Peer `address:port`, or `-` for listeners. */
  remote: string;
  /** `LISTEN`, `ESTAB`, `UNCONN`, ... normalized to upper case. */
  state: string;
  /** Owner PID, empty when the host withheld it (needs root on Linux). */
  pid: string;
  /** Owner process name, empty when unknown. */
  process: string;
}

const SECTION_TCP = "@@rssh-tcp";
const SECTION_UDP = "@@rssh-udp";
const SECTION_EST = "@@rssh-est";

/** 400 rows per section keeps a busy host inside the exec output cap. */
export const POSIX_NETWORK_COMMAND = [
  `echo ${SECTION_TCP}`,
  `ss -Htlnp 2>/dev/null | head -n 400`,
  `echo ${SECTION_UDP}`,
  `ss -Hulnp 2>/dev/null | head -n 400`,
  `echo ${SECTION_EST}`,
  `ss -Htnp state established 2>/dev/null | head -n 400`,
].join("; ");

/**
 * Windows: `netstat -ano` is the only listing available on every edition,
 * including Server Core, so it is the source and the PID→name join happens
 * remotely. Everything is emitted as `proto<TAB>local<TAB>peer<TAB>state<TAB>pid<TAB>name`.
 */
const WINDOWS_NETWORK_SCRIPT = [
  "$ErrorActionPreference='SilentlyContinue'",
  "try { [Console]::OutputEncoding=New-Object System.Text.UTF8Encoding($false) } catch {}",
  "$sep=[char]9",
  "$names=@{}",
  "Get-Process | ForEach-Object { $names[[int]$_.Id]=[string]$_.ProcessName }",
  "foreach($line in (& netstat.exe -ano)){",
  "  if($line -match '^\\s*(TCP)\\s+(\\S+)\\s+(\\S+)\\s+(\\S+)\\s+(\\d+)\\s*$'){",
  "    $owner=$names[[int]$Matches[5]]",
  "    if([string]::IsNullOrWhiteSpace($owner)){ $owner='-' }",
  "    Write-Output (@('tcp',$Matches[2],$Matches[3],$Matches[4],$Matches[5],$owner) -join $sep)",
  "  } elseif($line -match '^\\s*(UDP)\\s+(\\S+)\\s+(\\S+)\\s+(\\d+)\\s*$'){",
  "    $owner=$names[[int]$Matches[4]]",
  "    if([string]::IsNullOrWhiteSpace($owner)){ $owner='-' }",
  "    Write-Output (@('udp',$Matches[2],$Matches[3],'-',$Matches[4],$owner) -join $sep)",
  "  }",
  "}",
].join("\n");

export const WINDOWS_NETWORK_COMMAND = powershellCommand(WINDOWS_NETWORK_SCRIPT);

export function networkCommand(platform: RemotePlatform): string | null {
  if (isPosix(platform)) return POSIX_NETWORK_COMMAND;
  if (platform === "windows") return WINDOWS_NETWORK_COMMAND;
  return null;
}

/** `users:(("sshd",pid=812,fd=3),("sshd",pid=813,fd=4))` → first owner only. */
function ownerFromSs(processField: string): { pid: string; process: string } {
  const match = /\(\("([^"]*)",pid=(\d+)/.exec(processField);
  if (!match) return { pid: "", process: "" };
  return { pid: match[2], process: match[1] };
}

const SS_LINE = /^(\S+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S+)(?:\s+(.*))?$/;

/** Parse the sectioned `ss` output produced by `POSIX_NETWORK_COMMAND`. */
export function parsePosixNetwork(output: string): NetworkRow[] {
  const rows: NetworkRow[] = [];
  let proto = "tcp";
  let established = false;
  for (const raw of output.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line === SECTION_TCP) { proto = "tcp"; established = false; continue; }
    if (line === SECTION_UDP) { proto = "udp"; established = false; continue; }
    if (line === SECTION_EST) { proto = "tcp"; established = true; continue; }
    const match = SS_LINE.exec(line);
    if (!match) continue;
    const owner = ownerFromSs(match[6] ?? "");
    const state = match[1].toUpperCase();
    rows.push({
      proto,
      local: match[4],
      // Listening sockets always report a wildcard peer; a dash reads better
      // than `0.0.0.0:*` in a narrow table.
      remote: established ? match[5] : "-",
      state,
      pid: owner.pid,
      process: owner.process,
    });
  }
  return rows;
}

/** Parse the tab-separated Windows payload produced by `WINDOWS_NETWORK_COMMAND`. */
export function parseWindowsNetwork(output: string): NetworkRow[] {
  const rows: NetworkRow[] = [];
  for (const raw of output.split(/\r?\n/)) {
    if (!raw.includes("\t")) continue;
    const fields = raw.split("\t").map((field) => field.trim());
    if (fields.length < 6) continue;
    const [proto, local, remote, state, pid, process] = fields;
    if (proto !== "tcp" && proto !== "udp") continue;
    rows.push({
      proto,
      local,
      remote: remote === "*:*" || remote === "" ? "-" : remote,
      state: state === "-" ? "" : state.toUpperCase(),
      pid,
      process: process === "-" || process === "" ? "" : process,
    });
  }
  return rows;
}

export function parseNetworkOutput(output: string, platform: RemotePlatform): NetworkRow[] {
  if (platform === "windows") return parseWindowsNetwork(output);
  return parsePosixNetwork(output);
}

/** Port only, for the compact column: `0.0.0.0:22` / `[::]:22` → `22`. */
export function portOf(address: string): string {
  const index = address.lastIndexOf(":");
  return index < 0 ? address : address.slice(index + 1);
}
