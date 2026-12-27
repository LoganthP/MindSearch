import { Compass, Hand, Move3d } from "lucide-react";
import { useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from "react";
import { IconButton } from "@/components/ui";
import { thumb } from "@/lib/api";
import { count } from "@/lib/format";
import { cssVar, useThemeVersion } from "@/lib/hooks";
import { isStill } from "@/lib/store";
import { CLUSTER, COLOR_VARS, size3d, TYPES, type ViewHandle, type ViewProps } from "./meta";
import { Space, type Item, type Tie, type Tool } from "./space";

export function palette() { const c: Record<string, string> = {}; for (const t of Object.values(TYPES)) c[t.color] = cssVar(t.color); COLOR_VARS.forEach((k) => { c[k] = cssVar(k); }); ["document", "presentation", "spreadsheet", "image", "web", "data", "code", "archive"].forEach((k) => { c[`--c-${k}`] = cssVar(`--c-${k}`); }); return c; }
const isDark = () => document.documentElement.dataset.theme === "dark";

export default function View3D({ model, look, onPick, onOpen, onLost, onFocus, onPin, spots, ref }: ViewProps & { onLost: () => void; spots: React.RefObject<Map<number, [number, number, number]>>; ref: Ref<ViewHandle> }) {
  const box = useRef<HTMLDivElement>(null);
  const space = useRef<Space | null>(null);
  const theme = useThemeVersion();
  const [tool, setTool] = useState<Tool>("rotate");
  const [hover, setHover] = useState<number | null>(null);
  const cb = useRef({ onPick, onOpen, onLost, onFocus });
  cb.current = { onPick, onOpen, onLost, onFocus };
  const map = useRef<() => void>(() => {});
  const { g, version, fresh } = model;

  useEffect(() => {
    const s = new Space(box.current!, { pick: (id, more) => cb.current.onPick(id, more), open: (id) => cb.current.onOpen(id), hover: setHover, cloud: (c) => s.goTo(c.ids), lost: () => cb.current.onLost(), drawn: () => map.current(), focused: (id) => cb.current.onFocus?.(id) });
    s.still = isStill();
    space.current = s;
    (window as any).__space = s; // read by the browser tests
    return () => { s.dispose(); cb.current.onFocus?.(null); space.current = null; delete (window as any).__space; };
  }, []);

  const colors = useMemo(palette, [theme]);
  const groups = useMemo(() => model.groups(look.group), [model, look.group]);
  useEffect(() => { space.current?.setColors(colors, isDark()); }, [colors]);

  // Items and ties, again whenever the graph, the grouping or the theme changes.
  const last = useRef({ group: look.group, version: -1 });
  useEffect(() => {
    const nth = new Map(groups.map((c, i) => [c.id, i]));
    const items: Item[] = g.mapNodes((n, a) => {
      const k = look.group === "projects" ? a.project : a.community, c = look.group === "none" ? undefined : nth.get(k ?? -1);
      const color = look.group !== "none" ? colors[c === undefined ? "--ink-3" : CLUSTER[c % CLUSTER.length]] : a.fileId !== null && a.kind === "document" ? colors[`--c-${a.category}`] || colors["--c-document"] : colors[TYPES[a.kind]?.color ?? "--ink-3"];
      return { id: Number(n), kind: a.kind, label: a.label, r: size3d(a.kind, g.degree(n)), color, weight: g.degree(n) + (a.kind === "project" ? 12 : a.kind === "topic" ? 6 : 0), group: c ?? -1, thumb: a.kind === "image" && a.fileId ? thumb(a.fileId) : undefined };
    });
    if (last.current.version===version && last.current.group===look.group && space.current?.state().nodes) {
      space.current.recolor(items);
      return;
    }
    const ties: Tie[] = g.mapEdges((e, a, x, y) => ({ id: Number(e), a: Number(x), b: Number(y), kind: a.kind, strong: a.kind === "SIMILAR_TO" || a.kind === "LOOKS_LIKE" || a.kind === "REFERENCES" }));
    const regrouped = last.current.group !== look.group;
    space.current?.setData(items, ties, { clusters: look.group !== "none", again: regrouped || (last.current.version !== version && fresh > g.order * 0.6) });
    if (!look.selected.length && last.current.version >= 0 && (regrouped || fresh > g.order * 0.6)) setTimeout(() => { if (!space.current?.state().selected.length) space.current?.frame(isStill() ? 0 : 600); }, 700);
    last.current = { group: look.group, version };
  }, [version, look.group, colors]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const near = new Set<number>();
    const from = look.selected.length ? look.selected : hover !== null ? [hover] : [];
    for (const id of from) {
      if (!g.hasNode(String(id))) continue;
      g.forEachEdge(String(id), (_,edge,a,b)=>{
        const other = a===String(id) ? b : a;
        if (!look.noEdges.includes(edge.kind) && !look.hidden.includes(g.getNodeAttribute(other,"kind"))) near.add(Number(other));
      });
    }
    const hidden = new Set<number>(), ties = new Set<number>();
    g.forEachNode((n, a) => { if (look.hidden.includes(a.kind)) hidden.add(Number(n)); });
    g.forEachEdge((e, a) => { if (look.noEdges.includes(a.kind)) ties.add(Number(e)); });
    space.current?.setLook({ selected: new Set(look.selected), near, hover, hidden, hiddenTies: ties, pinned: new Set(look.pinned), trail: look.trail, only: look.only && (look.selected.length > 0 || !!look.trail), clouds: groups.length ? groups.map((c) => ({ id: c.id, name: c.name, ids: c.ids })) : null });
  }, [look, hover, version, groups, g]);

  // Pins are kept by the page, so they outlive a switch to 2D and back.
  const held = useRef(new Set<number>());
  useEffect(() => {
    const s = space.current, want = new Set(look.pinned);
    if (!s) return;
    for (const id of want) if (!held.current.has(id) || !s.state().pinned.includes(id)) { s.pin(id, true, spots.current.get(id)); const p = s.position(id); if (p) spots.current.set(id, p as [number, number, number]); }
    for (const id of held.current) if (!want.has(id)) { s.pin(id, false); spots.current.delete(id); }
    held.current = want;
  }, [look.pinned, version, spots]);
  useEffect(() => { space.current?.setTool(tool); }, [tool]);
  useImperativeHandle(ref, () => ({
    zoomIn: () => space.current?.zoom(1.45), zoomOut: () => space.current?.zoom(1 / 1.45), fit: () => space.current?.fit(), reset: () => space.current?.frame(), goTo: (ids) => { space.current?.goTo(ids); }, rearrange: () => { space.current?.arrange(look.group !== "none", 1); }, focus: (id) => { space.current?.focusOn(id); }, unfocus: () => space.current?.unfocus(), orbit: (x, y) => space.current?.orbit(x, y),
  }), [look.group]);

  // The keyboard can do everything the mouse can, except placing items by hand.
  const key = (e: React.KeyboardEvent) => {
    const s = space.current;
    if (!s || e.ctrlKey || e.metaKey || e.altKey) return;
    const pan = e.shiftKey || tool === "move", k = e.key;
    const move: Record<string, () => void> = {
      ArrowLeft: () => (pan ? s.pan(-40, 0) : s.orbit(-0.12, 0)), ArrowRight: () => (pan ? s.pan(40, 0) : s.orbit(0.12, 0)), ArrowUp: () => (pan ? s.pan(0, 40) : s.orbit(0, -0.1)), ArrowDown: () => (pan ? s.pan(0, -40) : s.orbit(0, 0.1)),
      "+": () => s.zoom(1.3), "=": () => s.zoom(1.3), "-": () => s.zoom(1 / 1.3), "0": () => s.frame(), f: () => s.fit(), m: () => setTool(tool === "move" ? "rotate" : "move"),
      Enter: () => look.selected[0] && onOpen(look.selected[0]), c: () => { if (look.selected.length === 1) s.focusOn(look.selected[0]); else if (look.selected.length) s.goTo(look.selected); }, Escape: () => { onPick(null, false); },
      x: () => look.selected.forEach((id) => onPin?.(id, !look.pinned.includes(id))),
    };
    const step = (d: number) => { const all = g.nodes().filter((n) => !look.hidden.includes(g.getNodeAttribute(n, "kind"))).sort((a, b) => g.degree(b) - g.degree(a)); if (!all.length) return; const i = look.selected.length ? all.indexOf(String(look.selected[0])) : d > 0 ? -1 : 0; const id = Number(all[(i + d + all.length) % all.length]); onPick(id, false); s.goTo([id]); };
    if (k === "n" || k === "p") { step(k === "n" ? 1 : -1); e.preventDefault(); e.stopPropagation(); }
    else if (move[k] && !(k === "Escape" && !look.selected.length)) { move[k](); e.preventDefault(); e.stopPropagation(); }
  };
  return (
    <>
      <div ref={box} data-testid="graph-3d" role="application" tabIndex={0} onKeyDown={key} style={{ background: "var(--space)" }} className="absolute inset-0 outline-offset-[-2px]"
        aria-label={`3D graph with ${count(g.order, "item")} and ${count(g.size, "connection")}. Arrow keys turn it, plus and minus zoom, N and P step through items, Enter opens the selected one, C focuses on it and X pins it.`} />
      <div className="glass absolute bottom-3 left-[210px] flex rounded-lg border border-line p-0.5 max-sm:left-auto max-sm:right-3" role="group" aria-label="Dragging">
        <IconButton label="Drag to rotate" aria-pressed={tool === "rotate"} className="!h-7 !w-7" onClick={() => setTool("rotate")}><Move3d size={15} /></IconButton>
        <IconButton label="Drag to move" aria-pressed={tool === "move"} className="!h-7 !w-7" onClick={() => setTool("move")}><Hand size={15} /></IconButton>
      </div>
      <Map3D space={space} draw={map} colors={colors} />
    </>
  );
}

/** The graph from above, with where you stand and what you look at. */
export function Map3D({ space, draw, colors }: { space: React.RefObject<Space | null>; draw: React.RefObject<() => void>; colors: Record<string, string> }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const W = 148, H = 104;
  const at = useRef({ k: 1, x: 0, z: 0 });
  useEffect(() => {
    const c = ref.current!, dpr = Math.min(devicePixelRatio || 1, 2);
    c.width = W * dpr; c.height = H * dpr;
    const x = c.getContext("2d")!;
    draw.current = () => {
      const o = space.current?.overview();
      if (!o) return;
      const k = (H * 0.42) / o.radius, px = (v: number) => W / 2 + (v - o.middle.x) * k, py = (v: number) => H / 2 + (v - o.middle.z) * k;
      at.current = { k, x: o.middle.x, z: o.middle.z };
      x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, W, H);
      const cx = Math.max(5, Math.min(W - 5, px(o.camera.x))), cy = Math.max(5, Math.min(H - 5, py(o.camera.z))), a = Math.atan2(o.dir.z, o.dir.x);
      x.fillStyle = colors["--cyan"]; x.globalAlpha = 0.13; x.beginPath(); x.moveTo(cx, cy); x.arc(cx, cy, 90, a - 0.42, a + 0.42); x.closePath(); x.fill();
      x.globalAlpha = 0.9;
      o.items.forEach((n, i) => { if (o.hidden.has(n.id)) return; const on = o.selected.has(n.id); x.fillStyle = on ? colors["--cyan"] : n.color; const s = on ? 4.5 : Math.min(3.4, 1 + n.r * 0.4); x.fillRect(px(o.pos[i * 3]) - s / 2, py(o.pos[i * 3 + 2]) - s / 2, s, s); });
      x.globalAlpha = 1; x.fillStyle = colors["--cyan"]; x.beginPath(); x.arc(cx, cy, 3, 0, 7); x.fill();
    };
    draw.current();
    return () => { draw.current = () => {}; };
  }, [colors, draw, space]);
  const jump = (e: React.PointerEvent) => { if (e.type === "pointermove" && !e.buttons) return; const r = ref.current!.getBoundingClientRect(), m = at.current; space.current?.lookAt(m.x + (e.clientX - r.left - W / 2) / m.k, m.z + (e.clientY - r.top - H / 2) / m.k); };
  return <div className="glass absolute bottom-3 left-3 overflow-hidden rounded-xl border border-line max-sm:hidden"><canvas ref={ref} aria-label="Overview map from above" className="block cursor-crosshair" style={{ width: W, height: H }} onPointerDown={jump} onPointerMove={jump} /><Compass size={11} className="absolute top-1.5 right-1.5 text-ink-3" /></div>;
}
