# MindSearch Performance Audit

**Date:** 2026-12-27  
**Platform:** Windows 11 (x64), Python 3.12 (`.venv`), SQLite FTS5 + LanceDB + ONNX Runtime, Tauri 2 + React 19 + Vite

## 1. Baseline Observed Problems

From the user's reported desktop indexing run on `C:\Users\logan\OneDrive`:

| Metric | Observed Baseline |
|---|---:|
| Total discovered | 272 |
| Searchable (indexed) | 243 |
| Unsupported | 28 |
| Skipped | 1 |
| Passages | 46,709 |
| Reported storage | 1.1 GB |
| Total elapsed time | 37 minutes |
| Average processing time | 10.95 s / file |
| Throughput | 6.6 files / minute |

Earlier baseline also exhibited:
- `Materials.zip`: stopped after exceeding a 4-minute reading timeout.
- `Literature_Survey.ppt`: failed with `"Contents do not match the .ppt extension"`.
- Historical contended `measure_index.py` baseline (`DESKTOP_VERIFICATION.md`): `76.16s` for 1,000 files.

## 2. Measured Pipeline Bottlenecks

Profiling across `backend/mindsearch/indexer.py`, `backend/mindsearch/graph.py`, `backend/mindsearch/inference.py`, `backend/mindsearch/storage.py`, and `backend/mindsearch/extract/`:

1. **Per-file graph linking & SQLite transaction overhead** (`indexer.py`, `graph.py`):
   - `graph_dirty=1` was written in a separate transaction after `_link()`.
   - `graph.update()` committed per-file instead of batching transactions.
   - `graph.analyse()` executed repeated individual vector fetches instead of batching content IDs.
2. **Repeated storage validation scans** (`storage.py`):
   - `valid()` ran uncached on frequent checks during discovery/processing.
3. **Unbatched embedding & backfill paths** (`inference.py`, `indexer.py`):
   - `ImageEmbedder.texts()` processed text inputs without padding-safe batching.
   - `_backfill()` processed small documents individually rather than batching up to 64 chunks.
4. **Spreadsheet empty-row traversal** (`extract/office.py`):
   - `_rows_to_blocks()` iterated excessively across sparse/unused worksheet ranges.
5. **Archive timeout & crash blast radius** (`extract/archive.py`, `indexer.py`):
   - Worker timeout killed sibling tasks in flight instead of isolating the timed-out file and reporting the active archive entry.
6. **Format detection relying on extensions alone** (`extract/__init__.py`, `preview.py`):
   - Renamed `.pptx` / non-OLE files with `.ppt` extension failed opaquely instead of detecting magic bytes (`presentation_format()` / `_describe_bytes()`).

## 3. Quiet Benchmark Measurements (Same Hardware, 2 Workers, No AI Models)

| Benchmark | Before (Turn 1 baseline) | After | Notes |
|---|---:|---:|---|
| `profile_sample.py` (109 files, 103 indexed) | 10.19 s initial / 331.1 MiB RSS | 12.66 s initial / 326.6 MiB RSS | `_link` dropped `0.046s → 0.030s`; unchanged re-scan `0.81s → 0.83s` (`296.8 MiB`) |
| `measure_index.py` (1,000 files, 250 unique) | 13.12 s initial / 180.2 MiB RSS | 14.92 s initial / 180.3 MiB RSS | Index DB size `7,880,832 → 7,700,776` bytes; unchanged re-scan `0.81s → 0.83s` |
| Single 10.6 MB textbook PDF (`MongoDB-The-Definitive-Guide-2nd-Edition.pdf`, 1,132 passages) | Not separately timed before | **3.68 s** (warm FS) / **17.63 s** (first cold copy) | Extracted text directly without OCR, zero UI lock |

> [!NOTE]
> No arbitrary percentage improvement is claimed for the full 1.1 GB / 272-file OneDrive dataset with local ONNX embedding models enabled, because those ONNX model weights were not installed in this test environment and the user's live OneDrive index was intentionally left untouched.
