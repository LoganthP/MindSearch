# MindSearch Three-Mode MongoDB Acceptance Test

**Question:** `"What are the topics or the chapters in the MongoDB?"`  
**Indexed PDF (read-only temp copy):** `MongoDB-The-Definitive-Guide-2nd-Edition.pdf` (`10,597,492` bytes, `1,132` passages)  
**Original user DB / files touched:** No (isolated temp directory + temp SQLite DB)  
**Indexing time (no ONNX models):** `3.68 s` warm (`17.63 s` initial cold copy)  
**Web provider:** `Open sources` (live internet requests, no API keys, no Docker)  
**Saved raw trace:** `C:\Users\logan\.gemini\antigravity\brain\c2ea9271-3b4b-4382-96f1-c0ae1133b6ee\scratch\mongodb_3mode_results.json`

## Verification Matrix

| Verification | Local (`files`) | Web (`web`) | Both (`all`) |
|---|---|---|---|
| Local retrieval executed | **Yes** (`21.1 ms`) | **No** (`0.0 ms`) | **Yes** (`13.6 ms`) |
| External retrieval executed | **No** (`0.0 ms`) | **Yes** (`4836.2 ms`) | **Yes** (`14.0 ms` cached from step 2) |
| Local PDF citation | **Yes** (pages 17, 18) | **No** | **Yes** (pages 17, 18) |
| External citations | **No** | **Yes** (2 URLs) | **Yes** (2 URLs) |
| Correct source labels | **Yes** | **Yes** | **Yes** (`## In your files` & `## On the web`) |
| Retrieval diagnostics populated | **Yes** | **Yes** | **Yes** |
| Pass/Fail | **PASS** | **PASS** | **PASS** |

## Actual Output Summaries

### Test A — MY LIBRARY (`files`)
- **Engine:** `quotes` | **Sources used:** `{ local: 2, web: 0 }` | **Elapsed:** `0.30 s`
- **Citations:** `MongoDB-The-Definitive-Guide-2nd-Edition.pdf` — **page 17** (*Preface / How This Book Is Organized*) and **page 18** (*Sharding*).
- **Excerpt:**
  - *"In Chapter 1 we provide background about MongoDB: why it was created, the goals it is trying to accomplish, and why you might choose to use it for a project."* [2]
  - *"Chapter 2 also provides a first look at working with MongoDB, getting you started with the database and the shell... In Chapter 3, we describe how to perform those basic write operations..."* [2]
  - *"Chapter 17 discusses how to introspect what MongoDB is doing."* [3]

### Test B — WEB (`web`)
- **Engine:** `quotes` | **Sources used:** `{ local: 0, web: 2 }` | **Elapsed:** `5.11 s`
- **Queries sent:** `["topics chapters mongodb", "mongodb"]`
- **Results found:** `35` | **Pages read:** `6` (`0` unread) | **Provider error note:** `Crossref: did not respond in time` (gracefully handled without blocking).
- **Pages read:** Wikipedia (`MongoDB`, `MongoDB Inc.`), Microsoft Learn (`Azure Cosmos DB for MongoDB`, `RAG using Semantic Kernel...`), MDN (`Topics API`, `Express Tutorial Part 3: Using a Database (with Mongoose)`).
- **Citations:**
  - `https://learn.microsoft.com/en-us/shows/python-data-science-day-2024/rag-using-semantic-kernel-with-azure-openai-and-azure-cosmos-db-for-mongodb-vcore-python-data-science-day` [1]
  - `https://developer.mozilla.org/en-US/docs/Learn_web_development/Extensions/Server-side/Express_Nodejs/mongoose` [3]

### Test C — BOTH (`all`)
- **Engine:** `quotes` | **Sources used:** `{ local: 2, web: 2 }` | **Elapsed:** `0.30 s`
- **Sections output:**
  - `## In your files`: Quotes pages 17 & 18 from `MongoDB-The-Definitive-Guide-2nd-Edition.pdf` (`[2]`, `[3]`).
  - `## On the web`: Quotes Microsoft Learn (`[4]`) and MDN (`[6]`).
- **Distinction check:** Local and external sections are strictly separated with independent citations and zero conflation.

## Known Limitation Observed
- Without a local LLM (e.g. Ollama) connected, MindSearch runs in honest `quotes` mode rather than synthesized prose; and because `Open sources` searches specialized public indexes (Wikipedia/MDN/Microsoft Learn/Crossref), it is not whole-web search (e.g., it does not index commercial book retailer TOC pages). Crossref timed out during the run and was surfaced cleanly in diagnostics rather than failing the query.
