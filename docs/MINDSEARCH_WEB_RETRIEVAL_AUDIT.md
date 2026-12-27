# MindSearch Web Retrieval Audit & Fixes

## 1. Root Cause of the `conversation-2.md` Defect

In the uploaded `conversation-2.md`, asking `"What are the topics or the chapters in the MongoDB?"` with scope **"Entire library and the web"** returned ONLY local quotes from `MongoDB-The-Definitive-Guide-2nd-Edition.pdf` and silently omitted external web evidence.

Two root causes were confirmed in `backend/mindsearch/ask.py`:
1. **Unfiltered conversational query + overly strict passage threshold:** `retrieve_web()` sent the full sentence to open providers and required `coverage >= 0.6` over all terms including generic words (`"topics"`, `"chapters"`), discarding legitimate MongoDB pages.
2. **Silent fallback in `_quotes()`:** When `retrieve_web()` returned zero passages in `all` (`Both`) mode, `_quotes()` silently printed only `## In your files` without indicating that web search had returned nothing or failed.

A secondary bug was discovered during the live MongoDB acceptance test:
3. **Generic words drowned out canonical pages:** Searching `"topics chapters mongodb"` returned 10 results including `"Fuzzy concept - Wikipedia"`, causing the fallback entity query (`"mongodb"`) to be skipped because `len(found) >= 4`.
4. **Local retrieval skipped Table of Contents chunks:** `retrieve()` unconditionally filtered `heading != "Contents"` and required `coverage >= 0.7` without an embedding model, causing `MongoDB-The-Definitive-Guide-2nd-Edition.pdf` to return 0 passages for the chapter/topics question.

## 2. Architecture Fixes Implemented

- **`backend/mindsearch/ask.py`**:
  - `retrieve()`: Allows `Contents` chunks when the question asks for topics/chapters/contents/outline; computes `core_coverage` + `body_coverage` + TOC boost when no reranker/embedding model is active.
  - `retrieve_web()`: Strips conversational filler, separates `core_terms` from generic words, always runs the clean `fallback_q` entity query alongside `concise_q` when generic words are present, consults `documentation` open sources for technical queries, and ranks hits by title/URL/site relevance to `core_stems` before opening up to 6 pages.
  - `_quotes()`: Always outputs explicit `## In your files` and `## On the web` sections in `all` mode — including explicit notes if either side returned no passages or failed.
  - `_make_diag()`: Always attaches structured `detail["diagnostics"]` (even on empty/refused answers) with `scope`, `local_executed`, `web_executed`, `local_considered`, `local_kept`, `web_providers`, `web_queries`, `web_results`, `web_pages_read`, `web_pages_unread`, `web_passages_kept`, `web_errors`, `sources_used`, `reranked`, `local_ms`, `web_ms`, and `total_ms`.
- **`backend/mindsearch/web/providers.py`**:
  - Preserves zero-setup `OpenSources` default provider (no Docker, no mandatory API keys).
  - Includes display labels (`SOURCE_NAMES`), Hacker News Algolia API in `technology`, guarded payload parsing, and honest coverage notes (specialized public indexes, **not** unrestricted whole-web search).
- **`frontend/src/pages/AskPage.tsx`**:
  - Added collapsible **Retrieval diagnostics** panel on every answer displaying `detail.diagnostics`.
  - Distinct citation chip styling (`cyan` for local files, `out`/amber for external web sources).

## 3. Search Provider Coverage & Limitations

- **Default zero-setup provider (`Open sources`)**: Wikipedia, OpenAlex, Crossref, arXiv, GitHub public search, Stack Overflow, MDN, Microsoft Learn, Hacker News (Algolia), Openverse.
- **Transparency**: Specialized public APIs do **not** equal unrestricted whole-web search (e.g., `news` and `products` are not claimed under `Open sources`).
- **Optional providers (collapsed by default)**: Brave Search and Tavily (user-supplied API key stored via OS credential storage — never bundled in app code or frontend config).
