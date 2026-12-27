# MindSearch Indexing Improvements

## 1. Pipeline & Extraction Optimizations Implemented

- **`backend/mindsearch/graph.py`**
  - Batched `vectors.fetch()` in `analyse()` (up to 200 content IDs per query).
  - Batched `_update_file()` commits into 50-file transactions in `update()`.
- **`backend/mindsearch/indexer.py`**
  - Inlined `graph_dirty=1` inside `_link()` transaction.
  - Isolated worker timeouts so only the timed-out file fails (recording its last active archive entry name); sibling files remain queued.
  - Batched `_backfill()` small documents up to 64 chunks per pass.
  - Fixed `status()` so `state` reports `"working"` whenever `self.stage` is active OR `waiting > 0` (when not paused), preventing false `"Up to date"` status while files remain pending.
- **`backend/mindsearch/core.py`**
  - Added `last_scan_at` and `auto_storage` to `stats()` so the UI clearly separates *last filesystem check* from *last change indexed*.
- **`backend/mindsearch/storage.py`**
  - Added 2-second TTL `_valid_cache` on `valid()` (invalidated on `sync()`).
- **`backend/mindsearch/inference.py`**
  - Batched `ImageEmbedder.texts()` padded with token `0` to keep CLIP EOS argmax unique.
- **`backend/mindsearch/extract/office.py`**
  - `_rows_to_blocks()` stops after 2,000 consecutive empty rows to avoid huge unused Excel ranges.
- **`backend/mindsearch/extract/archive.py`**
  - Atomic `_write_progress`, helper process crash recovery (`OSError`/`EOFError`/`BrokenPipeError`), and structured `entry_stats` (`processed`, `failed`, `slow_entries`, `failed_entries`, `skipped`).
- **`backend/mindsearch/extract/__init__.py` & `backend/mindsearch/preview.py`**
  - Added `presentation_format()` and `_describe_bytes()` magic-byte inspection with case-insensitive OOXML detection and rich mismatch diagnostics.

## 2. Indexing State Consistency Fixes

- **`frontend/src/pages/IndexingPage.tsx`**:
  - Status header now shows `Queued (N waiting)` when `s.waiting > 0` instead of `"Up to date"`.
  - Subtitle distinguishes **Last change indexed** (`stats.last_indexed_at`) from **Last check** (`stats.last_scan_at`).
  - Renamed ambiguous `Manual` badge to **Added folder** with tooltip explaining it is watched regardless of drive exclusions.
  - Processing details modal now displays detected error category, recoverability guidance, extension, recommended action, **Retry**, **Open original**, and **Copy path**.
  - Replaced direct CSV/JSONL download links with **Export report…** opening the native Save As `ExportDialog` (`csv`, `xlsx`, `json`, `jsonl`, `pdf`).
- **`frontend/src/components/Storage.tsx`**:
  - Clearly labels excluded drives as **Excluded (overrides auto)** when automatic storage discovery is enabled, with guidance to click **Include**.

## 3. Verification

- New regression test `test_indexer_status_never_idle_with_pending_files` verifies `status()["state"] == "working"` whenever `waiting >= 1`.
- Previously verified Turn 1 `test_extract.py`, `test_web.py`, `test_indexer.py`: `97 passed, 17 skipped`.
- `MongoDB-The-Definitive-Guide-2nd-Edition.pdf` (10.6 MB, 1,132 passages) indexed cleanly in `3.68s` warm / `17.63s` cold (no ONNX models).
