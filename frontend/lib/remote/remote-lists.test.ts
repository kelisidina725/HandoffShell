import { describe, expect, it } from "vitest";
import { classifyUnames, isPosix } from "./platform";
import {
  killProcessCommand,
  parseProcessList,
  powershellCommand,
  processCommand,
  supportsForceKill,
  WINDOWS_PROCESS_COMMAND,
} from "./process-list";
import {
  networkCommand,
  parseNetworkOutput,
  parsePosixNetwork,
  parseWindowsNetwork,
  portOf,
  POSIX_NETWORK_COMMAND,
} from "./network-list";

describe("classifyUnames", () => {
  it("maps the platforms a POSIX host can report", () => {
    expect(classifyUnames("Linux\n")).toBe("linux");
    expect(classifyUnames("Darwin")).toBe("macos");
    expect(classifyUnames("FreeBSD")).toBe("unix");
  });

  it("treats Git Bash and MSYS on Windows as Windows", () => {
    expect(classifyUnames("MINGW64_NT-10.0-19045")).toBe("windows");
    expect(classifyUnames("MSYS_NT-10.0")).toBe("windows");
    expect(classifyUnames("CYGWIN_NT-10.0")).toBe("windows");
  });

  it("returns unknown for a shell that answered nothing", () => {
    expect(classifyUnames("")).toBe("unknown");
    expect(classifyUnames("   \n")).toBe("unknown");
    expect(classifyUnames("Windows_NT")).toBe("unknown");
  });

  it("keeps the POSIX command set limited to real POSIX shells", () => {
    expect(isPosix("linux")).toBe(true);
    expect(isPosix("macos")).toBe(true);
    expect(isPosix("windows")).toBe(false);
    expect(isPosix("unknown")).toBe(false);
  });
});

describe("processCommand", () => {
  it("has no command for an undetected platform", () => {
    expect(processCommand("unknown")).toBeNull();
    expect(networkCommand("unknown")).toBeNull();
  });

  it("stays inside the 4096-byte backend command cap", () => {
    expect(WINDOWS_PROCESS_COMMAND.length).toBeLessThan(4096);
    expect(networkCommand("windows")!.length).toBeLessThan(4096);
    expect(POSIX_NETWORK_COMMAND.length).toBeLessThan(4096);
  });
});

describe("powershellCommand", () => {
  it("encodes the script as base64 of UTF-16LE, as -EncodedCommand expects", () => {
    const script = "Write-Output 'h\u00e9llo'";
    const command = powershellCommand(script);
    expect(command.startsWith("powershell.exe -NoLogo -NoProfile -NonInteractive -EncodedCommand ")).toBe(true);
    const encoded = command.slice(command.lastIndexOf(" ") + 1);
    const decoded = Buffer.from(encoded, "base64").toString("utf16le");
    expect(decoded).toBe(script);
  });
});

describe("parseProcessList", () => {
  it("parses ps --no-headers output", () => {
    const rows = parseProcessList(
      [
        "    1 root      0.0  0.1  3-04:12:33 systemd /sbin/init splash",
        " 4242 www-data  1.5  2.4    12:03 nginx nginx: worker process",
      ].join("\n"),
    );
    expect(rows).toEqual([
      { pid: "1", user: "root", cpu: 0, mem: 0.1, etime: "3-04:12:33", command: "systemd", details: "/sbin/init splash" },
      { pid: "4242", user: "www-data", cpu: 1.5, mem: 2.4, etime: "12:03", command: "nginx", details: "nginx: worker process" },
    ]);
  });

  it("drops the header on hosts without --no-headers", () => {
    const rows = parseProcessList(
      ["  PID USER %CPU %MEM ELAPSED COMMAND COMMAND", "  17 root 0.1 0.2 01:02:03 kthreadd [kthreadd]"].join("\n"),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].pid).toBe("17");
  });

  it("parses the tab-separated Windows payload", () => {
    const rows = parseProcessList(
      [
        "812\t-\t0\t0.4\t1-02:03:04\tsvchost",
        "4242\t-\t2.5\t1.1\t00:12:33\tsshd\tC:\\Windows\\System32\\OpenSSH\\sshd.exe",
      ].join("\r\n"),
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({ pid: "812", user: "-", cpu: 0, mem: 0.4, etime: "1-02:03:04", command: "svchost", details: "" });
    expect(rows[1]).toMatchObject({ pid: "4242", cpu: 2.5, command: "sshd", details: "C:\\Windows\\System32\\OpenSSH\\sshd.exe" });
  });

  it("ignores noise and empty lines", () => {
    expect(parseProcessList("\n\nnot a process\n")).toEqual([]);
  });
});

describe("killProcessCommand", () => {
  it("refuses PIDs that are not a single positive integer", () => {
    expect(killProcessCommand("linux", "0")).toBeNull();
    expect(killProcessCommand("linux", "1")).toBeNull();
    expect(killProcessCommand("linux", "abc")).toBeNull();
    expect(killProcessCommand("linux", "12; rm -rf /")).toBeNull();
    expect(killProcessCommand("linux", "-9")).toBeNull();
  });

  it("builds a graceful signal on POSIX and a forced kill on Windows", () => {
    expect(killProcessCommand("linux", "4242")).toBe("kill -TERM 4242");
    expect(killProcessCommand("windows", "4242")).toBe("taskkill.exe /PID 4242 /T /F");
    expect(killProcessCommand("unknown", "4242")).toBeNull();
  });

  it("escalates to SIGKILL only where a second signal exists", () => {
    expect(killProcessCommand("linux", "4242", "kill")).toBe("kill -KILL 4242");
    expect(killProcessCommand("macos", " 4242 ", "kill")).toBe("kill -KILL 4242");
    // taskkill /F is already the hardest option Windows offers.
    expect(killProcessCommand("windows", "4242", "kill")).toBe("taskkill.exe /PID 4242 /T /F");
    expect(supportsForceKill("linux")).toBe(true);
    expect(supportsForceKill("windows")).toBe(false);
    expect(supportsForceKill("unknown")).toBe(false);
  });

  it("applies the PID guard to the forced mode too", () => {
    expect(killProcessCommand("linux", "1", "kill")).toBeNull();
    expect(killProcessCommand("linux", "0", "kill")).toBeNull();
    expect(killProcessCommand("linux", "42 9", "kill")).toBeNull();
  });
});

describe("parsePosixNetwork", () => {
  const output = [
    "@@rssh-tcp",
    "LISTEN 0      4096   0.0.0.0:22      0.0.0.0:*    users:((\"sshd\",pid=812,fd=3))",
    "LISTEN 0      511    127.0.0.1:80    0.0.0.0:*    users:((\"nginx\",pid=900,fd=6))",
    "@@rssh-udp",
    "UNCONN 0      0      0.0.0.0:68      0.0.0.0:*",
    "@@rssh-est",
    "ESTAB  0      0      10.0.0.5:22     10.0.0.9:51514 users:((\"sshd\",pid=1200,fd=4))",
  ].join("\n");

  it("splits sections and reads the owner out of the users: field", () => {
    const rows = parsePosixNetwork(output);
    expect(rows).toHaveLength(4);
    expect(rows[0]).toEqual({ proto: "tcp", local: "0.0.0.0:22", remote: "-", state: "LISTEN", pid: "812", process: "sshd" });
    expect(rows[2]).toEqual({ proto: "udp", local: "0.0.0.0:68", remote: "-", state: "UNCONN", pid: "", process: "" });
    expect(rows[3]).toEqual({ proto: "tcp", local: "10.0.0.5:22", remote: "10.0.0.9:51514", state: "ESTAB", pid: "1200", process: "sshd" });
  });

  it("keeps a row whose owner is hidden by permissions", () => {
    const rows = parsePosixNetwork("@@rssh-tcp\nLISTEN 0 511 127.0.0.1:5432 0.0.0.0:*");
    expect(rows).toEqual([
      { proto: "tcp", local: "127.0.0.1:5432", remote: "-", state: "LISTEN", pid: "", process: "" },
    ]);
  });

  it("returns nothing when ss is missing", () => {
    expect(parsePosixNetwork("@@rssh-tcp\n@@rssh-udp\n@@rssh-est\n")).toEqual([]);
  });
});

describe("parseWindowsNetwork", () => {
  it("parses the tab-separated netstat join", () => {
    const rows = parseWindowsNetwork(
      [
        "tcp\t0.0.0.0:135\t0.0.0.0:0\tLISTENING\t1024\tsvchost",
        "udp\t0.0.0.0:500\t*:*\t-\t1120\tlsass",
        "garbage line without tabs",
      ].join("\r\n"),
    );
    expect(rows).toEqual([
      { proto: "tcp", local: "0.0.0.0:135", remote: "0.0.0.0:0", state: "LISTENING", pid: "1024", process: "svchost" },
      { proto: "udp", local: "0.0.0.0:500", remote: "-", state: "", pid: "1120", process: "lsass" },
    ]);
  });
});

describe("parseNetworkOutput", () => {
  it("routes by platform", () => {
    expect(parseNetworkOutput("tcp\t1.2.3.4:5\t-\tLISTENING\t7\tsrv", "windows").length).toBe(1);
    expect(parseNetworkOutput(POSIX_NETWORK_COMMAND.length ? "@@rssh-tcp\nLISTEN 0 1 0.0.0.0:22 0.0.0.0:*" : "", "linux").length).toBe(1);
  });
});

describe("portOf", () => {
  it("extracts the trailing port", () => {
    expect(portOf("0.0.0.0:22")).toBe("22");
    expect(portOf("[::]:8080")).toBe("8080");
    expect(portOf("nonsense")).toBe("nonsense");
  });
});
