; Shared detection: "is RSSH already installed, where, and which version?"
;
; Split out of the installer so a small probe executable can exercise the same
; code without a wizard. Both the installer and probe.nsi include this file.
;
; Results:
;   $Detected        "1" when a copy was found
;   $DetectedDir     its directory (never quoted)
;   $DetectedVersion DisplayVersion from the registry, or the exe's file version
;   $DetectedName    DisplayName from the registry, or "RSSH"
;   $DetectedSource  "registry" or "files"
;   $Running         "1" when rssh.exe is running right now

!include "LogicLib.nsh"
!include "FileFunc.nsh"
!include "StrFunc.nsh"

${StrStr}

!define RSSH_UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\RSSH"
!define RSSH_DEFAULT_DIR "D:\tools\RSSH"

Var Detected
Var DetectedDir
Var DetectedVersion
Var DetectedName
Var DetectedSource
Var Running

; Read one uninstall key. InstallLocation is quoted by some installers (the
; upstream RSSH 1.0.13 one is), so the quotes come off before the path is used.
!macro __RsshTryRegistry ROOT_KEY VIEW
  ${If} $Detected == "0"
    SetRegView ${VIEW}
    ReadRegStr $R1 ${ROOT_KEY} "${RSSH_UNINST_KEY}" "InstallLocation"
    ${If} $R1 != ""
      StrCpy $R2 $R1 1
      ${If} $R2 == '"'
        StrCpy $R1 $R1 -1 1
      ${EndIf}
      StrCpy $R2 $R1 1 -1
      ${If} $R2 == '"'
        StrCpy $R1 $R1 -1
      ${EndIf}
      ${If} $R1 != ""
      ${AndIf} ${FileExists} "$R1\rssh.exe"
        StrCpy $DetectedDir "$R1"
        StrCpy $Detected "1"
        StrCpy $DetectedSource "registry"
        ReadRegStr $DetectedVersion ${ROOT_KEY} "${RSSH_UNINST_KEY}" "DisplayVersion"
        ReadRegStr $DetectedName ${ROOT_KEY} "${RSSH_UNINST_KEY}" "DisplayName"
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

; Fall back to folders a previous copy may live in when the uninstall key is
; gone (unpacked by hand, or cleaned by a third-party uninstaller).
!macro __RsshTryDir DIR
  ${If} $Detected == "0"
    ${If} ${FileExists} "${DIR}\rssh.exe"
      StrCpy $DetectedDir "${DIR}"
      StrCpy $Detected "1"
      StrCpy $DetectedSource "files"
    ${EndIf}
  ${EndIf}
!macroend

Function DetectInstalled
  StrCpy $Detected "0"
  StrCpy $DetectedDir ""
  StrCpy $DetectedVersion ""
  StrCpy $DetectedName ""
  StrCpy $DetectedSource ""

  !insertmacro __RsshTryRegistry HKCU 64
  !insertmacro __RsshTryRegistry HKCU 32
  !insertmacro __RsshTryRegistry HKLM 64
  !insertmacro __RsshTryRegistry HKLM 32

  !insertmacro __RsshTryDir "${RSSH_DEFAULT_DIR}"
  !insertmacro __RsshTryDir "$LOCALAPPDATA\Programs\RSSH"
  !insertmacro __RsshTryDir "$PROGRAMFILES64\RSSH"
  !insertmacro __RsshTryDir "$PROGRAMFILES32\RSSH"

  ${If} $Detected == "1"
  ${AndIf} $DetectedVersion == ""
    ${GetFileVersion} "$DetectedDir\rssh.exe" $DetectedVersion
    ; GetFileVersion reports four parts; drop a trailing ".0" so it reads like
    ; the version shown in Apps & features.
    StrCpy $R0 $DetectedVersion 2 -2
    ${If} $R0 == ".0"
      StrCpy $DetectedVersion $DetectedVersion -2
    ${EndIf}
  ${EndIf}
  ${If} $DetectedName == ""
    StrCpy $DetectedName "RSSH"
  ${EndIf}
FunctionEnd

; tasklist exists on every supported Windows, and its CSV row for our image is
; the cheapest "is it running" signal available without a plugin.
Function DetectRunning
  StrCpy $Running "0"
  nsExec::ExecToStack '"$SYSDIR\tasklist.exe" /FI "IMAGENAME eq rssh.exe" /NH'
  Pop $R0
  Pop $R1
  ${StrStr} $R2 "$R1" "rssh.exe"
  ${If} $R2 != ""
    StrCpy $Running "1"
  ${EndIf}
FunctionEnd
