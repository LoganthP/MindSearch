# MindSearch Native Export & Save As Implementation

## 1. Summary

Replaced automatic Downloads-folder exports with a proper native **Save As** workflow across the desktop application, with format selection, editable filenames, automatic extension enforcement, OS overwrite confirmation, cancel safety, and optional remembered destination folder.

## 2. Backend Changes

- **`backend/mindsearch/exports.py`** (new):
  - Real generators for `md`, `txt`, `json`, `jsonl`, `csv`, `xlsx` (OpenPyXL), `pdf` (PyMuPDF), `docx` (python-docx).
  - Atomic `write_export_file()` (temp file + replace, absolute path validation, overwrite flag check, UTF-8 / spaces / Unicode safe).
- **`backend/mindsearch/api/app.py`**:
  - Moved `ExportBody` to module scope (fixed a FastAPI 422 forward-ref bug caught by pytest under `from __future__ import annotations`).
  - Updated `GET /api/conversations/{cid}/export?format=md|txt|json|pdf|docx`.
  - Added `POST /api/export/save` (atomic native write to chosen absolute path).
  - Added `POST /api/export/download` (browser-preview fallback with `Content-Disposition`).

## 3. Tauri Native Dialog Changes

- **`desktop/src-tauri/src/main.rs`**: Added `save_file` command wrapping `rfd` / `tauri-plugin-dialog` `blocking_save_file` (`default_name`, `filter_name`, `extensions`, `default_dir`).
- **`desktop/src-tauri/build.rs`**: Registered `"save_file"` in `AppManifest::new().commands(&["pick_folders", "save_file"])`.
- **`desktop/src-tauri/capabilities/main.json`**: Added `"allow-save-file"`.
- Verified compilation via `cargo check` (`Finished dev profile ...` with 0 errors and 0 warnings).

## 4. Frontend Changes

- **`frontend/src/components/ExportDialog.tsx`** (new):
  - Format picker tailored to content type, filename editor with live extension preview, optional `localStorage` last-directory memory (`ms-last-export-dir`), native `save_file` invocation, cancellation without writing any file, browser fallback, and `"X-MindSearch": "1"` CSRF header on both `fetch` endpoints (caught by pytest!).
- Wired into:
  - **Ask (`AskPage.tsx`)**: Conversation export & per-answer export (`md`, `txt`, `pdf`, `docx`, `json`).
  - **Indexing (`IndexingPage.tsx`)**: Filtered index report (`csv`, `xlsx`, `json`, `jsonl`, `pdf`).
  - **Search (`SearchPage.tsx`)**: Search results export (`csv`, `xlsx`, `json`, `md`, `pdf`).
  - **Activity (`ActivityPage.tsx`)**: Activity log export (`csv`, `json`, `pdf`).
  - **Collections (`CollectionsPage.tsx`)**: Collection export (`csv`, `json`, `md`, `pdf`).
  - **Knowledge Graph (`GraphPage.tsx`)**: Graph snapshot export (`png` canvas capture, `svg` vector export).
  - **Visual Search (`VisualPage.tsx`)**: Visual search results export (`csv`, `json`, `md`, `pdf`).

## 5. Verification

- `backend/tests/test_exports_and_ask.py`: verifies `md`, `csv`, `jsonl`, `xlsx`, `pdf`, `docx` binary validity, Unicode & spaced paths, atomic write, overwrite protection, relative-path rejection, `/api/export/download`, `/api/export/save`, and `/api/conversations/{cid}/export?format=...`.
- Live native Windows Save As dialog interaction should be confirmed manually inside the packaged `.exe` (cannot be clicked by headless Playwright).
