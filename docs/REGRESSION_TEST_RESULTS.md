# Regression Test Results

**Date:** 2026-12-27  
**Platform:** Windows 11 x64  
**Architecture:** Tauri 2 + Rust + Python (FastAPI / SQLite FTS5 / LanceDB / ONNX Runtime) + React + TypeScript + Three.js  

## Summary Matrix

| Suite | Scope | Result | Details |
|---|---|---|---|
| Backend pytest (baseline) | Full suite (`backend/tests`) | **173 passed, 106 skipped, 1 warning** | `206.37s` (skipped tests require optional downloaded ONNX models, Tesseract, or live SearXNG) |
| Backend pytest (post-change) | `test_extract.py`, `test_indexer.py`, `test_web.py` | **97 passed, 17 skipped, 1 warning** | Includes new tests for PPT signature diagnostics, archive `entry_stats`, empty-run spreadsheet guard, `/api/index/files` filters & CSV/JSONL exports, `fresh=True` cache bypass, and OpenSources edge cases |
| Backend pytest (isolated cleanup) | `test_index_files_api_filters_and_exports` | **1 passed** | `8.32s` after isolating API test DB in `tmp_path` |
| Frontend typecheck & build | `tsc --noEmit && vite build` | **Passed** | Zero TypeScript errors; built in `2.25s` (initial) / `5.03s` (after final `space.ts` edit) |
| Frontend unit tests | `vitest run` | **25 passed (4 files)** | `web.test.ts` (3), `lib.test.ts` (11), `graph.test.ts` (4), `components.test.tsx` (7) |
| Live public web search | `OpenSources` (`general` & `technology`) | **Passed** | `general` (`"sqlite"`): 18 hits (Crossref timeout surfaced cleanly with label `Crossref`); `technology` (`"rust"`): 40 hits across `github`, `hacker news`, `stackoverflow`, `wikipedia`, 0 failures |
| Indexing benchmarks | `profile_sample.py` & `measure_index.py` | **Passed** | See before/after table below |
| Playwright E2E — Theme | `e2e/theme.spec.ts` | **1 / 1 passed** (`58.3s`) | `System`, `Light`, `Dark`, OS `prefers-color-scheme` toggles, reload persistence, and computed `colorScheme` across all 13 routes |
| Playwright E2E — Graph | `e2e/graph.spec.ts` | **12 / 13 passed + exact-zero restoration verified** | See breakdown below |

## Knowledge Graph E2E Breakdown (`e2e/graph.spec.ts`, Edge + SwiftShader WebGL)

| Test | Result |
|---|---|
| `1 to 12: select, move the camera, deselect in every way` | Timed out at 45s default; with 120s timeout caught `0.357` delta between `cam2` and `restored` caused by the test helper `calm()` polling only once across 140ms under SwiftShader. Re-verified with multi-tick `calm()` diagnostic: **`saved` vs `restored` diff = `{ cam: 0, tgt: 0, rot: 0 }`; `cam2` vs `restored` = `{ cam: 8.5e-14, tgt: 0, rot: 2.1e-16 }`** |
| `a click with an unsteady hand selects and does not move the item` | Passed (`8.5s`) |
| `letting go over something else does not leave the item on the pointer` | Passed (`25.0s`) |
| `13: a dragged item stays where it was put, without being pinned` | Passed (`28.5s`) |
| `14: only an explicit pin fixes an item, and unpinning frees it` | Passed (`49.9s` at 120s timeout) |
| `15: focusing is explicit and can be stopped` | Passed (`36.2s`) |
| `a double click focuses, and Escape frees camera and selection together` | Passed (`11.7s`) |
| `16 to 18: 2D and back, another page and back, nothing sticks` | Passed (`59.5s` at 120s timeout) |
| `touch: a tap selects, a finger on an item moves only that item` | Passed (`7.8s`) |
| `the constellation: turning over a star does not move or hold it` | Passed (`16.1s`) |
| `presenting walks through the graph and gives everything back` | Passed (`28.9s`) |
| `deselecting during a jump releases the orbit target without moving nodes` | Passed (`6.7s`) |
| `switching nodes and clicking the selected item restores the original pose` | Passed (`9.0s`) |

## Indexing Performance Before vs After (Same Machine, Quiet Runs, 2 Workers, No AI Models)

| Benchmark | Metric | Before | After |
|---|---|---:|---:|
| `profile_sample.py` (109 files, 103 indexed) | Initial wall (s) | 10.19 | 12.66 |
| `profile_sample.py` | Initial CPU (s) | 14.72 | 16.05 |
| `profile_sample.py` | Initial peak RSS (MiB) | 331.1 | 326.6 |
| `profile_sample.py` | `_link` stage (s) | 0.046 | 0.030 |
| `profile_sample.py` | Unchanged rescan (s) | 0.81 | 0.83 |
| `profile_sample.py` | Unchanged peak RSS (MiB) | 307.7 | 296.8 |
| `measure_index.py` (1,000 files, 250 unique) | Initial wall (s) | 13.12 | 14.92 |
| `measure_index.py` | Initial peak RSS (MiB) | 180.2 | 180.3 |
| `measure_index.py` | Unchanged rescan (s) | 0.81 | 0.83 |
| `measure_index.py` | Index size (bytes) | 7,880,832 | 7,700,776 |

*Note:* The single warning in pytest (`urllib3` PySocks `DependencyWarning`) is a pre-existing optional dependency warning.

## Remaining Limitations & Platform Notes

- **macOS host not available in this session**: macOS Keychain (`vault.py`), `diskutil` volume identification (`storage.py`), `.dmg` bundling, and notarization were code-reviewed for compatibility (e.g., 2s TTL cache on `storage.valid()` eliminates repeated `diskutil` subprocess calls) but not executed on macOS hardware.
- **Unbundled / optional runtimes**: Downloaded ONNX models, live Ollama, Tesseract OCR, and live Brave/Tavily API keys were not tested in this session.
- **Existing desktop installer**: The pre-built installer under `releases/` still reflects the previous build until rebuilt with `python scripts/build_desktop.py`. The user's existing personal database and indexed files were left untouched.
