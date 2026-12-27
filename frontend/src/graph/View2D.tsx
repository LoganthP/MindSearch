import circlepack from "graphology-layout/circlepack";
import circular from "graphology-layout/circular";
import forceAtlas2 from "graphology-layout-forceatlas2";
import noverlap from "graphology-layout-noverlap";
import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import Sigma from "sigma";
import type { EdgeDisplayData, NodeDisplayData } from "sigma/types";
import { animateNodes } from "sigma/utils";
import { cssVar, useThemeVersion } from "@/lib/hooks";
import { count } from "@/lib/format";
import { isStill } from "@/lib/store";
import { CLUSTER, TYPES, type GraphLook, type ViewHandle, type ViewProps } from "./meta";
import type { G } from "./model";
import { palette } from "./View3D";

export type Layout2D = "force" | "clusters" | "circle";

export function place(g: G, kind: Layout2D, keep: boolean, by: "community" | "project" = "community"): Record<string, { x: number; y: number }> {
  const copy = g.copy() as G;
  if (!keep) circular.assign(copy, { scale: 100 });
  if (kind === "circle") {
    const l = [...copy.nodes()].sort((a, b) => copy.getNodeAttribute(a, "kind").localeCompare(copy.getNodeAttribute(b, "kind")) || copy.degree(b) - copy.degree(a));
    l.forEach((n, i) => { const a = (i / l.length) * Math.PI * 2; copy.mergeNodeAttributes(n, { x: Math.cos(a) * 100, y: Math.sin(a) * 100 }); });
  } else {
    if (kind === "clusters") circlepack.assign(copy, { hierarchyAttributes: [by], scale: 1.4 });
    else if (copy.size) forceAtlas2.assign(copy, { iterations: copy.order > 600 ? 120 : 320, settings: { ...forceAtlas2.inferSettings(copy), gravity: 0.7, scalingRatio: 14, linLogMode: false, outboundAttractionDistribution: true, adjustSizes: false, barnesHutOptimize: copy.order > 400, slowDown: 3 } });
    noverlap.assign(copy, { maxIterations: 90, settings: { margin: 3, ratio: 1.15 } });
  }
  const goal: Record<string, { x: number; y: number }> = {};
  copy.forEachNode((n, a) => { goal[n] = { x: a.x, y: a.y }; });
  return goal;
}

export default function View2D({ model, look, layout, onPick, onOpen, ref }: ViewProps & { layout: Layout2D; ref: Ref<ViewHandle> }) {
  const box = useRef<HTMLDivElement>(null);
  const sigma = useRef<Sigma | null>(null);
  const theme = useThemeVersion();
  const [ready, setReady] = useState(false); // the overview needs the finished view
  const { g, version, fresh } = model;
  const live = useRef({ hover: null as string | null, near: new Set<string>(), selected: new Set<string>(), hidden: new Set<string>(), noEdges: new Set<string>(), look, colors: {} as Record<string, string> }).current;
  live.selected = new Set(look.selected.map(String)); live.hidden = new Set(look.hidden); live.noEdges = new Set(look.noEdges); live.look = look;
  const cb = useRef({ onPick, onOpen });
  cb.current = { onPick, onOpen };

  const arrange = useCallback((kind: Layout2D, keep: boolean) => {
    if (!g.order) return;
    const goal = place(g, kind, keep, live.look.group === "projects" ? "project" : "community");
    if (isStill() || !sigma.current) Object.entries(goal).forEach(([n, p]) => g.mergeNodeAttributes(n, p));
    else animateNodes(g, goal, { duration: 480, easing: "cubicOut" });
  }, [g, live]);
  // Positions kept from an earlier visit are reused; only new items are placed.
  useEffect(() => {
    const placed = g.order > 2 && g.getAttribute("placed" as never);
    if (fresh || !placed) arrange(layout, !!placed && g.order - fresh > g.order * 0.6);
    g.setAttribute("placed" as never, true as never);
    if (fresh > g.order * 0.6) sigma.current?.getCamera().animatedReset({ duration: isStill() ? 0 : 400 });
  }, [version]); // eslint-disable-line react-hooks/exhaustive-deps
  const before = useRef(layout + look.group);
  useEffect(() => { if (before.current !== layout + look.group) { before.current = layout + look.group; arrange(layout, false); } }, [layout, look.group, arrange]);

  useEffect(() => {
    live.colors = palette();
    sigma.current?.setSetting("labelColor", { color: live.colors["--ink"] });
    sigma.current?.setSetting("edgeLabelColor", { color: live.colors["--ink-2"] });
    sigma.current?.refresh();
  }, [theme, live]);

  useEffect(() => {
    const c = () => live.colors;
    const s = new Sigma(g as never, box.current!, {
      allowInvalidContainer: true, renderEdgeLabels: true, labelFont: "Schibsted Grotesk Variable, sans-serif", labelSize: 12, labelWeight: "500", labelDensity: 0.5, labelGridCellSize: 120, labelRenderedSizeThreshold: 6.4, edgeLabelSize: 11, zIndex: true,
      minCameraRatio: 0.05, maxCameraRatio: 4, stagePadding: 40, hideEdgesOnMove: g.size > 4000, labelColor: { color: c()["--ink"] ?? "#888" }, edgeLabelColor: { color: c()["--ink-2"] ?? "#888" }, defaultEdgeType: "line",
      defaultDrawNodeHover: (ctx, d, set) => {
        const label = d.label ?? "";
        ctx.font = `600 ${set.labelSize}px ${set.labelFont}`;
        const w = ctx.measureText(label).width + 16;
        ctx.fillStyle = c()["--ink"];
        ctx.beginPath(); ctx.roundRect(d.x + d.size + 4, d.y - 11, w, 22, 6); ctx.fill();
        ctx.fillStyle = c()["--bg"];
        ctx.fillText(label, d.x + d.size + 12, d.y + 4);
      },
      nodeReducer: (n, a) => {
        const l = live.look, group = l.group === "projects" ? a.project : a.community;
        const own = a.kind === "document" && a.category ? c()[`--c-${a.category}`] : c()[TYPES[a.kind]?.color];
        const r: Partial<NodeDisplayData> = { ...a, color: l.group === "none" ? own : c()[(group ?? -1) < 0 ? "--ink-3" : CLUSTER[order(g, l).get(group) ?? 0]] };
        if (live.hidden.has(a.kind)) { r.hidden = true; return r; }
        const sel = live.selected.has(n), trail = l.trail?.nodes.has(Number(n));
        const centre = live.hover ? live.near.has(n) || n === live.hover : l.trail ? trail : live.selected.size ? sel || live.near.has(n) : true;
        if (sel) { r.highlighted = true; r.zIndex = 3; r.size = (a.size ?? 4) * 1.25; }
        if (!centre) { if (l.only && !live.hover) r.hidden = true; else { r.color = c()["--line-strong"]; r.label = null; r.zIndex = 0; } }
        else if (live.hover || live.selected.size || l.trail) { r.forceLabel = l.trail ? true : live.near.size < 40; r.zIndex = 2; }
        return r;
      },
      edgeReducer: (e, a) => {
        const l = live.look;
        const r: Partial<EdgeDisplayData> = { ...a, color: c()["--line-strong"], label: null };
        if (live.noEdges.has(a.kind)) { r.hidden = true; return r; }
        const [x, y] = g.extremities(e);
        const on = live.hover ? x === live.hover || y === live.hover : l.trail ? l.trail.ties.has(Number(e)) : live.selected.has(x) || live.selected.has(y);
        if (on) { r.color = c()["--cyan"]; r.size = (a.size ?? 1) + (l.trail ? 2 : 0.8); const few = l.trail ? true : live.near.size < 14; r.label = few ? a.label : null; r.forceLabel = l.trail ? true : live.near.size < 8; r.zIndex = 2; }
        else if (live.hover || live.selected.size || l.trail) { r.color = c()["--line"]; if (l.only) r.hidden = true; }
        return r;
      },
    });
    sigma.current = s;
    setReady(true);
    const mine = () => new Set([...live.selected].flatMap((n) => (g.hasNode(n) ? g.neighbors(n) : [])));
    s.on("enterNode", ({ node }) => { live.hover = node; live.near = new Set(g.neighbors(node)); box.current!.style.cursor = "pointer"; s.refresh({ skipIndexation: true }); });
    s.on("leaveNode", () => { live.hover = null; live.near = mine(); box.current!.style.cursor = ""; s.refresh({ skipIndexation: true }); });
    let dragged: string | null = null, moved = false, from = { x: 0, y: 0 };
    s.on("downNode", (e) => { dragged = e.node; moved = false; from = { x: e.event.x, y: e.event.y }; if (!s.getCustomBBox()) s.setCustomBBox(s.getBBox()); });
    s.on("moveBody", ({ event }) => {
      if (!dragged) return;
      const o = event.original as MouseEvent;
      if (o.buttons !== undefined && !(o.buttons & 1) && !("touches" in o)) { dragged = null; return; } // let go somewhere else
      if (!moved && Math.hypot(event.x - from.x, event.y - from.y) < 8) { event.preventSigmaDefault(); return; }
      moved = true; const p = s.viewportToGraph(event); g.mergeNodeAttributes(dragged, p); event.preventSigmaDefault(); event.original.preventDefault(); event.original.stopPropagation();
    });
    const up = () => { dragged = null; };
    window.addEventListener("pointerup", up); window.addEventListener("blur", up);
    s.on("upNode", up); s.on("upStage", up);
    s.on("clickNode", ({ node, event }) => { if (moved) return; const o = event.original as MouseEvent; cb.current.onPick(Number(node), o.shiftKey || o.ctrlKey || o.metaKey); });
    s.on("clickStage", () => cb.current.onPick(null, false));
    s.on("doubleClickNode", ({ node, event }) => { event.preventSigmaDefault(); cb.current.onOpen(Number(node)); });
    (window as any).__graph = { sigma: s, graph: g };
    return () => { window.removeEventListener("pointerup", up); window.removeEventListener("blur", up); s.kill(); sigma.current = null; delete (window as any).__graph; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!live.hover) live.near = new Set(look.selected.flatMap((n) => (g.hasNode(String(n)) ? g.neighbors(String(n)) : [])));
    groupOrder = null;
    sigma.current?.refresh({ skipIndexation: true });
  }, [look, version, live, g]);

  useImperativeHandle(ref, () => {
    const cam = () => sigma.current!.getCamera(), ms = (n: number) => (isStill() ? 0 : n);
    const fit = () => { sigma.current?.setCustomBBox(null); cam().animatedReset({ duration: ms(300) }); sigma.current?.refresh(); };
    return {
      zoomIn: () => { cam().animatedZoom({ duration: ms(200) }); }, zoomOut: () => { cam().animatedUnzoom({ duration: ms(200) }); }, fit, reset: fit, rearrange: () => arrange(layout, false), unfocus: () => {}, focus: (id) => { const d = sigma.current?.getNodeDisplayData(String(id)); if (d) cam().animate({ x: d.x, y: d.y, ratio: Math.min(0.35, cam().ratio) }, { duration: ms(420) }); },
      goTo: (ids) => {
        const s = sigma.current, p = ids.map((i) => s?.getNodeDisplayData(String(i))).filter((x) => !!x);
        if (!s || !p.length) return;
        const x = p.map((d) => d.x), y = p.map((d) => d.y), wide = Math.max(Math.max(...x) - Math.min(...x), Math.max(...y) - Math.min(...y));
        cam().animate({ x: (Math.max(...x) + Math.min(...x)) / 2, y: (Math.max(...y) + Math.min(...y)) / 2, ratio: ids.length > 1 ? Math.min(1.1, wide * 1.5 + 0.12) : Math.min(0.45, cam().ratio) }, { duration: ms(420) });
      },
    };
  }, [arrange, layout]);
  return (
    <>
      <div ref={box} data-testid="graph" role="application" style={{ background: "var(--space)" }} aria-label={`Graph with ${count(g.order, "item")} and ${count(g.size, "connection")}. Use the search field to select an item with the keyboard.`} className="absolute inset-0" />
      {ready && <Minimap sigma={sigma} g={g} version={version} theme={theme} />}
    </>
  );
}

let groupOrder: Map<number | undefined, number> | null = null;
/** Largest groups get the first colours, the same way as in 3D. */
function order(g: G, l: GraphLook) {
  if (groupOrder) return groupOrder;
  const n = new Map<number | undefined, number>();
  g.forEachNode((_, a) => { const k = l.group === "projects" ? a.project : a.community; n.set(k, (n.get(k) ?? 0) + 1); });
  return (groupOrder = new Map([...n].sort((a, b) => b[1] - a[1]).map(([k], i) => [k, i % CLUSTER.length])));
}

function Minimap({ sigma, g, version, theme }: { sigma: React.RefObject<Sigma | null>; g: G; version: number; theme: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const W = 148, H = 104;
  const map = useRef({ x: 0, y: 0, k: 1 });
  useEffect(() => {
    const s = sigma.current, c = ref.current;
    if (!s || !c) return;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    c.width = W * dpr; c.height = H * dpr;
    const x = c.getContext("2d")!, ink = cssVar("--ink-3"), cyan = cssVar("--cyan");
    const draw = () => {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      g.forEachNode((_, a) => { x0 = Math.min(x0, a.x); x1 = Math.max(x1, a.x); y0 = Math.min(y0, a.y); y1 = Math.max(y1, a.y); });
      const k = Math.min((W - 14) / Math.max(x1 - x0, 1), (H - 14) / Math.max(y1 - y0, 1));
      const m = (map.current = { k, x: W / 2 - (k * (x0 + x1)) / 2, y: H / 2 + (k * (y0 + y1)) / 2 });
      x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, W, H); x.fillStyle = ink;
      g.forEachNode((_, a) => { x.fillRect(m.x + a.x * k - 1, m.y - a.y * k - 1, 2, 2); });
      const { width, height } = s.getDimensions(), a = s.viewportToGraph({ x: 0, y: 0 }), b = s.viewportToGraph({ x: width, y: height });
      x.strokeStyle = cyan; x.lineWidth = 1.5; x.strokeRect(m.x + a.x * k, m.y - a.y * k, (b.x - a.x) * k, (a.y - b.y) * k);
    };
    s.on("afterRender", draw);
    draw();
    return () => { s.off("afterRender", draw); };
  }, [version, theme, sigma, g]);
  const jump = (e: React.PointerEvent) => {
    const s = sigma.current;
    if (!s || (e.type === "pointermove" && !e.buttons)) return;
    const r = ref.current!.getBoundingClientRect(), m = map.current;
    const p = s.viewportToFramedGraph(s.graphToViewport({ x: (e.clientX - r.left - m.x) / m.k, y: (m.y - (e.clientY - r.top)) / m.k }));
    s.getCamera().setState({ x: p.x, y: p.y });
  };
  return <canvas ref={ref} aria-label="Overview map" className="glass absolute bottom-3 left-3 cursor-crosshair rounded-xl border border-line max-sm:hidden" style={{ width: W, height: H }} onPointerDown={jump} onPointerMove={jump} />;
}
