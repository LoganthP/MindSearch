# The new interface

Pictures are from the running program with the sample library, at 1440 by 900.

## Before and after

| | Before | After |
|---|---|---|
| Search | ![](images/before/home.webp) | ![](images/after/home.webp) |
| Results | ![](images/before/results.webp) | ![](images/after/results.webp) |
| Explore | ![](images/before/explore.webp) | ![](images/after/explore.webp) |
| Knowledge graph | ![](images/before/graph.webp) | ![](images/after/graph.webp) |
| Ask my files | ![](images/before/ask.webp) | ![](images/after/ask.webp) |
| Visual search | ![](images/before/visual.webp) | ![](images/after/visual.webp) |
| Timeline | ![](images/before/timeline.webp) | ![](images/after/timeline.webp) |
| Collections | ![](images/before/collections.webp) | ![](images/after/collections.webp) |
| Indexing | ![](images/before/indexing.webp) | ![](images/after/indexing.webp) |
| Activity | ![](images/before/activity.webp) | ![](images/after/activity.webp) |
| Settings | ![](images/before/settings.webp) | ![](images/after/settings.webp) |
| Light theme, search | ![](images/before/light-home.webp) | ![](images/after/light-home.webp) |
| Light theme, results | ![](images/before/light-results.webp) | ![](images/after/light-results.webp) |
| Light theme, explore | ![](images/before/light-explore.webp) | ![](images/after/light-explore.webp) |
| Light theme, graph | ![](images/before/light-graph.webp) | ![](images/after/light-graph.webp) |

New pages and views:

| | |
|---|---|
| Constellation | ![](images/after/constellation.webp) |
| A collection | ![](images/after/collection.webp) |
| Quick look | ![](images/after/quick-look.webp) |
| Storage | ![](images/after/storage.webp) |

## Design

The idea is a workspace, not a page of cards: your own files are the decoration.

- **Colour** has a job. Cyan is what is selected or active, blue is the main action, violet is something MindSearch worked out by itself. Each kind of file has one colour, the same in lists, charts and the graph.
- **Surfaces** are graphite and midnight in three depths. Glass is used only for what floats above something else: bars over the graph, menus, the command palette.
- **Spacing** comes from one scale. Settings, Appearance changes it for the whole program.
- **Type** is Schibsted Grotesk, with JetBrains Mono for code only. Both are part of the program, nothing is fetched.

All values are in `frontend/src/index.css`.

## Getting around

- **Side bar** with every page in three groups: Find, Discover, Library. It folds to icons, and becomes a bar at the bottom on a phone.
- **Top bar** with where you are, the focus, the actions of the page and "Jump to anything".
- **Letters.** `G` and then a letter jumps to a page: `S` search, `A` ask, `V` visual, `E` explore, `K` graph, `C` constellation, `T` timeline, `L` collections, `I` indexing, `H` activity.
- **Command palette** (`Ctrl K`): pages, files, collections, topics, settings, themes, indexing, and on the graph its actions.

## New abilities

| | |
|---|---|
| Workspace focus | Limit search, questions, graph, timeline and activity to one collection, folder, project or topic. It stays until you clear it. The library is untouched |
| Quick look | Point at any file and press `Space`. Arrow keys go through the list |
| Constellation | All files in space. Files that are alike in meaning are near each other |
| Discovery feed | Files that belong together but are kept apart, threads across projects, look-alikes, copies. Each says why |
| Path finder and comparison | In the graph. See [the 3D graph](MINDSEARCH_3D_GRAPH.md) |
| Visual history | Earlier searches with pictures of what they found. Opening one restores its filters and focus |
| Drag to a collection | From results, recent files and collections |

## Movement

Ordinary changes take 160 to 250 milliseconds. Camera flights in the graph take about half a second. Nothing moves by itself when nobody touches it. "Less movement" in the system or in Settings, Appearance turns movement off, camera flights included.

## Sizes

Checked by an automated test and by eye at 1920 × 1080, 1440 × 900, 1280 × 800, 1024 × 768, 768 × 1024 and 390 × 844. No page scrolls sideways.
