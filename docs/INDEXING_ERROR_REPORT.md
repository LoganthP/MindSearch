# Indexing errors

## Materials.zip

The 157,172,459-byte archive contains 47 PDFs and 13 directory entries. The original reader built embedded image features for archive members and discarded them. A shared four-minute watchdog could discard every successful entry. A read-only parser comparison returned the same 6,679 text blocks in 147.0 and 37.547 seconds under load. PDF time fell from 138.828 to 26.096 seconds. A separate quiet run with entry isolation completed in 5.375 seconds. These are extraction timings only.

The archive reader streams 64 KiB blocks to a private fixed filename, releases each temporary member, shares byte, entry, depth and text budgets across nested archives and rejects unsafe paths, symbolic links and excessive compression. Only supported entries are parsed. It retains text and OCR while suppressing figure generation. The isolated helper is reused. A timed-out parser is replaced and processing continues with the next member. There is no whole-archive retry on individual failures. The UI shows the current member and stores slow or failed member details in the file notes. A complete process interruption still requires reopening the archive.

Default limits are 200 MiB of expanded data, 2,000 entries, depth two, 40 MiB per member, a ratio check above 200 for members larger than one MiB, and 60 seconds per parser call. The limits in Settings include a 10 to 600 second member timeout. Directory inspection still requires reading ZIP central-directory metadata.

## Literature_Survey.ppt

The signature and internal ppt/presentation.xml identify a modern PPTX package. The old extension-only check rejected it. The corrected dispatcher recovered all 25 slides and recorded the detected format without changing the source name or bytes. Legacy OLE presentations still use the PowerPoint Document stream. Encrypted files require an unlocked copy. A non-presentation Office package requires the correct application and a new PowerPoint export. Broken packages require repair or recovery from another copy.

The changes are in `extract/__init__.py`, `base.py`, `archive.py`, `office.py`, `images.py`, `worker.py`, `config.py`, `indexer.py` and the indexing settings. Scanned PDF pages retain their page number. Usable embedded text bypasses OCR. Read-only worksheets ignore inflated declared dimensions. Unsupported extensions, unavailable cloud-only files and inaccessible or damaged members remain outside searchable content.

## Existing records

The personal database was left untouched. After opening the updated application, use Indexing and Retry on each of the two existing errors. No rebuild is needed. The regression test uses a damaged file followed by a valid renamed PPTX and checks the same file ID, fresh timings and an unchanged rescan. The ZIP case mixes a broken member, a traversal path and valid searchable text.

## Follow-up hardening (2026-12-27)

- **`extract/archive.py`**:
  - Progress file writes are now atomic (write `.tmp`, replace) so the orchestrator never reads partial progress lines.
  - `_Budget.read()` now catches unexpected helper process crashes (`OSError`, `EOFError`, `BrokenPipeError`), replaces the helper pool, and continues processing remaining entries instead of aborting the archive.
  - Records structured `entry_stats` in `Extracted.meta` (`processed`, `failed`, `slow_entries`, `failed_entries`, `skipped`), surfaced in the Indexing **Processing details** modal via `GET /api/index/files`.
- **`extract/__init__.py` (`presentation_format`)**:
  - Case-insensitive OOXML entry detection (`ppt/presentation.xml`, `word/document.xml`, `xl/workbook.xml`).
  - Expanded leading-byte detection (`_describe_bytes`) to identify empty files, PDF, RTF, HTML/MHTML, XML, JSON, PNG/JPEG/GIF/BMP/WEBP, 7z/RAR/GZIP, plain text, and legacy OLE Word/Excel misnamed as `.ppt`, with actionable user recommendations.
- **`preview.py` & `api/app.py` (`slide_image`)**:
  - Slide preview and slide image endpoints now inspect actual file signatures via `presentation_format(path)`, so valid renamed PPTX files (like `Literature_Survey.ppt`) preview interactively as slides instead of falling back or returning HTTP 415.
- **Error inspector & filtering (`api/app.py`, `IndexingPage.tsx`)**:
  - Added `error_category` classification (`timeout`, `format_mismatch`, `archive`, `password_protected`, `permission`, `empty`, `size_limit`, `corrupted`, `storage`, `unsupported`, `other`) with filter dropdowns and CSV/JSONL export.
