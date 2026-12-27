# Changes

## 1.2.0, 26 December 2026

### New

- **Web search**: files, web or both; nine categories, filters, reader, saved pages, comparison of websites, watched topics. SearXNG, Brave, Tavily and open sources. [Details](WEB_SEARCH_IMPLEMENTATION.md)
- **Ask the web**, or files and web together, with the address of every source
- **Web pages in collections**, and their text in the library if you want
- **Folder chooser for Docker** on Windows: `choose-folders.cmd`
- **Health check and repair** of the index, daily backups
- **Presentation** of the graph, evidence on the start page, covering of private details
- [All interface changes](UI_UX_CHANGELOG.md)

### Fixed

- The camera of the 3D graph stuck to an item. Selecting, dragging, pinning and focusing are now separate. [Details](GRAPH_CAMERA_BUG_FIX.md)
- An answer was lost if the page was reloaded or left. History now says where was searched and whether it worked. [Details](HISTORY_PERSISTENCE_FIX.md)
- Interrupted runs lost their numbers; an empty mount emptied the index; files moved between folders lost their place in collections; lost vectors were not noticed; errors repeated without a pause. [Details](INDEXING_RELIABILITY_AUDIT.md)
- The menu led to empty pages instead of back to the search or conversation

### Changed

- "Ask my files" is called "Ask". "Focus" in the graph is called "Isolate"
- Dragging an item in the graph no longer pins it
- Very small files are indexed about a fifth slower, because each is checked again after reading

## 1.1.0, 26 December 2026

### New

- **3D knowledge graph** beside the 2D one: turn, move, zoom, fit, map, several selected items, dragging, expanding and folding, filters, grouping by topic or project, focus, inspector with evidence, and a 2D fallback without WebGL
- **Path finder**: how two items are connected, with the evidence for each step
- **Comparison** of two or more items: what is shared, what is not
- **Constellation**: all files in space, near each other when they are alike
- **Discovery feed**, topic explorer and groups in Explore
- **Workspace focus** on a collection, folder, project or topic, everywhere
- **Quick look** with `Space` from any list
- **Visual history** of searches, with their filters and focus
- **Drag and drop** to collections
- Side bar, top bar with breadcrumbs, `G` and a letter to jump, a larger command palette
- Settings: appearance, search, storage and advanced sections; density, movement and preferred graph view; back to defaults
- Activity: filters by kind, file type, words and dates; details; changes to collections
- Indexing: current folder, elapsed time and rate, errors with a way to retry
- Page strip in the PDF preview, actual size and overview map for pictures

### Fixed

- **Usage reports of ONNX Runtime are switched off.** They were on in 1.0.0. See [the audit](MINDSEARCH_AUDIT.md) and [Privacy and security](PRIVACY_AND_SECURITY.md)
- Searches for a single general word such as "notes" found nothing
- Search history and activity were deleted without a question
- Source numbers did nothing while an answer was being written
- Lists stayed grey for ever after a failed request
- The other points in [the audit](MINDSEARCH_AUDIT.md)

### Compatibility

- **Your data stays.** One database step is added, `004_workspace`: one new column for search history. Nothing is changed or deleted, and no file is read again
- All earlier addresses of the API answer as before. New: `/graph/path`, `/graph/compare`, `/discover/…`, `/activity/feed`, `/files/excerpts`, `/settings/reset`, and an optional focus on existing ones
- `docker-compose.yml` differs only in the version of the image. `.env` is not touched
- New in the interface: `three` and `d3-force-3d`. Nothing new in the server
- Version 1.0.0 was not tried on a database that 1.1.0 has opened. Copy the data volume first if you may want to go back

## 1.0.0, 25 December 2026

First version.
