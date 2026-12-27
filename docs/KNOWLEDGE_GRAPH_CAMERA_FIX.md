# Knowledge Graph Camera Focus & Restoration Fix

## Overview & Root Causes

Earlier versions suffered from four interacting faults (detailed in [GRAPH_CAMERA_BUG_FIX.md](file:///c:/Users/logan/Downloads/Mindsearch/docs/GRAPH_CAMERA_BUG_FIX.md)): small mouse jitter turning clicks into drags, missed pointer releases outside the canvas, persistent orbit targeting on selected nodes, and canvas resizing when opening the inspector.

In addition, this audit identified one subtle restoration edge case in [space.ts](file:///c:/Users/logan/Downloads/Mindsearch/frontend/src/graph/space.ts):
- When a camera restoration flight completed (`t >= 1`, or immediately when reduced motion / `still === true`), `draw()` cleared `this.flight` without explicitly snapping `this.camera.position`, `this.controls.target`, and `this.camera.quaternion` to their exact saved target values. Under reduced motion or near-polar camera orientations, the final pose could drift slightly from the pre-selection view.

## Behavior Implemented

- **Selection & neighborhood framing** ([space.ts](file:///c:/Users/logan/Downloads/Mindsearch/frontend/src/graph/space.ts), [View3D.tsx](file:///c:/Users/logan/Downloads/Mindsearch/frontend/src/graph/View3D.tsx), [GraphPage.tsx](file:///c:/Users/logan/Downloads/Mindsearch/frontend/src/pages/GraphPage.tsx)):
  - Selecting a node highlights it, highlights directly connected nodes and connecting edges, dims unrelated nodes and edges, opens the overlay inspector (without resizing the canvas), and runs a one-time camera transition framing the selected node together with its connected neighborhood (accounting for the inspector width).
- **Temporary camera focus & deterministic restoration**:
  - Before the first selection transition, `this.saved` captures `camera.position`, `camera.quaternion`, and `controls.target`.
  - Selecting another node keeps `this.saved` at the original pre-selection pose and cleanly cancels any prior transition (`this.halt()`).
  - User orbit, pan, and zoom cancel the animation immediately and remain fully unlocked; node world coordinates are never overwritten and nodes are never parented to the camera.
  - Deselecting (clicking the selected node again, clicking empty space, pressing `Escape`, or clicking **Clear selection**) clears highlights, closes the inspector, cancels explicit focus/flight, and smoothly restores the saved `position`, `target`, and `quaternion` (now explicitly snapped on completion at `t >= 1`).
- **Additional interactions preserved**: Multi-selection (`Shift`-click), **Select neighbours**, path discovery (`Path`), node/edge type filters, search-driven focus (`Finder`), focus cancellation (**Stop focusing**), reset view, fit-to-graph, overview minimap (`Map3D`), presentation mode, and 2D mode (`View2D` / `Plain2D`).
- **Clean mode switching**: Switching 3D → 2D → 3D calls `clear()`, ends any active focus/flight, disposes listeners/workers, and leaves no stale camera lock.

## Verification

- Automated Playwright suite: `frontend/e2e/graph.spec.ts` (covers selection, neighborhood highlighting, free orbit/pan/zoom, click-with-jitter, pointer release outside canvas, drag-without-pin, explicit pin/unpin, explicit focus/stop/mid-flight cancel, empty-space deselect restoration, `Escape` restoration, switching nodes, 3D↔2D transitions, route changes, touch, constellation, and presentation).
- See [REGRESSION_TEST_RESULTS.md](file:///c:/Users/logan/Downloads/Mindsearch/docs/REGRESSION_TEST_RESULTS.md) for final test execution output.
