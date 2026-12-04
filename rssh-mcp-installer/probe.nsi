; Verification probe: runs the installer's detection code without any UI and
; writes the result next to itself. Kept in the build folder, not shipped.
Unicode true

!include "LogicLib.nsh"

Name "rssh-detect-probe"
OutFile "C:\Users\Admin\WorkBuddy\2026-12-04-10-10-40\rssh-mcp-installer\probe.exe"
RequestExecutionLevel user
SilentInstall silent
SetCompressor /SOLID lzma

!include "detect.nsh"

Section
  Call DetectInstalled
  Call DetectRunning

  FileOpen $0 "$EXEDIR\probe-result.txt" w
  FileWrite $0 "detected=$Detected$\r$\n"
  FileWrite $0 "dir=$DetectedDir$\r$\n"
  FileWrite $0 "version=$DetectedVersion$\r$\n"
  FileWrite $0 "name=$DetectedName$\r$\n"
  FileWrite $0 "source=$DetectedSource$\r$\n"
  FileWrite $0 "running=$Running$\r$\n"
  FileWrite $0 "instdir=$INSTDIR$\r$\n"
  FileWrite $0 "cmdline=$CMDLINE$\r$\n"
  FileClose $0
SectionEnd
