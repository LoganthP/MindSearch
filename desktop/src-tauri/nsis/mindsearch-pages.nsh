; MindSearch custom NSIS wizard pages (Screens 2 & 3)
; Screen 2: What MindSearch does
; Screen 3: Before installation

Var MsDialog
Var MsHeadingFont

Function PageMindSearchFeatures
  Call SkipIfPassive
  !insertmacro MUI_HEADER_TEXT "What MindSearch does" "Intelligent desktop search, grounded AI answers and connected knowledge."
  nsDialogs::Create 1018
  Pop $MsDialog
  ${If} $MsDialog == error
    Abort
  ${EndIf}

  CreateFont $MsHeadingFont "Segoe UI" 9 700

  ${NSD_CreateLabel} 0 0u 100% 18u "MindSearch turns the files on this computer and public web sources into a fast, private knowledge base."
  Pop $0

  ; Feature 1
  ${NSD_CreateLabel} 6u 22u 284u 12u "Search files across your computer"
  Pop $0
  SendMessage $0 ${WM_SETFONT} $MsHeadingFont 0
  ${NSD_CreateLabel} 14u 34u 276u 18u "Find documents, presentations, spreadsheets, code and images by meaning or exact words — even if you forgot the filename."
  Pop $0

  ; Feature 2
  ${NSD_CreateLabel} 6u 54u 284u 12u "Search information across the public internet"
  Pop $0
  SendMessage $0 ${WM_SETFONT} $MsHeadingFont 0
  ${NSD_CreateLabel} 14u 66u 276u 12u "Works out of the box with open public sources. No Docker or mandatory API keys required."
  Pop $0

  ; Feature 3
  ${NSD_CreateLabel} 6u 82u 284u 12u "Ask AI questions with verifiable citations"
  Pop $0
  SendMessage $0 ${WM_SETFONT} $MsHeadingFont 0
  ${NSD_CreateLabel} 14u 94u 276u 12u "Search My Library, The Web, or Both together with clear source citations next to every excerpt."
  Pop $0

  ; Feature 4
  ${NSD_CreateLabel} 6u 110u 284u 12u "Discover relationships in the Knowledge Graph"
  Pop $0
  SendMessage $0 ${WM_SETFONT} $MsHeadingFont 0
  ${NSD_CreateLabel} 14u 122u 276u 12u "Explore connected topics, projects, timelines and visual clusters in interactive 2D and 3D views."
  Pop $0

  nsDialogs::Show
FunctionEnd

Function PageMindSearchBeforeInstall
  Call SkipIfPassive
  !insertmacro MUI_HEADER_TEXT "Before installation" "Review storage locations, privacy, permissions and optional services."
  nsDialogs::Create 1018
  Pop $MsDialog
  ${If} $MsDialog == error
    Abort
  ${EndIf}

  CreateFont $MsHeadingFont "Segoe UI" 9 700

  ${NSD_CreateLabel} 6u 2u 284u 12u "Where application files are installed"
  Pop $0
  SendMessage $0 ${WM_SETFONT} $MsHeadingFont 0
  ${NSD_CreateLabel} 14u 14u 276u 18u "Program files install per-user (no administrator rights needed). You can customize the destination folder on the next screen."
  Pop $0

  ${NSD_CreateLabel} 6u 35u 284u 12u "Where your database and indexes are stored"
  Pop $0
  SendMessage $0 ${WM_SETFONT} $MsHeadingFont 0
  ${NSD_CreateLabel} 14u 47u 276u 18u "Your SQLite index, vectors, thumbnails and preferences live privately in %LOCALAPPDATA%\MindSearch and are preserved during upgrades."
  Pop $0

  ${NSD_CreateLabel} 6u 68u 284u 12u "Filesystem permissions"
  Pop $0
  SendMessage $0 ${WM_SETFONT} $MsHeadingFont 0
  ${NSD_CreateLabel} 14u 80u 276u 18u "Local indexing reads only the drives and folders you explicitly choose inside MindSearch. Original files are never modified or uploaded."
  Pop $0

  ${NSD_CreateLabel} 6u 101u 284u 12u "Internet search & optional AI providers"
  Pop $0
  SendMessage $0 ${WM_SETFONT} $MsHeadingFont 0
  ${NSD_CreateLabel} 14u 113u 276u 22u "Core local search works completely offline. Web search requires an internet connection. Optional providers (Brave, Tavily, OpenAI, Mistral) require your own key."
  Pop $0

  nsDialogs::Show
FunctionEnd
