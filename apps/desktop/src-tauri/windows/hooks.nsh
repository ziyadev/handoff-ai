; Hooks of the Windows installer (tauri.conf.json > bundle.windows.nsis).
;
; Windows caches a shortcut's picture by the file it comes from. The app is
; always the same handoff-desktop.exe, so after an update the desktop, Start
; and taskbar kept the old logo. The icon is therefore also installed as its
; own file, and every shortcut points at it. When the drawing changes, raise
; the number in ICON_FILE: a new name is never in the cache.

!include "Win\COM.nsh"
!include "Win\Propkey.nsh"

!define HANDOFF_WINDOWS_DIR "${__FILEDIR__}"
!define ICON_FILE "handoff-2.ico"
!define TASKBAR_DIR "$APPDATA\Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar"
!define SHCNE_ASSOCCHANGED 0x08000000

; Gives one existing shortcut the new icon and keeps everything else in it.
!macro HANDOFF_SHORTCUT_ICON LINK
  ${If} ${FileExists} "${LINK}"
    !insertmacro ComHlpr_CreateInProcInstance ${CLSID_ShellLink} ${IID_IShellLink} r0 ""
    ${If} $0 P<> 0
      ${IUnknown::QueryInterface} $0 '("${IID_IPersistFile}", .r1)'
      ${If} $1 P<> 0
        ${IPersistFile::Load} $1 '("${LINK}", ${STGM_READWRITE})'
        ${IShellLink::SetIconLocation} $0 '("$INSTDIR\${ICON_FILE}", 0)'
        ${IPersistFile::Save} $1 '("${LINK}", 1)'
        ${IUnknown::Release} $1 ""
      ${EndIf}
      ${IUnknown::Release} $0 ""
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  Push $0
  Push $1
  SetOutPath "$INSTDIR"
  Delete "$INSTDIR\handoff-*.ico"
  File "/oname=${ICON_FILE}" "${HANDOFF_WINDOWS_DIR}\..\icons\handoff.ico"
  !insertmacro HANDOFF_SHORTCUT_ICON "$DESKTOP\${PRODUCTNAME}.lnk"
  !insertmacro HANDOFF_SHORTCUT_ICON "$SMPROGRAMS\${PRODUCTNAME}.lnk"
  !insertmacro HANDOFF_SHORTCUT_ICON "${TASKBAR_DIR}\${PRODUCTNAME}.lnk"
  WriteRegStr SHCTX "${UNINSTKEY}" "DisplayIcon" "$\"$INSTDIR\${ICON_FILE}$\""
  System::Call 'shell32::SHChangeNotify(i ${SHCNE_ASSOCCHANGED}, i 0, p 0, p 0)'
  Pop $1
  Pop $0
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  Delete "$INSTDIR\handoff-*.ico"
!macroend
