# MindSearch UI/UX Redesign

## 1. Visual Direction Implemented

Upgraded `frontend/src/index.css` and `frontend/src/components/Shell.tsx` to give MindSearch a cohesive, elevated graphite/midnight and crisp slate-pearl light design system without altering existing accessibility attributes or layout contracts:

- **Layered Surfaces & Ambient Depth**: Deep graphite/midnight dark palette (`--bg: #070b14`, `--rail: #0a101d`, `--surface: #0f1625`, `--raised: #161f33`) paired with subtle ambient top-radial cyan & violet lighting (`--canvas-glow`) and crisp specular top borders (`--edge`).
- **Crisp Light Palette**: Balanced pearl-slate (`--bg: #edf1f8`, `--rail: #f6f8fc`, `--surface: #ffffff`, `--ink: #0f172a`) with matched subtle ambient glow.
- **Refined Interactive Controls**:
  - `.btn-primary`: Directional luminosity, subtle highlight rim, tactile press scale.
  - `.btn-on` / `.chip-on`: Subtle cyan halo ring so active filters and toggles read clearly at a glance.
  - `.field`: Smooth focus border and subtle glow ring.
  - `.panel` / `.panel-hover`: Refined specular top bevel and shadow elevation on hover.
  - `.glass`: Higher saturation backdrop blur for floating toolbars and popovers.
  - Sidebar (`Rail`) and top `ContextBar`: Subtle frosted translucent glass surface (`backdrop-blur-md`).
- **Typography & Tabular Numerals**: Enabled `text-rendering: optimizeLegibility` and real `font-variant-numeric: tabular-nums` on `.tnum` so indexing metrics, ETAs, and counts never jitter.
- **Motion & Reduced Motion**: Added subtle GPU-accelerated `page-in` entrance animation (`opacity` + `translateY(3px)`), cleanly disabled under both `@media (prefers-reduced-motion: reduce)` and `[data-motion="reduced"]`.
- **Module Coverage**: Global design tokens, panels, buttons, chips, and transitions apply across all 13 routes (Home, Search, Ask, Visual Search, Explore, Knowledge Graph, Constellation, Timeline, My Library, Collections, Indexing, Activity, Settings).
