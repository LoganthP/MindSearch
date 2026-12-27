# Test results for 1.1.0

Run on 26 December 2026 on the final code, on Linux with 2 processor cores and no graphics card, against the real server, the real models and the sample library of 109 files.

| | Before (1.0.0) | Now |
|---|---|---|
| Backend, with integration tests | 202 passed, 1 skipped | **216 passed, 1 skipped** |
| Interface units | 18 passed | **22 passed** |
| Browser tests (Playwright, Chrome) | 29 passed | **57 passed** |

The skipped test checks an unreadable file, which the administrator account of the test computer can always read.

## What the browser tests cover

| Asked for | Test |
|---|---|
| Every page and way to it | Side bar, breadcrumbs, letters, palette, and all pages without an error in the console |
| Search, filters, previews | Words, meaning, scans, pictures, file kinds, chips, history, quick look, PDF pages, picture zoom |
| Camera of the graph | Wheel, buttons, turn, move, fit, reset, map |
| Selecting | One, several, dragging, deselecting, empty click, `Esc` |
| Graph filters, groups, focus, 2D and 3D | Kinds, connections, topics, projects, switching both ways |
| Paths | Every step is a stored connection with evidence |
| Without WebGL | Graph and constellation work and say why they look different |
| Leaving the graph | Releases its memory and worker |
| Collections | Create, rename, favourite, filter, merge, drag, remove, delete. Files stay |
| Indexing | Pause, resume, check, retry, rebuild on the real indexer |
| Ask my files | Writing, stopping, sources open the right page, follow-up, export, refusal |
| Activity | Kind, file type, words, day, details |
| Settings | Every choice is stored and is there after reloading; theme, density, movement |
| Focus | Narrows every page and is remembered |
| Keyboard only | Graph, results, palette, dialogs |
| Sizes | 1920 × 1080, 1440 × 900, 1280 × 800, 1024 × 768, 768 × 1024, 390 × 844: nothing scrolls sideways |
| Privacy | No request leaves the computer |

## Docker, and your data

Version 1.0.0 indexed the sample, and a collection, a favourite, a search, a conversation and a theme were made. Then 1.1.0 started on the same volumes, with the protections of `docker-compose.yml` (read-only system, no capabilities).

| | |
|---|---|
| Files, passages, vectors, graph, collection, favourite, history, conversation, theme, time of last indexing | The same before and after |
| Database step 004 | Applied, nothing read again |
| After a restart | The same, healthy |
| All twelve pages opened in Chrome | No error, no failed request, nothing asked from another address |

This was Docker on Linux. Docker Desktop on Windows was not tested here.

## Search quality, unchanged

| | |
|---|---|
| Queries used while tuning | MRR 0.94, nDCG 0.94 |
| Separate queries | MRR 0.89, nDCG 0.91 |
| Questions | right file 12 of 12, answer in the quote 11 of 12, refused when there is no answer 6 of 6 |

## Speed

| | |
|---|---|
| First page ready | 0.4 s |
| Opening another page | Collections 79 ms, Activity 71, Explore 101, Indexing 117, Timeline 360, graph 1,087 |
| Search, median and slowest 5 percent | 66 ms, 175 ms |
| Graph, path, comparison, feed, activity (server, median) | 7, 3.5, 1.3, 4, 3 ms |
| 3D graph without a graphics card | 46 pictures a second for the first view, 28 with 400 items, 24 with 800, 15 with 1,500 |
| Drawn while nothing moves | 0 pictures in 3 seconds |

More in [the 3D graph](MINDSEARCH_3D_GRAPH.md#speed).

## Windows installer

`MindSearch_1.1.0_x64-setup.exe` was built on Linux and tried in Wine 11: it installs, its search service starts, indexes the sample (104 files searchable, as on Linux), searches, and serves every page without an error. Wine cannot show the program's own window, so the pages were opened in Chrome instead.

The first try stopped with "illegal instruction". Version 1.0.0 stopped at the same place, because Wine does not ask Linux for a feature (AMX) that the server processor of this test computer offers and the model library uses. With that permission given from outside, it ran. Windows gives it by itself, and ordinary desktop processors do not have the feature.

## Not tested

- A computer with a graphics chip, Firefox, Safari, a real phone or a screen reader
- Docker Desktop on Windows, and the public tunnel
- The desktop app on Windows itself
