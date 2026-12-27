import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { count } from "@/lib/format";
import { useSize, useThemeVersion } from "@/lib/hooks";
import { TYPES, type ViewHandle, type ViewProps } from "./meta";
import { palette } from "./View3D";
import { place, type Layout2D } from "./View2D";

/** The graph on a plain canvas, for computers and browsers without WebGL.
 *  Same items, same selection, same inspector; only the drawing is simpler. */
export default function Plain2D({ model, look, layout, onPick, onOpen, ref }: ViewProps & { layout: Layout2D; ref: Ref<ViewHandle> }) {
  const [box, { width, height }] = useSize<HTMLDivElement>();
  const canvas = useRef<HTMLCanvasElement>(null);
  const theme = useThemeVersion();
  const { g, version, fresh } = model;
  const [cam, setCam] = useState({ x: 0, y: 0, k: 1 });
  const [hover, setHover] = useState<string | null>(null);
  const [placed, bump] = useState(0);
  const [, bumpDraw] = useState(0);
  const fit = (ids?: string[]) => {
    const p = (ids ?? g.nodes()).filter((n) => g.hasNode(n)).map((n) => g.getNodeAttributes(n));
    if (!p.length || !width) return;
    const x0 = Math.min(...p.map((a) => a.x)), x1 = Math.max(...p.map((a) => a.x)), y0 = Math.min(...p.map((a) => a.y)), y1 = Math.max(...p.map((a) => a.y));
    setCam({ x: (x0 + x1) / 2, y: (y0 + y1) / 2, k: Math.min(ids?.length === 1 ? 5 : 40, (width - 90) / Math.max(x1 - x0, 12), (height - 90) / Math.max(y1 - y0, 12)) });
  };
  const key = `${layout}${look.group}`, was = useRef("");
  useEffect(() => {
    if (!g.order) return;
    const done = g.getAttribute("placed" as never);
    if (fresh || !done || was.current !== key) Object.entries(place(g, layout, !!done && was.current === key && fresh < g.order * 0.4, look.group === "projects" ? "project" : "community")).forEach(([n, p]) => g.mergeNodeAttributes(n, p));
    g.setAttribute("placed" as never, true as never);
    was.current = key; bump((v) => v + 1);
  }, [version, key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { fit(); }, [placed, width > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  const at = (n: string) => { const a = g.getNodeAttributes(n); return [width / 2 + (a.x - cam.x) * cam.k, height / 2 - (a.y - cam.y) * cam.k] as const; };
  const rad = (n: string) => Math.max(3, g.getNodeAttribute(n, "size") * Math.min(1.4, 0.6 + cam.k * 0.12));
  useEffect(() => {
    const c = canvas.current;
    if (!c || !width) return;
    const dpr = Math.min(devicePixelRatio || 1, 2), x = c.getContext("2d")!, col = palette();
    c.width = width * dpr; c.height = height * dpr; x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, width, height);
    const from = hover ? [hover] : look.selected.map(String), near = new Set(from.flatMap((n) => (g.hasNode(n) ? [n, ...g.neighbors(n)] : [])));
    const lit = (n: string) => (hover ? near.has(n) : look.trail ? look.trail.nodes.has(Number(n)) : near.size ? near.has(n) : true);
    g.forEachEdge((e, a, s, t) => {
      if (look.noEdges.includes(a.kind) || look.hidden.includes(g.getNodeAttribute(s, "kind")) || look.hidden.includes(g.getNodeAttribute(t, "kind"))) return;
      const on = hover ? s === hover || t === hover : look.trail ? look.trail.ties.has(Number(e)) : from.includes(s) || from.includes(t);
      if (!on && near.size && look.only) return;
      const [ax, ay] = at(s), [bx, by] = at(t);
      x.strokeStyle = on ? col["--cyan"] : col["--line-strong"]; x.globalAlpha = on ? 1 : near.size || look.trail ? 0.25 : 0.7; x.lineWidth = on ? 2 : 1;
      x.beginPath(); x.moveTo(ax, ay); x.lineTo(bx, by); x.stroke();
    });
    const names: [string, number, number, boolean][] = [];
    g.forEachNode((n, a) => {
      if (look.hidden.includes(a.kind) || (!lit(n) && look.only && (near.size || look.trail))) return;
      const [px, py] = at(n), r = rad(n), on = look.selected.includes(Number(n)) || n === hover;
      x.globalAlpha = lit(n) ? 1 : 0.22; x.fillStyle = a.category && a.kind === "document" ? col[`--c-${a.category}`] : col[TYPES[a.kind]?.color] ?? col["--ink-3"];
      x.beginPath(); x.arc(px, py, on ? r * 1.3 : r, 0, 7); x.fill();
      if (on) { x.strokeStyle = col["--ink"]; x.lineWidth = 2; x.stroke(); }
      if (lit(n) && (on || r > 6.5 || near.size || look.trail)) names.push([a.label, px + r + 5, py + 4, on]);
    });
    x.globalAlpha = 1; x.font = "500 12px 'Schibsted Grotesk Variable', sans-serif";
    const taken: number[][] = [];
    names.sort((a, b) => Number(b[3]) - Number(a[3])).forEach(([t, px, py]) => { const s = t.length > 30 ? `${t.slice(0, 29)}…` : t, w = x.measureText(s).width; if (taken.some((b) => px < b[2] && px + w > b[0] && py - 11 < b[3] && py + 3 > b[1])) return; taken.push([px, py - 11, px + w, py + 3]); x.lineWidth = 3; x.strokeStyle = col["--bg"]; x.strokeText(s, px, py); x.fillStyle = col["--ink"]; x.fillText(s, px, py); });
  }); // redrawn whenever anything it shows changes

  const under = (e: { clientX: number; clientY: number }) => { const r = canvas.current!.getBoundingClientRect(); let best: string | null = null, d = 1e9; g.forEachNode((n, a) => { if (look.hidden.includes(a.kind)) return; const [px, py] = at(n), k = Math.hypot(px - (e.clientX - r.left), py - (e.clientY - r.top)); if (k < Math.max(9, rad(n) + 4) && k < d) { d = k; best = n; } }); return best as string | null; };
  const drag = useRef<{ x: number; y: number; n: string | null; moved: boolean } | null>(null);
  const zoom = (by: number) => setCam((c) => ({ ...c, k: Math.max(0.3, Math.min(60, c.k * by)) }));
  useImperativeHandle(ref, () => ({ zoomIn: () => zoom(1.35), zoomOut: () => zoom(1 / 1.35), fit: () => fit(), reset: () => fit(), goTo: (ids) => fit(ids.length === 1 ? [String(ids[0]), ...(g.hasNode(String(ids[0])) ? g.neighbors(String(ids[0])) : [])] : ids.map(String)), unfocus: () => {}, focus: (id) => fit([String(id), ...(g.hasNode(String(id)) ? g.neighbors(String(id)) : [])]), rearrange: () => { Object.entries(place(g, layout, false)).forEach(([n, p]) => g.mergeNodeAttributes(n, p)); bump((v) => v + 1); } }));
  void theme;
  return (
    <div ref={box} data-testid="graph-plain" role="application" aria-label={`Graph with ${count(g.order, "item")} and ${count(g.size, "connection")}, drawn without WebGL`} className="absolute inset-0" style={{ background: "var(--space)" }}>
      <canvas ref={canvas} className="h-full w-full touch-none" style={{ cursor: hover ? "pointer" : "grab" }}
        onWheel={(e) => zoom(Math.exp(-e.deltaY * 0.0014))} onDoubleClick={(e) => { const n = under(e); if (n) onOpen(Number(n)); }}
        onPointerDown={(e) => { drag.current = { x: e.clientX, y: e.clientY, n: under(e), moved: false }; e.currentTarget.setPointerCapture(e.pointerId); }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) { const n = under(e); if (n !== hover) setHover(n); return; }
          const dx = e.clientX - d.x, dy = e.clientY - d.y;
          if (!(e.buttons & 1)) { drag.current = null; return; }
          if (!d.moved && Math.hypot(dx, dy) < 8) return;
          d.moved = true; d.x = e.clientX; d.y = e.clientY;
          if (d.n) { const a = g.getNodeAttributes(d.n); g.mergeNodeAttributes(d.n, { x: a.x + dx / cam.k, y: a.y - dy / cam.k }); bumpDraw((v) => v + 1); } else setCam((c) => ({ ...c, x: c.x - dx / c.k, y: c.y + dy / c.k }));
        }}
        onPointerUp={(e) => { const d = drag.current; drag.current = null; if (d && !d.moved) onPick(d.n ? Number(d.n) : null, e.shiftKey || e.ctrlKey || e.metaKey); }} onPointerCancel={() => { drag.current = null; }} />
    </div>
  );
}
