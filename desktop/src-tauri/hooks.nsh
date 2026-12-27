; Branded Welcome, Header, and Finish configuration for MindSearch NSIS installer
!define MUI_HEADERIMAGE_RIGHT
!define MUI_WELCOMEPAGE_TITLE "Welcome to MindSearch Setup"
!define MUI_WELCOMEPAGE_TEXT "AI-powered desktop search and knowledge discovery.$\r$\n$\r$\nThis setup wizard will briefly explain what MindSearch does, show where your files and private index are stored, and guide you through installing MindSearch on this computer.$\r$\n$\r$\nNo Docker, separate Python runtime or mandatory API keys are required.$\r$\n$\r$\nClick Next to continue, or Cancel to exit Setup."

!macro NSIS_HOOK_PREFINISHPAGE
  !ifdef MUI_FINISHPAGE_TITLE
    !undef MUI_FINISHPAGE_TITLE
  !endif
  !define MUI_FINISHPAGE_TITLE "MindSearch is ready"
  !ifdef MUI_FINISHPAGE_TEXT
    !undef MUI_FINISHPAGE_TEXT
  !endif
  !define MUI_FINISHPAGE_TEXT "MindSearch has been installed on this computer.$\r$\n$\r$\nYour private local index and settings will be stored separately in %LOCALAPPDATA%\MindSearch and preserved across upgrades.$\r$\n$\r$\nChoose your options below and click Finish to close Setup."
  !ifdef MUI_FINISHPAGE_RUN_TEXT
    !undef MUI_FINISHPAGE_RUN_TEXT
  !endif
  !define MUI_FINISHPAGE_RUN_TEXT "Launch MindSearch now"
  !ifdef MUI_FINISHPAGE_SHOWREADME_TEXT
    !undef MUI_FINISHPAGE_SHOWREADME_TEXT
  !endif
  !define MUI_FINISHPAGE_SHOWREADME_TEXT "Create a Desktop shortcut"
!macroend

; The search service ends itself a moment after the window. Files it still uses
; cannot be replaced or removed, so close the app first and wait for it.
!macro WaitForService
  !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
  StrCpy $R9 0
  ${DoWhile} $R9 < 60
    ${IfNot} ${FileExists} "$INSTDIR\server\python\pythonw.exe"
      ${ExitDo}
    ${EndIf}
    ClearErrors
    FileOpen $R8 "$INSTDIR\server\python\pythonw.exe" a
    ${IfNot} ${Errors}
      FileClose $R8
      ${ExitDo}
    ${EndIf}
    Sleep 250
    IntOp $R9 $R9 + 1
  ${Loop}
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro WaitForService
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro WaitForService
!macroend
