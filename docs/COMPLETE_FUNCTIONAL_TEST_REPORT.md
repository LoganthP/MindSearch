# Test report for 1.2.0

26 December 2026. Linux, 2 processor cores, no graphics card, Chrome with software drawing. **Nothing here was run on Windows.**

## Summary

| Tests | Result |
|---|---|
| Backend (`pytest`), with the real models, nine of them against real search engines | 271 passed, 1 skipped (it needs a user without administrator rights) |
| Interface units (`vitest`) | 25 passed |
| Interface in a real browser (`playwright`) | 85 passed |
| The same, with real search engines and websites | 3 passed |
| Docker: build, start, update from 1.1.0, kill, start again | Passed |

Both large suites ran on the finished code.

## What the tests cover

| Area | Checked | Where |
|---|---|---|
| **Web search** | All nine categories against real engines. Filters, order, paging, merging of duplicates, cancelling, every kind of failure, another service stepping in, keys never returned | `test_web.py`, `web.spec.ts` |
| | Exactly which words and choices are sent, and nothing else | `web.spec.ts` |
| | Addresses in the own computer and network, names that point there, redirects into it | `test_web.py`, `web.spec.ts` |
| | Pictures come through MindSearch, not from other websites | `web.live.spec.ts` |
| **Ask** | Files, web, both. Citations point to pages that were read. Questions about files never reach the web. Refusal without evidence | `test_web.py`, `test_features.py` |
| **Indexing** | All problems in [the audit](INDEXING_RELIABILITY_AUDIT.md), and as before formats, changes, moves, copies, pausing, stopping. Originals stay unchanged to the byte | `test_reliability.py`, `test_indexer.py` |
| **History** | Restart, reload in the middle of an answer, crash, damaged database, update, rename, repeat, delete | `test_reliability.py`, `web.spec.ts` |
| **3D graph** | The 18 cases, unsteady clicks, lost releases, touch, presentation. The camera is checked after each step | `graph.spec.ts` |
| **Pages** | Every page and setting, keyboard, focus, collections by hand, previews, timeline, no error in the console | `app.spec.ts`, `workspace.spec.ts`, `care.spec.ts` |
| **Sizes** | 20 views at 6 widths, in dark, and at two widths in light | by script, looked at by eye |

The browser tests for errors and paging use a stand-in for the search engine (`e2e/search_double.py`), so that they always get the same answers. It exists only in the tests.

## Found by the tests and fixed before delivery

- Without any folder, the web could not be searched either
- A button pushed the menu of a collection out of the bar
- "Clear selection" lay under the number of items in the graph
- After a focus the turning point could by chance be the item again
- SearXNG did not start on a computer without IPv6
- On phones, earlier conversations and sources could not be reached

## Docker

Version 1.1.0 was started and filled with a collection, a favourite, a search, a conversation and a setting. Then the new files were put in place.

| | |
|---|---|
| After the update | Everything still there. No file read again. A copy of the database was made first |
| Two folders added with the chooser | Mounted read-only, added by themselves, searchable |
| SearXNG | Healthy, no port on the computer, results in MindSearch |
| Killed without warning, started again | Answering after 3 seconds, with everything there |

The folder chooser was tested in PowerShell 7 on Linux, with spaces, quotes, `$`, equal names and folders inside others. Its window for picking a folder exists only on Windows and **was not seen working**.

## Speed

Measured in Docker on the computer above.

| | |
|---|---|
| Web search, three to five searches per category | General 0.8 to 1.2 s, news 0.9 to 1.3, images 1.4 to 1.9, documentation 1.0 to 1.2, code 1.1 to 1.3, products 1.0 to 1.1, technology 1.3 to 1.5, academic 1.8 to 2.7, videos 1.4 to 4.0 |
| The slowest single search seen | 6.5 s, academic |
| Reading a page | 0.13 to 1.2 s |
| Answer from the web, without a language model | 1.5 to 4.8 s |
| Search in files, 40 searches, first use of the models not counted | 93 ms median, 223 ms slowest |
| Other requests (lists, history, activity, status) | 1.5 to 8 ms median |
| Start page ready | 0.5 s. Other pages open in 0.1 to 0.6 s, the 3D graph in 1.1 s |
| Turning the graph, 146 items, no graphics card | 47 pictures a second. Zooming 48 |
| Pictures drawn while nothing moves | 0 |
| Memory | MindSearch 0.6 to 0.9 GB, SearXNG 0.13 to 0.18 GB |

For indexing, see [the audit](INDEXING_RELIABILITY_AUDIT.md#speed-now). Times for the web depend on your connection and on the engines.

## Not tested, or only in part

- Windows: Docker Desktop, the chooser's window, the desktop app. **The Windows installer was not built again for 1.2.0**
- Brave Search and Tavily with a working key
- Written answers from the web with Ollama. The same code writes answers from files, where it is tested with a stand-in for the model
- A graphics card, Firefox and Safari
- Topics that are watched over days. That new pages are found and reported was tested by moving the clock
- Libraries larger than 4,000 files in this version
