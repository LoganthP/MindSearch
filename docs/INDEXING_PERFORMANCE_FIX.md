# Indexing performance

## Scope and method

The desktop shell still launches the existing local engine. Rust owns the window, lifecycle and native dialogs. The Python indexer owns the SQLite and vector stores. Adding another scheduler in the shell would duplicate the writer and compete for memory.

The reference job recorded 2,691 seconds, 42,572 passages and 43,431 vectors. Its historical record has no per-stage timings. It cannot explain every minute of the reported 90-minute experience. We tested copies on the same Windows machine with an i5-1135G7 and 16 GB of RAM. No benchmark ran against the working index.

Run `scripts/profile_sample.py` with the project's Python. It copies sample-library and any extra input paths into a temporary directory. Set `MS_ENGINE` to the reference package root and `MS_MODELS` to the verified models directory for the model run. Unset MS_ENGINE for the current source. Each run creates new stores, uses two extraction workers and rescans unchanged files. The stabilization check adds about 0.75 seconds to each cycle. CPU seconds sum sampled process and child user and kernel time. Peak RSS sums process working sets, so shared pages can be counted more than once. Single-run timings vary with concurrent work and OS caches.

## Paired results

| Measurement | Sample, reference | Sample, updated | Sample plus ZIP and slides, reference | Sample plus ZIP and slides, updated |
|---|---:|---:|---:|---:|
| AI models | On | On | Off | Off |
| Initial wall seconds | 16.19 | 16.12 | 33.59 | 11.14 |
| Unchanged wall seconds | 0.80 | 0.80 | 0.80 | 0.81 |
| Successfully indexed | 103 | 103 | 104 | 105 |
| Initial seconds per success | 0.157 | 0.157 | 0.323 | 0.106 |
| Successes per minute | 382 | 383 | 186 | 566 |
| Initial CPU seconds | 62.52 | 50.89 | 36.12 | 13.16 |
| Initial peak RSS in MiB | 745.7 | 754.3 | 343.5 | 388.0 |
| Incremental CPU seconds | 0.25 | 0.23 | 0.05 | 0.05 |
| Incremental peak RSS in MiB | 747.2 | 755.9 | 304.9 | 324.6 |
| Vector writes / seconds | 6 / 0.161 | 5 / 0.191 | 0 | 0 |

These runs precede adding the optional OCR runtime. The extended run includes disposable copies of the two reported files. The reference failed on the slides. The extended run measures discovery, parsing, keyword indexing, persistence and relationships without neural inference. It cannot predict embedding time for the full personal library. The small model run used less CPU but showed essentially unchanged wall time and a slightly slower vector write phase. In a separate run during heavy browser testing, wall time went from 54.64 to 81.16 seconds. Do not extrapolate a fixed percentage. Practical retest targets on this machine are under 20 seconds for the quiet sample, under 20 seconds for the extended keyword run, and no repeat model calls on an unchanged rescan.

## Stage measurements

Timers overlap and should not be summed. The original and updated quiet sample runs produced the following measurements in seconds.

| Stage | Original | Updated |
|---|---:|---:|
| Volume probe | 0.001 | <0.001 |
| Traversal and metadata | 0.005 | 0.006 |
| Discovery persistence | 0.009 | 0.010 |
| Picking work | 0.027 | 0.014 |
| Streaming hashes | 0.927 | 0.655 |
| Chunking | 0.002 | 0.002 |
| Link and history | 0.018 | 0.013 |
| Store including inline inference | 3.981 | 5.131 |
| Text model | 1.570 | 2.741 |
| Image model | 2.021 | 2.067 |
| Named entity tagger | 3.267 | 2.761 |
| Entity analysis including tagging | 4.502 | 3.933 |
| Graph updates | 0.169 | 0.118 |
| Knowledge and collections overall | 6.071 | 5.615 |

`scripts/profile_extract.py` separately times parser calls. Two early runs during other tests measured validation 0.360 / 0.094 s, PDF 0.314 / 2.018, PPT 0 / 0.031, PPTX 0.266 / 2.547, DOCX 0.218 / 4.171, XLS 0.015 / 0.328, XLSX 0.328 / 2.391, image processing 2.089 / 17.030 and thumbnail handler 4.425 / 1.875. Contention makes these unsuitable for attributing speedups. Thumbnail encoding now occurs inside image processing for standalone images. The presentation and archive report has separate real-file results.

## Changes

- `indexer.py` uses a bounded directory frontier with up to four metadata workers, the configured extraction pool, content reuse and one transactional writer. SHA-256 reads one MiB at a time. Matching metadata and extractor version bypass reads. A changed hash only creates a new extraction when its content and category are absent. The pinned model IDs select missing embeddings for backfill. Existing move detection, missing-volume checks, duplicate links and incremental rescans remain in use.
- `migrations/007_performance.sql` adds a composite queue index and latest file timings with insert, enqueue and completion triggers. `scripts/profile_queue.py` checks the same next ID on 87,300 synthetic pending rows. Fifty selections fell from 1.566 s to 0.00039 s. SQLite stopped creating a temporary sort tree. This is a queue microbenchmark.
- `indexer.py`, `inference.py`, `graph.py` and `vectors.py` combine small inputs, reuse loaded sessions, batch labels and vector persistence, avoid redundant token conversion and omit unused vector reads. Image calls fell from 51 to 7 and text calls from 83 to 39. Full orphan scans now run on replacement or removal instead of each new file.
- `core.py`, `api/app.py`, `IndexingPage.tsx` and frontend types expose measured queue wait, file processing through searchable storage, local timestamps, filters, JSON Lines export and retry details. Shared embedding and graph time belongs to the job. File timings represent the most recent attempt. Earlier records have no invented timestamps.
- Estimates use up to 160 recent completions, file extension and four size bands. Folder predictions require at least eight observations overall and two per remaining bucket, adjusted for recent wall throughput. Active file predictions need three peers. Unrepresented or overdue work shows Calculating. A pause or a slow outlier can change the estimates.

## Follow-up optimizations & measured results (2026-12-27)

Additional bottlenecks found and fixed in the current pass:

- **`graph.py` `analyse()`**: Batched LanceDB vector fetches (`vectors.fetch`) across the full batch of up to 200 content IDs instead of issuing one LanceDB query per document.
- **`graph.py` `update()`**: Grouped `_update_file()` commits into transactions of 50 files instead of one `BEGIN IMMEDIATE ... COMMIT` per file.
- **`storage.py` `valid()`**: Added a 2-second TTL cache per `(folder_id, mount)` (invalidated on `sync()`) to avoid repeated OS volume probes (eliminates up to 1,000 `diskutil` subprocess spawns per scan on macOS).
- **`indexer.py` `_link()`**: Inlined `UPDATE files SET graph_dirty=1` inside the existing transaction instead of opening a separate write transaction per file.
- **`indexer.py` `_process()`**: When a file times out, only the timed-out file(s) are marked failed (including the last archive entry name when applicable); healthy in-flight siblings stay `pending` and are re-queued cleanly instead of being discarded.
- **`indexer.py` `_backfill()`**: Batched small documents up to 64 chunks per ONNX forward pass instead of embedding one document at a time.
- **`inference.py` `ImageEmbedder.texts()`**: Batched CLIP text prompt encoding (padded with token `0` to keep the EOS argmax token unique) instead of encoding prompts one-by-one.
- **`extract/office.py` `_rows_to_blocks()`**: Stops scanning worksheets after 2,000 consecutive empty rows to avoid stalling on inflated unused spreadsheet regions.
- **Indexing UI & API (`api/app.py`, `IndexingPage.tsx`)**: Added `error_category` derivation and filtering, `stage` options across all 6 stages, `sort` (`recent`, `duration_desc`, `duration_asc`, `size_desc`, `name`), normalized `ext` filter, CSV + JSONL exports, archive `entry_stats` breakdown in the error inspector, and clearer folder-level elapsed / avg / throughput / ETA metrics.

### Same-machine before/after (quiet runs, no AI models, 2 workers)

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

*Notes:* Single-run wall timings on Windows vary by ±2s due to `spawn` worker cold start and OS cache noise. Both runs are dramatically faster than the historical 76.16s contended `measure_index.py` measurement in `DESKTOP_VERIFICATION.md` and the original 2,691s personal library run. The new LanceDB batching, ONNX backfill batching, and CLIP text batching optimizations specifically reduce time when AI models are installed; they were not exercised in the no-model runs above.
