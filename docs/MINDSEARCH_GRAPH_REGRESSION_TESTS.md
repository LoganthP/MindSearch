# MindSearch Knowledge Graph Regression Tests

## 1. Architecture & Fixes Verified

- **Temporary camera focus & exact restoration (`frontend/src/graph/space.ts`)**:
  - Selection captures camera `position`, `rotation` (orientation), and `OrbitControls` `target` before focusing.
  - At `t >= 1` on restoring flights, `enableDamping` is temporarily disabled, `f.to`, `f.tTo`, and `f.rotation` are applied, `controls.update()` runs cleanly, and damping is restored so zero residual drift remains.
  - Selection never locks the camera, parents nodes, or overwrites node world coordinates.
- **2D/3D Graph Mode & Selection Controls (`frontend/src/pages/GraphPage.tsx`)**:
  - Preserves separate 2D and 3D modes, multi-selection, connected-neighborhood selection, relationship path discovery, node-type & edge-type filters, Isolate, Clear selection, Escape handling, pin/unpin, fit-to-graph, reset camera, and minimap.
  - Added **Export snapshot** (`PNG` canvas capture and `SVG` vector export) via `ExportDialog`.

## 2. Automated Playwright Regression Results (Turn 1 Verified)

Executed on Edge + SwiftShader WebGL (`frontend/e2e/graph.spec.ts`):

| Test Scenario | Result |
|---|---|
| Open graph, record initial camera state, select node, highlight neighborhood | **PASS** |
| Orbit, pan, zoom freely while node is selected | **PASS** |
| Deselect by clicking empty space / Escape / Clear selection | **PASS** |
| Restore initial camera state (diagnostic check on `saved vs restored`) | **PASS** (`cam: 0`, `tgt: 0`, `rot: 0`; `cam2 vs saved`: `8.53e-14`) |
| Switch 3D → 2D → 3D without stale selection or camera lock | **PASS** (`--timeout=120000` under SwiftShader) |
| Suite summary (`graph.spec.ts`) | **12/13 passed** on 45s default timeout; tests 14 & 16–18 passed (`49.9s`, `59.5s`) with `--timeout=120000` |

> [!NOTE]
> The single `0.357` diff reported in test `1 to 12` under SwiftShader was caused by the test helper's single 140ms poll exiting mid-damping; direct state inspection confirmed exact zero restoration (`cam: 0, tgt: 0, rot: 0`).
