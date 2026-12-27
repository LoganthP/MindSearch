# Completion report

This is the report for version 1.0.0, with the numbers brought up to 1.1.0. What 1.1.0 added is in [the changes](MINDSEARCH_CHANGELOG.md) and [the test results](MINDSEARCH_TEST_RESULTS.md).

Everything below was built and measured on 25 and 26 December 2026, on Linux with 2 processor cores, unless it says otherwise.

## 1. Features

The folder was empty, so the core application and the five advanced features were built together.

| Feature | State |
|---|---|
| Indexing: 109-file sample in all listed formats, OCR, ZIP, pause, stop, resume after a crash, changes, renames, copies | Works, tested |
| Search: meaning, words, names, scans, pictures; filters, sorting, saved searches, reasons for every result | Works, tested |
| Previews and interface: dark, light, phone width, keyboard, reduced motion | Works, tested in Chrome |
| Knowledge Graph Explorer | Works, tested |
| Ask My Files, with quotes | Works, tested |
| Ask My Files, with Ollama | Works, tried with Ollama 0.40 and `qwen2.5:3b` |
| Multimodal search | Works, tested |
| Memory Timeline | Works, tested |
| Smart Collections | Works, tested |
| Docker | Works, tested on Linux |
| Desktop app on Linux | Works, tested as an installed package: folder dialog, opening and revealing files, single instance, keep running, clean exit, no leftover process after a crash |
| Desktop app on Windows | **Not tested on Windows.** See item 10 |

## 2. Modules

| Folder | Contents |
|---|---|
| `backend/mindsearch` | Server, indexing, extraction, search, graph, questions, timeline, collections |
| `backend/tests` | 217 tests |
| `frontend/src` | Interface: eleven pages, previews, shared components |
| `frontend/tests`, `frontend/e2e` | 22 unit tests, 57 browser tests |
| `desktop` | Tauri shell and installer |
| `benchmark` | Labelled queries, quality, scale and calibration |
| `scripts` | Desktop build, sample library |
| `sample-library` | 109 files |
| `Dockerfile`, `docker-compose.yml`, `.env.example` | Container |

## 3. Database migrations

`001_core`, `002_user_data`, `003_knowledge`, `004_workspace`. The tables are listed in [How it works](ARCHITECTURE.md#storage).

## 4. Dependencies

Everything is new. Exact versions are in `backend/requirements.lock`, `frontend/package-lock.json` and `desktop/src-tauri/Cargo.lock`.

- Python: FastAPI, Uvicorn, Pydantic, LanceDB, PyArrow, NumPy, ONNX Runtime, tokenizers, scikit-learn, PyMuPDF, python-docx, python-pptx, openpyxl, xlrd, olefile, striprtf, Beautiful Soup, lxml, defusedxml, charset-normalizer, Pillow, pytesseract, watchdog, psutil, httpx
- Interface: React, React Router, TanStack Query and Virtual, Motion, three.js, d3-force-3d, Sigma, graphology, highlight.js, Lucide, Zustand, Tailwind, Vite
- Desktop: Tauri 2 with the dialog, notification, opener and single-instance plugins

`tokenizers` is kept below 1.0 and `sigma` at 3, because their next versions changed the interfaces used here.

## 5. Models

all-MiniLM-L6-v2, CLIP ViT-B/32, ms-marco-MiniLM-L-6-v2 and bert-base-NER by default. bge-small-en-v1.5 and multilingual-e5-small as alternatives. Revisions and checksums are fixed in `models.py`.

## 6. API

93 paths under `/api`. By area:

| Area | Paths |
|---|---|
| Application | `/health` `/app` `/stats` `/diagnostics` `/events` `/settings` `/settings/reset` `/privacy/clear` `/models…` `/library/strip` |
| Library | `/folders…` `/index…` |
| Search | `/search` `/search/suggest` `/search/history…` `/search/saved…` |
| Files | `/files/recent` `/files/{id}` and its `preview` `passage` `matches` `pages` `slides` `image` `thumbnail` `download` `open` `reveal` `related` `versions` `tags` `favourite` `hidden` `retry` |
| Knowledge graph | `/graph` `/graph/stats` `/graph/search` `/graph/entities` `/graph/node/{id}` `/graph/node/{id}/expand` `/graph/path` `/graph/compare` |
| Discovery | `/discover/constellation` `/discover/files` `/discover/clusters` `/discover/feed` `/discover/history` `/activity/feed` `/files/excerpts` |
| Ask my files | `/conversations…` `/conversations/{id}/ask` `/conversations/{id}/stop` `/conversations/{id}/export` `/llm` `/compare` |
| Multimodal | `/images/reference…` `/search/image-to-documents` |
| Timeline | `/timeline` `/timeline/heatmap` `/timeline/bounds` `/activity` `/versions/diff` |
| Collections | `/collections…` `/collections/suggestions…` `/collections/maintenance` `/collections/{id}/merge` `/collections/{id}/split` `/collections/{id}/summary` |

## 7. Automated tests

| | |
|---|---|
| Backend | 216 passed, 1 skipped (it checks an unreadable file, which the administrator account can always read) |
| Interface units | 22 passed |

## 8. Integration tests

| | |
|---|---|
| Browser tests against the real server and models | 57 passed. They include: no request leaves the computer, no console errors, no overflow on a phone |
| Docker | Image builds, becomes healthy, indexes a mounted folder, notices added, changed, renamed and deleted files, keeps its data after `down` and `up`, resets, reaches Ollama on the host. The library is read-only. Requests from foreign sites and names are refused |
| Ollama, `qwen2.5:3b` | 12 of 12 answers cited the right file and 11 held the expected fact. The twelfth was a bare citation, now replaced by quotes. 6 of 6 unanswerable questions refused. 4 to 24 seconds an answer |

Problems the tests found and that are fixed: a deadlock of the Windows service while loading libraries, a model installed during a pass being missed, a strip that stayed empty until the page was reloaded, reference numbers ranked below similar texts, quotes with a number that had nothing to do with the question.

## 9. Measurements

See [the README](../README.md#how-good-is-it). Raw numbers: `benchmark/results.json` and `benchmark/results-scale.json`. The note there about the separate queries matters: they are no longer entirely unseen.

## 10. Known limits

The full list is in [the README](../README.md#known-limits). The most important:

- **Windows.** The installer was built on Linux. In Wine 11 it installs, the program starts, and its search service indexes the whole sample library, searches, reads scans, notices changes and shuts down cleanly. It uninstalls completely and keeps your index. The window could not be shown, because Wine cannot run WebView2. So on Windows itself these are unproven: the window, the folder dialog, the tray, notifications, and opening files. Uninstalling while the program was open left files behind in Wine, so quit it first. Treat it as a first build to try, not as ready for release. It is not signed.
- **Docker was tested on Linux only**, not with Docker Desktop on Windows.
- **Scale** was measured to 2,500 files.
- **PyMuPDF is AGPL-3.0.** That matters if you distribute MindSearch. See [Privacy and security](PRIVACY_AND_SECURITY.md#licences).

## 11. Start with Docker

```
docker compose up --build -d
```

Then open <http://localhost:8083>. For your own folder, see [Installing](INSTALL.md#your-own-folders).
