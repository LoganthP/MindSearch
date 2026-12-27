# Web Search Reliability

## Root Causes

1. **Docker-dependent setup in earlier builds**: The older installed desktop build still displayed SearXNG as the primary provider ("Not set up / part of the Docker setup") and used ambiguous "Use only this" buttons.
2. **Incomplete source diagnostics & edge cases**:
   - `OpenSources` reported raw Python method names (`learn`, `stack`, `sepia`) instead of human-readable labels when sub-sources timed out or failed.
   - `wikipedia()` and `crossref()` indexed directly into response dicts (`d["query"]["search"]`, `d["message"]["items"]`), throwing `KeyError` on malformed error payloads.
   - `arxiv()` sent empty `search_query` strings when a query contained only single-character tokens.
   - Cached responses had no explicit "Refresh" control to bypass the 10-minute in-memory cache.
   - Provider cards in Settings displayed raw category keys and unformatted rate-limit timestamps.

## Changes

- **Zero-setup default architecture** ([providers.py](file:///c:/Users/logan/Downloads/Mindsearch/backend/mindsearch/web/providers.py), [service.py](file:///c:/Users/logan/Downloads/Mindsearch/backend/mindsearch/web/service.py)):
  - SearXNG is excluded from the default provider list unless `web_searxng_url` or `MINDSEARCH_SEARXNG_URL` is explicitly configured.
  - **Open sources** is active immediately on first launch with zero API keys, Docker, or external services required.
  - Added **Hacker News** (official zero-key Algolia search API) to `technology`.
  - Added `SOURCE_NAMES` display labels for all open sub-sources so partial-failure banners show readable names (`Wikipedia`, `MDN`, `Microsoft Learn`, `Crossref`, `OpenAlex`, `arXiv`, `GitHub`, `Stack Overflow`, `Hacker News`, `Openverse`, `Wikimedia Commons`, `PeerTube`, `Internet Archive`).
  - Guarded `wikipedia()`, `crossref()`, and `arxiv()` against malformed payloads and short-token queries.
  - Added `fresh: bool = False` to `POST /api/web/search` and `Web.search()` so users can explicitly refresh cached results.
- **Credential security** ([vault.py](file:///c:/Users/logan/Downloads/Mindsearch/backend/mindsearch/vault.py)):
  - Optional provider keys (`brave`, `tavily`, `github`) use Windows Credential Manager on Windows and macOS Keychain on macOS in desktop mode via the native password dialog, never stored in frontend state or logs.
- **Settings & Search UI** ([SettingsPage.tsx](file:///c:/Users/logan/Downloads/Mindsearch/frontend/src/pages/SettingsPage.tsx), [Web.tsx](file:///c:/Users/logan/Downloads/Mindsearch/frontend/src/components/Web.tsx), [web.ts](file:///c:/Users/logan/Downloads/Mindsearch/frontend/src/lib/web.ts)):
  - Replaced "Use only this" with **Automatic best available**, **Prefer this service**, priority dropdowns, and enable/disable toggles.
  - Collapsed optional API-key providers (`Brave Search`, `Tavily`) under "Connect ... (optional API key)" until the user chooses to configure them.
  - Displayed supported categories as readable chips, local-timezone last-success timestamps, and live rate-limit cooldown countdowns.
  - Added a **Refresh** action beside cached search timestamps and human-readable labels for unavailable sub-sources.

## Available Providers & Coverage Limitations

| Provider | Credentials | Supported Categories | Coverage Note |
|---|---|---|---|
| **Open sources** (default) | None | General, Images, Videos, Academic, Documentation, Code, Technology | Specialized public APIs (Wikipedia, MDN, Microsoft Learn, Crossref, OpenAlex, arXiv, GitHub, Stack Overflow, Hacker News, Openverse, Wikimedia Commons, PeerTube, Internet Archive). **Not equivalent to unrestricted whole-web search.** |
| **Brave Search** (optional) | User API key | General, News, Images, Videos, Documentation, Code, Products, Technology | Independent web index via official API. |
| **Tavily** (optional) | User API key | General, News, Academic, Documentation, Code, Technology | Research-focused official API. |
| **SearXNG** (optional, hidden unless URL configured) | Self-hosted URL | All | Only shown when explicitly configured; not required or started by default. |

- `news` and `products` remain transparently unavailable under default zero-key Open sources because no general global news or product-catalog public API is configured without credentials.

## Verification

- Live public API probe:
  - `general` (`"sqlite"`): **18 hits**, graceful partial-failure label: `Crossref (did not respond in time)`.
  - `technology` (`"rust"`): **40 hits** from `github`, `hacker news`, `stackoverflow`, `wikipedia`, **0 failures**.
- Unit & API tests: `backend/tests/test_web.py` covers fallback, deduplication, SSRF protection, key secrecy, cache bypass (`fresh=True`), malformed payloads, short queries, and provider disablement.
