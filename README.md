# MindSearch

MindSearch is a local desktop search and research application. The Tauri 2 shell launches a private, bundled Python engine on loopback. React and TypeScript run in the system webview. SQLite FTS5 provides text search, LanceDB holds optional model vectors, and Three.js renders the spatial graph. The installed app needs no separate Python installation, container or hosted backend.

## First launch

1. Open **My Library** and review the detected drives. Exclude any drive you want left out.
2. Enable **Automatically index all accessible drives and connected storage.** This authorizes future supported drives too. Leave it off to use manual folders and **Add Files** only.
3. Use **Indexing** to inspect the queue, set exclusions, pause work or remove an index. Your originals stay in place. Changes to exclusions take effect after a new scan. Review exclusions before allowing access.
4. Choose local, internet or combined results in Search. Ask retrieves passages and citations. The graph, constellation, timeline and collections use indexed content.

Automatic discovery uses Windows volume GUIDs plus filesystem serial numbers or macOS volume UUIDs. The mount list is checked every 12 seconds while the desktop engine runs. Filesystem notifications schedule a scan after changes. A periodic sweep reconciles missed notifications. Removing a disk retains its searchable data. Disabling automatic indexing pauses its drive jobs. **Remove from index** forgets a drive's indexed content and excludes that device from future automatic indexing.

### Formats

PDF, DOCX, DOC, PPTX, PPT, XLSX, XLS, CSV, TXT, MD, RTF, HTML, JSON, XML, YAML, PNG, JPG, WEBP, BMP, TIFF, ZIP, and Python, JavaScript, TypeScript, Java, C, C++, Go, Rust, SQL and CSS.

### Keys

| | |
|---|---|
| `Ctrl K` | Commands |
| `/` | Search field |
| `↑` `↓` | Move through results |
| `Space` | Quick look at the file you point at or have selected |
| `G`, then a letter | Jump to a page with `S` search, `A` ask, `V` visual, `E` explore, `K` graph, `C` constellation, `T` timeline, `L` collections, `I` indexing, `H` activity |
| `Enter` | Open the file |
| `Ctrl F` | Find in the preview |
| `Esc` | Close |
| `Ctrl ,` | Settings |


## Privacy and optional connections

- The operating system controls access. The scanner skips known private directories, links and recognizable cloud placeholders. Name-based rules cannot identify all sensitive documents. Avoid automatic discovery on shared or confidential drives unless the entire eligible scope is appropriate.
- The local index contains extracted text, paths, thumbnails, vectors and activity. Treat it and its backups as private. They are not independently encrypted. Earlier backups may contain provider credentials saved by previous versions.
- Internet search sends the search terms and applicable filters. Open sources work without a key. Use Settings to configure Brave or Tavily. Desktop credentials use Windows Credential Manager or macOS Keychain. The optional native password dialog is separate from the webview.
- Ask can quote sources offline or use an installed Ollama model. Selecting OpenAI or Mistral requires a separate key and confirmation per hosted question. Only that question, selected passages, source names and instructions are included. Choosing web evidence also sends a search query to the search provider.
- Optional embeddings and reranking require model downloads. OCR requires Tesseract. The tray menu controls background operation and quitting.

## Build and verify

Use Node 24, Python 3.12, uv, stable Rust and the Tauri platform build tools. On Windows install the Visual Studio C++ build tools and WebView2. On macOS use Xcode command line tools.

```sh
python scripts/build_desktop.py
```

The platform build produces a Windows NSIS installer or a macOS app and disk image under `desktop/src-tauri/target/release/bundle`. Set `TESSERACT_DIR` to a prepared OCR runtime to include it. Rebuild from scratch when dependencies change. Use `--skip-bundle` only to refresh application code in an existing runtime.

The two workflows in `.github/workflows` build on their respective operating systems. macOS signing and notarization require Apple credentials. This project has no configured signed update feed.

See [verification](docs/DESKTOP_VERIFICATION.md) for tested behavior, performance and known gaps. Older reports and screenshots describe prior versions.

## Reinstall packages and restart cleanly

> Reinstalling dependencies does **not** delete your indexed database or settings (stored in `%LOCALAPPDATA%\MindSearch`).

### 1. Stop any running MindSearch processes (Windows PowerShell)

```powershell
Get-Process -Name "mindsearch","pythonw","makensis" -ErrorAction SilentlyContinue | Stop-Process -Force
```

### 2. Reinstall backend Python packages

```powershell
cd C:\Users\logan\Downloads\Mindsearch
Remove-Item -Recurse -Force .venv
uv venv --python 3.12 .venv
uv pip install --python .venv\Scripts\python.exe -r backend\requirements.lock
```

### 3. Reinstall frontend and desktop Node packages

```powershell
# Frontend
cd C:\Users\logan\Downloads\Mindsearch\frontend
Remove-Item -Recurse -Force node_modules
npm ci --no-audit --no-fund

# Desktop shell (Tauri CLI)
cd C:\Users\logan\Downloads\Mindsearch\desktop
Remove-Item -Recurse -Force node_modules
npm ci --no-audit --no-fund
```

### 4. Verify, rebuild and launch

```powershell
# Quick backend sanity check
cd C:\Users\logan\Downloads\Mindsearch
$env:PYTHONPATH = "backend"
.venv\Scripts\python.exe -c "import mindsearch.api.app, mindsearch.ask, mindsearch.exports; print('Backend OK')"

# Build frontend
cd C:\Users\logan\Downloads\Mindsearch\frontend
npm run build

# Rebuild desktop app + NSIS installer (reuses existing bundled Python runtime)
cd C:\Users\logan\Downloads\Mindsearch
.venv\Scripts\python.exe scripts\build_desktop.py --skip-bundle
```

To launch the compiled app directly without running the installer:

```powershell
Start-Process "C:\Users\logan\Downloads\Mindsearch\desktop\src-tauri\target\release\mindsearch.exe"
```

### 5. If `makensis` fails with `os error 32` (file locked)

Real-time antivirus scanning (e.g. Windows Defender) can briefly lock the large installer right after `makensis` writes it. Add `desktop\src-tauri\target` to **Windows Security → Virus & threat protection → Exclusions**, then package using the already-generated `installer.nsi` (no need to recompile Rust or Vite):

```powershell
cd C:\Users\logan\Downloads\Mindsearch\desktop\src-tauri\target\release\nsis\x64
Remove-Item -Force "..\..\bundle\nsis\MindSearch_1.2.0_x64-setup.exe" -ErrorAction SilentlyContinue
& "$env:LOCALAPPDATA\tauri\NSIS\makensis.exe" /V2 installer.nsi
Move-Item -Force "nsis-output.exe" "..\..\bundle\nsis\MindSearch_1.2.0_x64-setup.exe"
```

### 6. Quick dev/browser run (without rebuilding the installer)

```powershell
cd C:\Users\logan\Downloads\Mindsearch
$env:PYTHONPATH = "backend"
.venv\Scripts\python.exe -m uvicorn mindsearch.api.app:create_app --factory --host 127.0.0.1 --port 8083
```

Open `http://127.0.0.1:8083` after running `npm run build` in `frontend\`.

*(Only if you intentionally want a completely blank first-run state, back up and remove `%LOCALAPPDATA%\MindSearch` before starting the app.)*
