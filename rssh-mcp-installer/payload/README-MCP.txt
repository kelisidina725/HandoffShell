RSSH with fixed stdio MCP entry
===============================

This folder holds RSSH 1.0.13 plus:

  rssh.exe              RSSH itself
  bin\rssh-cli.exe      command line client
  bin\rssh-mcp.exe      fixed stdio MCP entry
  liblzma-5.dll         runtime dependency of rssh.exe
  WebView2Loader.dll    runtime dependency of rssh.exe
  bin\liblzma-5.dll     runtime dependency of the two binaries in bin

MCP client configuration. The easiest route is the app itself: open
Settings -> Tools & extensions -> local Agent (MCP), where the fixed stdio
snippet is shown with a copy button. Or paste this by hand, using the full
path of bin\rssh-mcp.exe wherever you installed it:

{
  "mcpServers": {
    "rssh": {
      "command": "D:\\tools\\RSSH\\bin\\rssh-mcp.exe",
      "args": []
    }
  }
}

How it works: rssh-mcp.exe is started by the MCP client on demand. It finds
the single running RSSH frontend and bridges its MCP server to stdio, so no
port or token has to be configured. If no RSSH window is running, it exits
with an mcp_target_not_found error.

Closing the window: a dialog asks whether to quit or to keep running in the
notification area. Quitting drops every session; keeping it in the background
leaves SSH sessions, port forwards and the MCP bridge alive, and the tray icon
(left-click to reopen, right-click for the menu) brings the window back. Tick
"always keep running in the background" once, or flip the switch later in
Settings -> Appearance -> Window behaviour.

The terminal also has a bottom panel for quick commands, port forwards,
files, processes and network connections.

User data (profiles, sessions, keys, snippets) lives in %USERPROFILE%\.rssh
and is never touched by installing, upgrading or uninstalling.
