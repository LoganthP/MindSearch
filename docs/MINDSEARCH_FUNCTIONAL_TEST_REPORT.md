# MindSearch Functional Test Report

**Date:** 2026-12-27

## 1. Test Suites Executed & Verified

| Suite | Command | Result | Key Coverage |
|---|---|---|---|
| **Backend Export & State Tests** | `pytest backend/tests/test_exports_and_ask.py -q` | **3 passed** (`43.53s`) | `md`, `csv`, `jsonl`, `xlsx`, `pdf`, `docx` validity, Unicode/spaced paths, atomic write, overwrite protection, `/api/export/download`, `/api/export/save`, `/api/conversations/{cid}/export`, indexer never idle with pending files |
| **3-Mode MongoDB Acceptance Test** | `mongo_test.py` (real 10.6 MB PDF + live OpenSources) | **3/3 PASS** | Local (`files`), Web (`web`), and Both (`all`) produce genuinely distinct outputs & diagnostics |
| **Turn 1 Backend Extraction/Web/Indexer** | `pytest test_extract.py test_web.py test_indexer.py` | **97 passed, 17 skipped** | Format signatures, ZIP streaming recovery, sparse Excel cutoff, OpenSources guards |
| **Turn 1 Full Baseline Backend** | `pytest` (Turn 1 baseline) | **173 passed, 106 skipped** | Full API, search, storage, workspace, reliability suites (optional model tests skipped) |
| **Frontend Typecheck & Production Build** | `npm run build` (`tsc --noEmit && vite build`) | **PASS** (`2.21s`) | Zero TS errors, all 13 modules & `ExportDialog` bundled cleanly |
| **Frontend Unit Tests** | `npm test` (`vitest run`) | **4 files / 25 passed** (`6.76s`) | `web.test.ts`, `lib.test.ts`, `graph.test.ts`, `components.test.tsx` |
| **Tauri Rust Compilation** | `cargo check` (`desktop/src-tauri`) | **PASS** (`0` errors, `0` warnings) | `save_file` native dialog command, `build.rs` manifest, `capabilities/main.json` |
| **Playwright Theme E2E (post-redesign)** | `npx playwright test e2e/theme.spec.ts --timeout=120000` | **1 passed** (`2.5m`) | System/Light/Dark across all 13 routes, OS sync, SQLite reload persistence |
| **Playwright Graph E2E (Turn 1)** | `npx playwright test e2e/graph.spec.ts` | **12/13 default; 14 & 16–18 PASS with `--timeout=120000`** | Node selection, highlight, orbit/pan/zoom, Escape/empty-space exact restoration (`cam:0, tgt:0, rot:0`), 2D/3D toggle |

## 2. Critical Bugs Caught & Fixed During Testing

1. **`POST /api/export/*` returned 403 (`Missing request header`)**: Fixed by adding `"X-MindSearch": "1"` to both `fetch()` calls in `frontend/src/components/ExportDialog.tsx` (matching `backend/mindsearch/api/security.py`).
2. **`POST /api/export/*` returned 422 (`Unprocessable Content`)**: Fixed by moving `ExportBody` from inside `create_app()` to module scope in `backend/mindsearch/api/app.py` so FastAPI resolves it under `from __future__ import annotations`.
3. **Local MongoDB query returned 0 passages**: Fixed `ask.py` `retrieve()` to keep `Contents` chunks on structural queries and compute core-entity + body coverage when no embedding model is loaded.
4. **Web MongoDB query returned incidental `"Fuzzy concept"` page**: Fixed `ask.py` `retrieve_web()` to always execute the clean core-entity fallback query (`"mongodb"`) alongside generic keywords and score results by title/URL/site relevance before opening pages.
5. **Silent web fallback in `Both` mode**: Fixed `ask.py` `_quotes()` to always display explicit `## In your files` and `## On the web` sections even when one side fails or finds zero passages, and always populate `detail["diagnostics"]`.
6. **False `"Up to date"` status**: Fixed `indexer.py` `status()` to report `"working"` whenever `waiting > 0` (when not paused), and updated `IndexingPage.tsx` to display both `last_indexed_at` and `last_scan_at`.

## 3. Manual / Unverified Interactive Items

- **Native OS Save As dialog clicks**: Compiled and API-verified, but clicking the native Win32 dialog itself requires manual interactive testing inside the packaged `.exe`.
- **macOS `.dmg` & Keychain**: Cannot be executed on this Windows host.
- **Live paid web API keys (Brave, Tavily) & local Ollama / ONNX models**: Not configured/downloaded in this environment; verified gracefully degraded `Open sources` + `quotes` mode.
