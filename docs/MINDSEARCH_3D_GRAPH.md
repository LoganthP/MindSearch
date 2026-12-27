# The 3D knowledge graph

![The graph](images/after/graph.webp)

Everything in it comes from the index. An item is a file, a folder or project, or something found in a file. A connection is a row in the database that keeps the passage, picture or folder it came from. The view adds nothing.

## Using it

| To | Do |
|---|---|
| Turn | Drag, or the arrow keys |
| Move | Drag with the right button, or choose the hand and drag, or `Shift` and the arrow keys |
| Zoom | Wheel, the buttons, or `+` and `-`. It goes towards the pointer |
| Show everything, start again | The buttons beside the map, or `F` and `0` |
| Select, several | Click, then `Shift` and click |
| Clear the selection | "Clear selection", an empty place, or `Esc` |
| Focus on an item and open its connections | Double-click, or `Enter`. "Fold" takes them back |
| Move an item | Drag it. It stays where you put it, and its neighbours follow |
| Pin an item, so that "Arrange again" leaves it there | The pin in the inspector, or `X`. "Unpin" lets it go |
| Step through items | `N` and `P` |
| Turn around one item | The focus button in the inspector, or `C`. "Stop focusing" or `Esc` ends it |
| Show it to others | "Present": full screen, one item after another |
| Look around | Click in the small map. It shows the graph from above and where you stand |

The bar above holds search, kinds of items, kinds of connections, minimum similarity, the number of items (40 to 800), grouping, isolating and path. The 2D view has the same, and switching keeps the selection.

**Inspector.** One selected item shows its details, a preview if it is a file, and its connections with the sentence each came from. Two or more show a comparison: what all of them share, what each has alone.

![An item with its evidence](images/1.2/graph-selected.webp)

**Grouping** by topic or by project pulls each group to its own place and names it. Topic groups are found in the connections (Louvain method). Project groups are your folders.

![Groups](images/after/graph-clusters.webp)

**Path.** Choose two items. The shortest way over stored connections is shown, up to a few alternatives, and each step has its evidence. If there is none, it says so.

![A path](images/after/graph-path.webp)

**Isolate** hides everything that is not connected to the selection.

## How it works

| Part | File |
|---|---|
| Scene, camera, picking, labels | `frontend/src/graph/space.ts` |
| Finding places, in a separate thread | `frontend/src/graph/layout.worker.ts` |
| Data, groups, expanding, folding | `frontend/src/graph/model.ts` |
| 3D view and map, 2D view, view without WebGL | `View3D.tsx`, `View2D.tsx`, `Plain2D.tsx` |
| Paths, comparison, neighbourhoods | `backend/mindsearch/graph.py` |

Three.js is used directly, and `d3-force-3d` for the places. React Three Fiber was left out: the scene is a few large objects whose contents change, not many components.

- **Shapes.** Every kind has its own, so that colour is not needed to tell them apart: sheets for documents, the pictures themselves for images, a ball for a topic, and so on.
- **Few draw calls.** All items of a kind are one instanced mesh, and all pictures share one texture. 9 to 14 calls draw the whole scene.
- **Places** come from a simulation in three dimensions that stops when it has settled. Connected items pull, all others push. It runs in a worker, so the page stays responsive.
- **Nothing is drawn while nothing moves.** Measured: 0 pictures in 3 seconds.
- **Labels** are page text above the drawing. Those that would overlap are left out, the most connected win.
- **Sharpness** is lowered in steps if drawing is slow, before movement starts to stutter.
- **Loaded when needed.** The 3D code (641 KB, before compression) is its own file, not part of the start.
- **Cleaned up.** Leaving the page releases shapes, textures, listeners and the worker. A test opens and closes the graph and checks.

**Without WebGL**, or if the graphics card stops responding, a 2D drawing without WebGL takes over with a message. Selecting, moving, zooming, the inspector and the path finder work there too.

## Speed

Measured **without a graphics card**, all drawing done by 2 processor cores, at 1440 × 900 while the camera turned. This is the worst case.

| Items | Connections | Pictures a second | Script time each | Settled after |
|---|---|---|---|---|
| 143, the first view of the sample | 227 | 46 | 0.5 ms | |
| 400, made up for the test | 599 | 28 | 0.6 ms | 2.1 s |
| 800, made up for the test | 1,199 | 24 | 0.6 ms | 2.7 s |
| 1,500, made up for the test | 2,249 | 15 | 1.1 ms | 4.8 s |

Repeated runs differed by about a tenth. No computer with a graphics chip was available, so there is no figure for one. The time is spent almost entirely on filling pixels, which such a chip does, so it should be much faster. To measure yours: open the graph, press `F12`, Rendering, "Frame rendering stats", and turn it.

Server: graph 7 ms, path 3.5 ms, comparison 1.3 ms (medians, sample library).

## Limits

- Above about 400 items it is hard to read, whatever the speed. Filters and isolating help more than a higher number.
- Items cannot be moved with the keyboard.
- The arrangement is found anew each time the page opens.
