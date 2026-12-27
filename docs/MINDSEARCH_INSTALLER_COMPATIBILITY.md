# MindSearch Installer Compatibility & Packaging Audit

## 1. Platform Support Matrix

| Platform | Target | Status | Notes |
|---|---|---|---|
| **Windows 10/11 (x64)** | NSIS `.exe` (`currentUser`) | **Release binary built; NSIS hit file lock (`os error 32`)** | `desktop/src-tauri/target/release/mindsearch.exe` (`13,041,664` bytes) compiled cleanly in `3m 22s` with zero errors. `makensis` reached `243,781,703` bytes before hitting `os error 32` (`The process cannot access the file because it is being used by another process`). Previous clean installer `releases/MindSearch_1.2.0_x64-setup.exe` (`327,517,936` bytes) remains intact. Re-run `python scripts/build_desktop.py --skip-bundle` once the file lock clears (e.g., AV scan / prior output handle). |
| **macOS (Apple Silicon / Intel)** | `.app` / `.dmg` | **Unverified on this host** | macOS build, code signing, notarization, TCC permissions, security-scoped bookmarks, and Keychain integration cannot be executed on a Windows 11 host. |

## 2. Native Architecture Checks

- **Zero Docker / Zero mandatory hosted backend**: Desktop shell launches bundled `server/python/pythonw.exe` (Windows) or `python3` (macOS) on `127.0.0.1:<port>` with `MINDSEARCH_LIFELINE=true`.
- **Native Save As dialog**: `save_file` command in `desktop/src-tauri/src/main.rs` uses `rfd` / `tauri-plugin-dialog` `blocking_save_file` with `default_name`, `filter_name`, `extensions`, and `default_dir`.
- **Credential storage**: Optional API keys (Brave, Tavily, OpenAI, Mistral, GitHub token) remain strictly outside frontend config and plain-text logs.
- **Data preservation**: Upgrades reuse the existing SQLite database, LanceDB vectors, and user settings without destructive migrations.
- **No admin required on Windows**: NSIS config targets `currentUser`.

## 3. Known Gaps & Next Steps for Release

- **macOS testing**: Run `python scripts/build_desktop.py` on macOS hardware to produce and test the `.dmg`, verify signing/notarization, Finder permissions, and Keychain credential flows.
- **Windows clean-VM install/upgrade/uninstall pass**: Run the rebuilt NSIS `.exe` on a clean Windows 10/11 account to confirm Start Menu shortcut, desktop launch, native Save As dialog, offline startup, upgrade data preservation, and uninstall behavior.
