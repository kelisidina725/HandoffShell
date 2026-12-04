; RSSH + fixed stdio MCP entry — installer script.
;
; Behaviours this script exists to provide:
;   * scans the machine for an existing RSSH (registry in both views/hives,
;     then well-known folders) and pre-fills the directory page with it, so
;     re-running the package updates in place instead of scattering a second
;     copy -- the scan is silent, there is no "what we found" page to click past
;   * lets the user pick another directory, another set of shortcuts, and
;     whether the install folder joins the user PATH
;   * never performs an unbounded system-wide operation: the only broadcast it
;     needs is sent with SendMessageTimeout and SMTO_ABORTIFHUNG, so one hung
;     app cannot freeze the desktop (a plain SendMessage HWND_BROADCAST can)
;
; Build:  makensis installer.nsi            (normal package)
;         makensis /DTEST_MODE installer.nsi (sandbox package, no registry)

Unicode true

!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "nsDialogs.nsh"
!include "WinMessages.nsh"
!include "StrFunc.nsh"


!define APP_NAME "RSSH"
!define APP_VERSION "1.0.13-mcp"
!define APP_FILE_VERSION "1.0.13.0"
!define APP_PUBLISHER "rssh"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\RSSH"
!define APP_KEY "Software\RSSH"
!define DEFAULT_INSTALL_DIR "D:\tools\RSSH"

; Build-time constant: the folder this .nsi lives in. It used to be an
; absolute path, so a moved project kept writing packages back into the
; old tree -- easy to miss, because the build still "succeeds".
!define ROOT "${__FILEDIR__}"

!ifdef TEST_MODE
  !define OUT_NAME "rssh-1.0.13-mcp-setup-test.exe"
!else
  !define OUT_NAME "rssh-1.0.13-mcp-setup.exe"
!endif

Name "${APP_NAME} ${APP_VERSION}"
OutFile "${ROOT}\${OUT_NAME}"

!ifdef TEST_MODE
  !define BUILD_DEFAULT_DIR "${ROOT}\test-install"
!else
  !define BUILD_DEFAULT_DIR "${DEFAULT_INSTALL_DIR}"
!endif
InstallDir "${BUILD_DEFAULT_DIR}"

RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 64
SetOverwrite on

VIProductVersion "${APP_FILE_VERSION}"
VIAddVersionKey "ProductName" "RSSH with fixed stdio MCP entry"
VIAddVersionKey "CompanyName" "${APP_PUBLISHER}"
VIAddVersionKey "LegalCopyright" "Copyright (c) rssh"
VIAddVersionKey "FileDescription" "RSSH 1.0.13 installer with fixed stdio MCP entry"
VIAddVersionKey "FileVersion" "${APP_FILE_VERSION}"
VIAddVersionKey "ProductVersion" "${APP_FILE_VERSION}"

!define MUI_ICON "C:\Users\Admin\WorkBuddy\2026-12-04-10-10-40\rssh-src\icons\icon.ico"
!define MUI_UNICON "C:\Users\Admin\WorkBuddy\2026-12-04-10-10-40\rssh-src\icons\icon.ico"
!define MUI_ABORTWARNING

; ---------------------------------------------------------------------------
; State filled in by the detection pass
; ---------------------------------------------------------------------------
Var DirExplicit       ; "1" when /D was passed on the command line
Var LogFile           ; where the step log goes
Var LogT0             ; GetTickCount at the start, so steps are timestamped

; One line per step, appended to $LogFile. An install that hangs leaves the
; last completed step behind, which beats guessing after the fact.
!macro StepLog TEXT
  System::Call 'kernel32::GetTickCount() i .R0'
  IntOp $R1 $R0 - $LogT0
  FileOpen $R2 "$LogFile" a
  ; "a" does not reliably leave the pointer at EOF, so say it explicitly --
  ; without this every step overwrites the previous one from offset 0.
  FileSeek $R2 0 END
  FileWrite $R2 "[$R1 ms] ${TEXT}$\r$\n"
  FileClose $R2
!macroend

; Includes that emit code must come after the compressor settings above.
; Detection (vars, registry/folder scan, running check) lives in its own file
; so probe.nsi can exercise exactly the same code without a wizard.
!include "detect.nsh"

; Uninstaller-side string replace, generated from the shared StrFunc include.
; A test build never touches PATH, so it does not need this function.
!ifndef TEST_MODE
${UnStrRep}
!endif

; ---------------------------------------------------------------------------
; Pages
; ---------------------------------------------------------------------------
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_UNPAGE_FINISH

!insertmacro MUI_LANGUAGE "SimpChinese"

; DetectInstalled / DetectRunning come from detect.nsh.

; ---------------------------------------------------------------------------
; Startup: scan, then point the wizard at whatever we found
; ---------------------------------------------------------------------------
Function .onInit
  ; Step log first: if the install ever stalls again, this file says where.
  StrCpy $LogFile "$TEMP\rssh-install.log"
  FileOpen $0 "$LogFile" w
  FileWrite $0 "RSSH ${APP_VERSION} - install step log$\r$\n"
  FileClose $0
  System::Call 'kernel32::GetTickCount() i .R0'
  StrCpy $LogT0 $R0

  ; /D wins over everything. NSIS applies it to $INSTDIR but strips it from
  ; $CMDLINE, so ask Windows for the raw line instead of trusting $CMDLINE;
  ; a $INSTDIR that no longer matches the compiled default is the backup hint.
  StrCpy $DirExplicit "0"
  System::Call 'kernel32::GetCommandLineW() w .R9'
  ${StrStr} $R8 "$R9" "/D="
  ${If} $R8 == ""
    ${StrStr} $R8 "$R9" "/d="
  ${EndIf}
  ${If} $R8 != ""
    StrCpy $DirExplicit "1"
  ${ElseIf} $INSTDIR != "${BUILD_DEFAULT_DIR}"
    StrCpy $DirExplicit "1"
  ${EndIf}

  Call DetectInstalled
  Call DetectRunning

  !ifndef TEST_MODE
    ; Re-running the package updates the copy that is already here instead of
    ; dropping a second one next to it.
    ${If} $Detected == "1"
    ${AndIf} $DirExplicit == "0"
      StrCpy $INSTDIR $DetectedDir
    ${EndIf}
  !endif

  !insertmacro StepLog "detected=$Detected dir=$DetectedDir version=$DetectedVersion running=$Running"
FunctionEnd

; ---------------------------------------------------------------------------
; Sections
; ---------------------------------------------------------------------------

; Give the copy a chance to stop before overwriting a locked exe. With the
; checkbox set we close it; otherwise wait for the user, at most three times.
; Overwriting a running exe fails, so stop the copy first. No retry loop here:
; a loop that keeps re-spawning tasklist is exactly the shape that ends up
; looking like a hang, and one direct question is faster to act on anyway.
; Overwriting a running exe fails, so stop the copy first. No retry loop here:
; a loop that keeps re-spawning tasklist is exactly the shape that ends up
; looking like a hang, and one direct question is faster to act on anyway.
; Overwriting a running exe fails, so stop the copy first. No retry loop here:
; a loop that keeps re-spawning tasklist is exactly the shape that ends up
; looking like a hang, and one direct question is faster to act on anyway.
Function EnsureNotRunning
  Call DetectRunning
  ${If} $Running != "1"
    !insertmacro StepLog "rssh not running"
    Return
  ${EndIf}

  ${If} ${Silent}
    ; Unattended run: a dialog would wait forever, so close it and go on.
    !insertmacro StepLog "rssh running - closing it (silent)"
    nsExec::ExecToStack '"$SYSDIR\taskkill.exe" /IM rssh.exe /F'
    Pop $R0
    Pop $R1
    Sleep 800
    Return
  ${EndIf}

  MessageBox MB_YESNO|MB_ICONQUESTION "RSSH 正在运行，安装要覆盖它的文件。$\r$\n$\r$\n点「是」立即关闭 RSSH 并继续（未保存的内容会丢失）；$\r$\n点「否」退出安装，请手动关闭 RSSH 后再运行。" IDYES rssh_close_now
  Abort

  rssh_close_now:
  !insertmacro StepLog "rssh running - closing it (user confirmed)"
  nsExec::ExecToStack '"$SYSDIR\taskkill.exe" /IM rssh.exe /F'
  Pop $R0
  Pop $R1
  Sleep 800
FunctionEnd

Section "RSSH 程序（必需）" SecCore
  SectionIn RO
  SetShellVarContext current
  SetRegView 64
  SetOverwrite on

  Call EnsureNotRunning

  ; Remove the previous copy's files first: overwriting a running or partially
  ; written binary is less reliable than deleting and dropping a fresh one.
  Delete "$INSTDIR\rssh.exe"
  Delete "$INSTDIR\README-MCP.txt"
  ; rssh.exe is built with the GNU toolchain, so it loads two DLLs of its own.
  Delete "$INSTDIR\liblzma-5.dll"
  Delete "$INSTDIR\WebView2Loader.dll"
  Delete "$INSTDIR\bin\rssh-cli.exe"
  Delete "$INSTDIR\bin\rssh-mcp.exe"
  Delete "$INSTDIR\bin\liblzma-5.dll"
  !insertmacro StepLog "old files cleared"

  SetOutPath "$INSTDIR"
  File "${ROOT}\payload\rssh.exe"
  File "${ROOT}\payload\README-MCP.txt"
  File "${ROOT}\payload\liblzma-5.dll"
  File "${ROOT}\payload\WebView2Loader.dll"
  !insertmacro StepLog "rssh.exe written"

  SetOutPath "$INSTDIR\bin"
  File "${ROOT}\payload\bin\rssh-cli.exe"
  File "${ROOT}\payload\bin\rssh-mcp.exe"
  File "${ROOT}\payload\bin\liblzma-5.dll"
  !insertmacro StepLog "bin written"

  SetOutPath "$INSTDIR"

  WriteUninstaller "$INSTDIR\uninstall.exe"
  !insertmacro StepLog "uninstaller written"

  !ifndef TEST_MODE
    WriteRegStr HKCU "${UNINST_KEY}" "DisplayName" "RSSH (MCP)"
    WriteRegStr HKCU "${UNINST_KEY}" "DisplayVersion" "${APP_VERSION}"
    WriteRegStr HKCU "${UNINST_KEY}" "Publisher" "${APP_PUBLISHER}"
    WriteRegStr HKCU "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\rssh.exe,0"
    WriteRegStr HKCU "${UNINST_KEY}" "InstallLocation" "$INSTDIR"
    WriteRegStr HKCU "${UNINST_KEY}" "UninstallString" '"$INSTDIR\uninstall.exe"'
    WriteRegStr HKCU "${UNINST_KEY}" "QuietUninstallString" '"$INSTDIR\uninstall.exe" /S'
    WriteRegDWORD HKCU "${UNINST_KEY}" "NoModify" 1
    WriteRegDWORD HKCU "${UNINST_KEY}" "NoRepair" 1

    WriteRegStr HKCU "${APP_KEY}" "InstallDir" "$INSTDIR"
    WriteRegStr HKCU "${APP_KEY}" "Version" "${APP_VERSION}"
  !endif
  !insertmacro StepLog "registry written"
SectionEnd

Section "桌面快捷方式" SecDesktop
  SetShellVarContext current
  !ifndef TEST_MODE
    CreateShortcut "$DESKTOP\RSSH.lnk" "$INSTDIR\rssh.exe" "" "$INSTDIR\rssh.exe" 0
  !endif
  !insertmacro StepLog "desktop shortcut done"
SectionEnd

Section "开始菜单快捷方式" SecStartMenu
  SetShellVarContext current
  !ifndef TEST_MODE
    CreateDirectory "$SMPROGRAMS\RSSH"
    CreateShortcut "$SMPROGRAMS\RSSH\RSSH.lnk" "$INSTDIR\rssh.exe" "" "$INSTDIR\rssh.exe" 0
    CreateShortcut "$SMPROGRAMS\RSSH\卸载 RSSH.lnk" "$INSTDIR\uninstall.exe"
  !endif
  !insertmacro StepLog "start menu shortcuts done"
SectionEnd

; Optional, off by default: a user PATH edit is easy to make and annoying to
; undo, so it is opt-in and only ever appends.
Section /o "将 bin 目录加入用户 PATH（方便直接调用 rssh-mcp）" SecPath
  !ifndef TEST_MODE
  ReadRegStr $0 HKCU "Environment" "PATH"
  ${StrStr} $1 "$0" "$INSTDIR\bin"
  ${If} $1 == ""
    ${If} $0 == ""
      StrCpy $0 "$INSTDIR\bin"
    ${Else}
      StrCpy $0 "$0;$INSTDIR\bin"
    ${EndIf}
    WriteRegExpandStr HKCU "Environment" "PATH" "$0"
    WriteRegDWORD HKCU "${APP_KEY}" "PathAdded" 1
    !insertmacro StepLog "PATH appended"

    ; Let running programs know the environment changed -- with a hard ceiling.
    ; SMTO_ABORTIFHUNG (0x0002) returns immediately for windows that are not
    ; pumping messages, and the timeout caps the whole broadcast. A plain
    ; SendMessage to HWND_BROADCAST blocks the installer on every top-level
    ; window in the session, including hung ones, which is how an installer
    ; ends up freezing the desktop rather than just itself.
    System::Call 'user32::SendMessageTimeoutW(p 0xffff, i 0x001A, p 0, w "Environment", i 0x0002, i 1000, *i .R0)'
    !insertmacro StepLog "WM_SETTINGCHANGE broadcast returned"
  ${EndIf}
  !endif
SectionEnd

!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${SecCore} "RSSH 主程序、命令行工具 rssh-cli 和固定 stdio 的 MCP 入口 rssh-mcp。"
  !insertmacro MUI_DESCRIPTION_TEXT ${SecDesktop} "在当前用户的桌面创建一个 RSSH 快捷方式。"
  !insertmacro MUI_DESCRIPTION_TEXT ${SecStartMenu} "在开始菜单创建 RSSH 程序组，包含程序与卸载入口。"
  !insertmacro MUI_DESCRIPTION_TEXT ${SecPath} "把 $INSTDIR\bin 追加到当前用户的 PATH，之后在终端里可以直接运行 rssh-mcp。"
!insertmacro MUI_FUNCTION_DESCRIPTION_END

; The last line of the log. If a run stops earlier, the step before the hang is
; the one to look at.
Function .onInstSuccess
  !insertmacro StepLog "install completed"
FunctionEnd

; ---------------------------------------------------------------------------
; Uninstall
; ---------------------------------------------------------------------------
Section "Uninstall"
  SetShellVarContext current
  SetRegView 64

  !ifndef TEST_MODE
  ; Only remove the PATH entry when this installer is the one that added it.
  ReadRegDWORD $0 HKCU "${APP_KEY}" "PathAdded"
  ${If} $0 == 1
    ReadRegStr $1 HKCU "Environment" "PATH"
    ${If} $1 != ""
      ${UnStrRep} $2 "$1" ";$INSTDIR\bin" ""
      ${If} $2 == "$1"
        ${UnStrRep} $2 "$1" "$INSTDIR\bin;" ""
      ${EndIf}
      ${If} $2 != "$1"
        WriteRegExpandStr HKCU "Environment" "PATH" "$2"
        ; Same bounded broadcast as the installer: never block on a hung window.
        System::Call 'user32::SendMessageTimeoutW(p 0xffff, i 0x001A, p 0, w "Environment", i 0x0002, i 1000, *i .R0)'
      ${EndIf}
    ${EndIf}
  ${EndIf}
  !endif

  Delete "$INSTDIR\rssh.exe"
  Delete "$INSTDIR\README-MCP.txt"
  Delete "$INSTDIR\liblzma-5.dll"
  Delete "$INSTDIR\WebView2Loader.dll"
  Delete "$INSTDIR\bin\rssh-cli.exe"
  Delete "$INSTDIR\bin\rssh-mcp.exe"
  Delete "$INSTDIR\bin\liblzma-5.dll"
  Delete "$INSTDIR\uninstall.exe"

  !ifndef TEST_MODE
    Delete "$DESKTOP\RSSH.lnk"
    Delete "$SMPROGRAMS\RSSH\RSSH.lnk"
    Delete "$SMPROGRAMS\RSSH\卸载 RSSH.lnk"
    Delete "$SMPROGRAMS\RSSH.lnk"
    RMDir "$SMPROGRAMS\RSSH"
  !endif

  !ifndef TEST_MODE
    DeleteRegKey HKCU "${UNINST_KEY}"
    DeleteRegKey HKCU "${APP_KEY}"
  !endif

  RMDir "$INSTDIR\bin"
  RMDir "$INSTDIR"
SectionEnd
