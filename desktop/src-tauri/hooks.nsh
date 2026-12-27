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
