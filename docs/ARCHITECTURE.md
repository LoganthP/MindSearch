# Desktop architecture

The Rust process starts the engine, binds its lifetime to the app, owns the tray and window and exposes a narrow native command and event interface. The UI runs inside the webview. No container or separately deployed server is necessary.

- `desktop/src-tauri/src/main.rs` owns startup, file and folder selection, launcher integration, single instance behavior and shutdown.
- `backend/mindsearch/storage.py` probes local volumes using Windows volume APIs or macOS diskutil. It reconciles identities with SQLite every 12 seconds. Disconnects move indexed paths into an offline namespace in one transaction, preserving file IDs. Reconnection restores paths and requests incremental indexing.
- `backend/mindsearch/indexer.py` handles scanning, notification coalescing, hashing, extraction, embeddings and persistent job recovery. Drive notifications schedule scans. A slower hourly sweep catches missed events. Manual roots use the configured rescan interval.
- `backend/mindsearch/vault.py` isolates provider secrets from React. Optional hosted generation in `llm.py` accepts retrieved passages and the current question. The UI requests confirmation for each hosted turn.
- `frontend/src/components/Storage.tsx` exposes consent and device scope. `LibraryPage.tsx` navigates indexed paths, even offline. `graph/space.ts` keeps navigation transforms independent of selection and explicit pins.

## Historical architecture notes

# How MindSearch works

```
            browser (Docker)              Tauri window (desktop)
                     \                      /
                      React interface, one build
                                 |
                    FastAPI server, 127.0.0.1 only
     +---------------+-----------+-----------+----------------+
     | search        | ask       | graph     | timeline,      |
     | query.py      | ask.py    | graph.py  | collections    |
     | search.py     | llm.py    | entities  |                |
     +-------+-------+-----+-----+-----+-----+--------+-------+
             |             |           |              |
        LanceDB        ONNX Runtime   SQLite + FTS5  indexer.py
        (vectors)      (models)       (everything    |
                                       else)         worker processes
                                                     (parsers, OCR)

     web/ : own thread -> SearXNG (own container), Brave, Tavily, open sources -> websites
```

One process serves the interface, the API and the indexing queue. The desktop app starts exactly the same server as the container, on its own port, and stops it when it closes.

## Indexing

1. **Discover.** Folders are walked with their exclusions. A file whose size and time are unchanged is not opened. The rest are hashed (SHA-256).
2. **Deduplicate.** Extracted content belongs to the hash, not the path. Copies, renames and moves therefore cost nothing: the text, vectors, tags and collection places stay.
3. **Extract.** Worker processes read the file. A parser that crashes, hangs or eats memory takes down only its worker; the file is listed as a problem and the queue goes on.
4. **Recognise.** Images and PDF pages without text go through Tesseract. Recognised text is stored apart, with its confidence.
5. **Understand.** Text is cut into passages of about 200 words along headings, functions, slides and sheets, and each passage gets a vector. Images get a vector from CLIP, main colours, a perceptual hash and a kind (photo, diagram, chart, code editor and so on).
6. **Connect.** Names, technologies and topics become graph nodes. Every edge keeps the passage that proves it.

The `files` table is the queue: a file waiting to be read has `status = 'pending'`. Pausing, stopping or losing power loses nothing: the next start carries on, in the same run. `integrity.py` compares database, word index and vectors, and repairs them. See [the audit](INDEXING_RELIABILITY_AUDIT.md).

## Searching

A query is first read for hints: file types, dates, sizes, colours, kinds of picture. What was understood is shown as chips that can be removed.

The remaining words go to separate searches: meaning (vectors), words (FTS5, BM25), file names, and pictures (CLIP). Each returns a ranked list, and [reciprocal rank fusion](https://plg.uwaterloo.ca/~gvcormac/cormacksigir09-rrf.pdf) merges them, because their scores have nothing in common. A small cross-encoder then re-reads the best passages. It may move a result up, never out.

Each model has its own cut-off, measured with `benchmark/calibrate.py`. Below it nothing is shown, which is why a nonsense query usually returns an empty page rather than ten weak guesses.

Results say why they are there: which search found them, at what rank, with the measured similarity and the passage. There is no "confidence percentage", because none of these numbers is a probability.

## Asking

Passages are retrieved as above, then checked: is there enough evidence? If not, the answer is a fixed refusal. If so:

- **without a language model** the sentences that best answer the question are quoted. A "how many" question is only answered by a sentence that has a number in it;
- **with Ollama** the passages go to the model between unguessable markers, with the instruction to treat them as text and not as orders. Afterwards every citation is checked: invented numbers are removed, sentences nothing supports are pointed out, and an answer that cites nothing is replaced by the quotes.

An answer is made in a thread of the server and saved while it is written, so it does not depend on the page that asked. For the web, `retrieve_web` searches, reads up to six pages and uses their passages in the same way. Passages from files and from the web are never mixed into one list without saying which is which, and passages from files are never part of a web search.

Comparing files does not use a language model. It pairs passages by similarity and lists what is shared, reworded, and only in one of them.

## Storage

| Where | What |
|---|---|
| `mindsearch.db` | SQLite, in WAL mode. Files, text, full-text index, graph, history, collections, settings |
| `vectors/` | LanceDB, one table per model, so changing model needs no re-reading of files |
| `thumbnails/` | Small previews, made again when missing |
| `backups/` | Copies of the database: one a day and one before each update, three kept |
| `saved-pages/` | Text of web pages you chose to keep, indexed like a folder |
| `uploads/` | Example pictures for visual search, deleted after an hour |

Migrations are numbered SQL files in `backend/mindsearch/migrations`, applied in one transaction each at start-up.

| Migration | Tables |
|---|---|
| `001_core` | folders, contents, files, chunks, chunks_fts, names_fts, images, ocr_results, embeddings, index_jobs, processing_errors, settings |
| `002_user_data` | search_history, saved_searches, favourites, collections, collection_files, file_tags, collection_suggestions, suggestion_files, activity, file_versions |
| `003_knowledge` | graph_nodes, graph_edges, content_entities, content_analysis, conversations, messages, citations |
| `004_workspace` | One column in search_history: the first files a search found |
| `005_web_and_jobs` | web_items, collection_items, web_alerts, web_alert_hits, content_private; more columns for runs, folders, history, saved searches, conversations and citations |

## Models

| Model | For | Size | Licence |
|---|---|---|---|
| all-MiniLM-L6-v2 | Meaning of English text (default) | 24 MB | Apache-2.0 |
| bge-small-en-v1.5 | The same, alternative | 35 MB | MIT |
| multilingual-e5-small | About 100 languages | 135 MB | MIT |
| CLIP ViT-B/32 | Pictures | 156 MB | MIT |
| ms-marco-MiniLM-L-6-v2 | Second reading of results | 24 MB | Apache-2.0 |
| bert-base-NER | Names of people, organisations, places | 110 MB | MIT |

All are quantised ONNX files that run on the processor. MiniLM is the default because it separated right from wrong answers best on the sample library, and is twice as fast as BGE.

## Interface

React, TypeScript, Tailwind and Motion. Server state lives in TanStack Query and is refreshed by server-sent events. Lists are virtualised. The graph is drawn in 3D with three.js and laid out in a web worker, or in 2D with Sigma and ForceAtlas2. See [the 3D graph](MINDSEARCH_3D_GRAPH.md).

## Discovery

`discover.py` holds what Explore, the constellation, the feed and the visual history show. Places in the constellation come from the vectors and stay the same while the files do. The feed is computed from stored vectors, connections and hashes. The focus is resolved to a set of files in one place, `Graph.files_within`, and every query applies it.

## Decisions worth knowing

- **SearXNG in its own container.** It is a separate program under the AGPL, used over its interface. MindSearch works without it.
- **Nothing from a website reaches your browser directly.** Text, pictures and icons pass through the server, which checks addresses and makes pictures anew.
- **LanceDB and SQLite, not one database.** Both are embedded, so there is no service to run. SQLite is the authority: vectors with no matching content are ignored and cleaned up.
- **One orchestrating thread.** Extraction is parallel, decisions are not. That keeps the state of a file simple to reason about.
- **Own readers for .doc and .ppt.** The usual converters are large office suites. The built-in readers take the text only, and refuse encrypted files.
- **Topics from descriptions, not training.** A topic is attached when a file is clearly closer to one topic description than to the others, always with the sentence that shows it.
