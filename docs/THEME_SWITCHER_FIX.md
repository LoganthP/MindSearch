# Theme Switcher Fix (System / Light / Dark)

## Root Causes

1. **Older installed build**: The screenshot shows the previous single-icon toggle button rather than an explicit three-state `System` / `Light` / `Dark` menu.
2. **Popup menu clipping at viewport bottom** ([ui.tsx](file:///c:/Users/logan/Downloads/Mindsearch/frontend/src/components/ui.tsx)): `Menu` always opened downward (`top: r.bottom + 6`). On compact/mobile viewports where `ThemeButton` sits inside the bottom `TabBar` sheet, the menu could render off-screen below the viewport.
3. **Explicit `colorScheme` sync** ([store.ts](file:///c:/Users/logan/Downloads/Mindsearch/frontend/src/lib/store.ts)): `applyTheme()` updated `dataset.theme` and dispatched `ms-theme`, but did not explicitly mirror `document.documentElement.style.colorScheme`.
4. **Unnecessary WebGL teardown on theme switch** ([MiniSky.tsx](file:///c:/Users/logan/Downloads/Mindsearch/frontend/src/graph/MiniSky.tsx)): Changing themes caused `MiniSky` to dispose and recreate its entire Three.js `Space` scene instead of recoloring in place, causing visual flicker and wasted GPU/CPU work.

## Changes

- **Three-state menu** ([Shell.tsx](file:///c:/Users/logan/Downloads/Mindsearch/frontend/src/components/Shell.tsx)): `ThemeButton` renders an accessible `Menu` with `menuitemradio` choices for `System`, `Light`, and `Dark`, active check state, and matching icons (`Monitor`, `Sun`, `Moon`).
- **Viewport-aware `Menu` positioning** ([ui.tsx](file:///c:/Users/logan/Downloads/Mindsearch/frontend/src/components/ui.tsx)): Flips upward (`bottom: innerHeight - r.top + 6`) when below-trigger space is under 180px and more room exists above, updating `transformOrigin` to match.
- **Persistent zero-flash startup** ([theme.js](file:///c:/Users/logan/Downloads/Mindsearch/frontend/public/theme.js), [app.py](file:///c:/Users/logan/Downloads/Mindsearch/backend/mindsearch/api/app.py), [store.ts](file:///c:/Users/logan/Downloads/Mindsearch/frontend/src/lib/store.ts), [App.tsx](file:///c:/Users/logan/Downloads/Mindsearch/frontend/src/App.tsx)):
  - Server injects `window.__msInitialTheme` from SQLite into `/theme.js` with `Cache-Control: no-store` so the first paint matches SQLite even if the loopback port changes.
  - `localStorage["ms-theme"]` stays synchronized as a fallback.
  - `applyTheme()` explicitly sets `document.documentElement.style.colorScheme` alongside `data-theme` and dispatches `ms-theme` for canvas/WebGL views.
  - `App.tsx` subscribes to `matchMedia("(prefers-color-scheme: dark)")` `change` events while `theme === "system"`.
- **Smooth in-place WebGL recoloring** ([MiniSky.tsx](file:///c:/Users/logan/Downloads/Mindsearch/frontend/src/graph/MiniSky.tsx)): Split scene creation from theme updates so switching themes calls `setColors()` and `recolor()` without destroying the renderer.
- **Queued settings writes** ([hooks.ts](file:///c:/Users/logan/Downloads/Mindsearch/frontend/src/lib/hooks.ts)): Rapid theme switches are serialized with optimistic updates and revision checks so stale responses cannot overwrite the latest selection.
- **Reduced motion** ([index.css](file:///c:/Users/logan/Downloads/Mindsearch/frontend/src/index.css)): Preserves `prefers-reduced-motion: reduce` and `[data-motion="reduced"]` overrides.

## Verification

- Automated Playwright E2E test (`frontend/e2e/theme.spec.ts`) exercises `System`, `Light`, `Dark`, OS `prefers-color-scheme` changes, persistence across reload, and computed `colorScheme` across all 13 routes:
  `/`, `/?q=solar`, `/ask`, `/visual`, `/explore`, `/graph`, `/constellation`, `/timeline`, `/library`, `/collections`, `/indexing`, `/activity`, `/settings/appearance`.
- See [REGRESSION_TEST_RESULTS.md](file:///c:/Users/logan/Downloads/Mindsearch/docs/REGRESSION_TEST_RESULTS.md) for final test execution output.
