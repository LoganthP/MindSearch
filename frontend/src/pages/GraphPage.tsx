import { Box, ChevronDown, Crosshair, Download, Filter, Focus, Info, Layers, Loader2, Maximize, Minus, PinOff, Plus, Presentation, RotateCcw, Route, Spline, Square, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useSaveSettings } from "@/lib/hooks";
import { ExportDialog, type ExportRequest } from "@/components/ExportDialog";
import { PageActions } from "@/components/Shell";
import { EASE, Empty, Failed, IconButton, Menu, MenuItem, MenuLabel, Rows, Segmented } from "@/components/ui";
import { Finder } from "@/graph/Finder";
import { EDGES, TYPES, type GraphLook, type GroupBy, type ViewHandle } from "@/graph/meta";
import { useGraphModel } from "@/graph/model";
import { Inspector, PathPanel, Several } from "@/graph/Panels";
import Plain2D from "@/graph/Plain2D";
import { hasWebGL } from "@/graph/space";
import View2D, { type Layout2D } from "@/graph/View2D";
import { Presenter } from "@/graph/Presenter";
import View3D from "@/graph/View3D";
import { api } from "@/lib/api";
import { count } from "@/lib/format";
import { useCrumb, useGet, useScoped, useSettings } from "@/lib/hooks";
import { problem, toast, useUI } from "@/lib/store";
import type { FileInfo, GraphData, PathData } from "@/lib/types";

const MODES = [["global", "Everything"], ["project", "Projects"], ["topic", "Topics"], ["technology", "Technologies"]] as const;
type Mode = (typeof MODES)[number][0];
type End = { id: number; name: string; type: string } | null;

export default function GraphPage() {
  const [sp, setSp] = useSearchParams();
  const fileParam = sp.get("file"), nodeParam = sp.get("node"), pathParam = sp.get("path");
  const by = (sp.get("view") ?? "global") as Mode;
  const settings = useSettings();
  const save = useSaveSettings();
  const focus = useUI((s) => s.focus);
  const [webgl, setWebgl] = useState(hasWebGL);
  const [lost, setLost] = useState(0);
  const dim = (sp.get("mode") ?? settings?.graph_mode ?? "3d") as "2d" | "3d";
  const [limit, setLimit] = useState(160);
  const [minScore, setMinScore] = useState(0);
  const { data: fromFile, error: noFile } = useGet<FileInfo>(["file", Number(fileParam)], fileParam ? `/files/${fileParam}` : null);
  const centre = nodeParam ? Number(nodeParam) : fileParam ? fromFile?.node_id ?? null : null;
  const waiting = !!fileParam && !fromFile && !noFile;
  const path = `/graph?mode=${centre ? (fileParam ? "file" : by === "global" ? "file" : by) : by}&limit=${limit}&min_score=${minScore}${centre ? `&node=${centre}` : ""}`;
  const q = useScoped<GraphData>(["graph", path], waiting ? null : path, { keep: true });
  const { data: options } = useScoped<{ id: number; name: string; type: string; files: number }[]>(["entities", by], by === "global" ? null : `/graph/entities?type=${by === "technology" ? "technology,language" : by}`);
  const { model, add, fold } = useGraphModel(q.data);
  const { g } = model;

  const [selected, setSelected] = useState<number[]>([]);
  const [hidden, setHidden] = useState<string[]>([]);
  const [noEdges, setNoEdges] = useState<string[]>([]);
  const [group, setGroup] = useState<GroupBy>("none");
  const [layout, setLayout] = useState<Layout2D>("force");
  const [only, setOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const [trail, setTrail] = useState<GraphLook["trail"]>(null);
  const [finding, setFinding] = useState<{ a: End; b: End } | null>(null);
  const [help, setHelp] = useState(false);
  const view = useRef<ViewHandle>(null);
  // Three separate things: what is selected, what is pinned, what the camera is focused on.
  const [pinned, setPinned] = useState<number[]>([]);
  const spots = useRef(new Map<number, [number, number, number]>());
  const [focused, setFocused] = useState<number | null>(null);
  const [show, setShow] = useState(false);
  const [exportReq, setExportReq] = useState<ExportRequest | null>(null);
  const clear = useCallback(() => { setSelected([]); setTrail(null); setFinding(null); view.current?.unfocus(); }, []);
  useEffect(() => {
    if (show || (!selected.length && !trail && !finding)) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || (e.target as HTMLElement)?.closest?.("input,textarea,[role=dialog],[role=menu]")) return;
      clear();
    };
    window.addEventListener("keydown",key);
    return ()=>window.removeEventListener("keydown",key);
  },[show,selected,trail,finding,clear]);
  const pin = useCallback((id: number, on: boolean) => setPinned((p) => (on ? (p.includes(id) ? p : [...p, id]) : p.filter((x) => x !== id))), []);
  const zoomTo = useCallback((id: number) => { if (focused === id) view.current?.unfocus(); else view.current?.focus(id); }, [focused]);
  const want = useRef<number[] | null>(null); // go here once it is on the screen

  const title = fromFile?.name ?? (centre ? q.data?.nodes.find((n) => n.id === centre)?.name : null);
  useCrumb(title ? `Around ${title}` : null);
  useEffect(() => { setSelected(centre ? [centre] : []); if (centre) want.current = [centre]; }, [centre]);
  useEffect(() => { // an address can name two items to connect
    const ids = pathParam?.split(",").map(Number).filter(Boolean);
    if (ids?.length !== 2) return;
    Promise.all(ids.map((i) => api.get<{ id: number; name: string; type: string }>(`/graph/node/${i}`))).then(([a, b]) => setFinding({ a, b })).catch(problem);
  }, [pathParam]);
  useEffect(() => { if (want.current && want.current.every((i) => g.hasNode(String(i)))) { const ids = want.current; want.current = null; if (dim==="3d") return; const t = setTimeout(() => view.current?.goTo(ids), 550); return () => clearTimeout(t); } }, [model, g, dim]);

  const setCentre = (id: number | null) => { const n = new URLSearchParams(sp); n.delete("file"); id ? n.set("node", String(id)) : n.delete("node"); setSp(n); };
  const setBy = (m: Mode) => { const n = new URLSearchParams(); if (m !== "global") n.set("view", m); if (sp.get("mode")) n.set("mode", sp.get("mode")!); setSp(n); };
  const setDim = async (d: "2d" | "3d") => {
    const n = new URLSearchParams(sp); n.delete("mode"); setSp(n, { replace: true });
    clear();
    await save({graph_mode:d});
  };
  const open = useRef(finding);
  open.current = finding;
  const onPick = useCallback((id: number | null, more: boolean) => {
    const f = open.current;
    if (f && id !== null && (!f.a || !f.b)) { // an unfinished path takes the item as its missing end
      const e: End = { id, name: g.getNodeAttribute(String(id), "label"), type: g.getNodeAttribute(String(id), "kind") };
      return setFinding(f.a ? { a: f.a, b: e } : { a: e, b: f.b });
    }
    if (id===null) return clear();
    setTrail(null);
    setSelected(s=>more ? (s.includes(id) ? s.filter(x=>x!==id) : [...s,id]) : s.length===1 && s[0]===id ? [] : [id]);
    setFinding(null);
  }, [g,clear]);
  const expand = async (id: number, quiet = false) => {
    setBusy(true);
    try {
      const n = add(await api.get<GraphData>(`/graph/node/${id}/expand?known=${g.nodes().join(",")}`), id);
      if (n) toast(`${count(n, "more item")} shown`); else if (!quiet) toast("Everything connected to this is already shown");
    } catch (e) { problem(e); } finally { setBusy(false); }
  };
  // Double click: go there and bring in what it is connected to.
  const onOpen = async (id: number) => { setSelected([id]); setFinding(null); view.current?.focus(id); await expand(id, true); };
  const reach = async (id: number) => {
    setFinding(null); setTrail(null);
    if (!g.hasNode(String(id))) {
      try { const d = await api.get<GraphData>(`/graph?mode=file&node=${id}&limit=14`); want.current = [id]; add(d); } catch (e) { return problem(e); }
    } else if (dim==="2d") setTimeout(() => view.current?.goTo([id]), 30);
    setSelected([id]);
  };
  const onTrail = useCallback((d: PathData | null, i: number) => {
    if (!d) return setTrail(null);
    const p = d.paths[i];
    if (p.nodes.some((n) => !g.hasNode(String(n))) || p.steps.some((s) => !g.hasEdge(String(s.edge_id)))) add({ nodes: d.nodes.filter((n) => p.nodes.includes(n.id)), edges: d.edges.filter((e) => p.steps.some((s) => s.edge_id === e.id)) });
    setSelected([]); setTrail({ nodes: new Set(p.nodes), ties: new Set(p.steps.map((s) => s.edge_id)) });
    for (const ms of [120, 1000]) setTimeout(() => view.current?.goTo(p.nodes), ms); // again once new items have found their place
  }, [g, add]);
  const startPath = (a: number, b?: number) => { const end = (i: number): End => ({ id: i, name: g.getNodeAttribute(String(i), "label"), type: g.getNodeAttribute(String(i), "kind") }); setFinding({ a: end(a), b: b ? end(b) : null }); };

  const flip = (l: string[], v: string) => (l.includes(v) ? l.filter((x) => x !== v) : [...l, v]);
  const present = useMemo(() => { const n: Record<string, number> = {}; g.forEachNode((_, a) => { n[a.kind] = (n[a.kind] ?? 0) + 1; }); return n; }, [model]); // eslint-disable-line react-hooks/exhaustive-deps
  const presentEdges = useMemo(() => { const n: Record<string, number> = {}; g.forEachEdge((_, a) => { n[a.kind] = (n[a.kind] ?? 0) + 1; }); return n; }, [model]); // eslint-disable-line react-hooks/exhaustive-deps
  const look = useMemo<GraphLook>(() => ({ selected, hidden, noEdges, only: only && (selected.length > 0 || !!trail), group, trail, pinned }), [selected, hidden, noEdges, only, group, trail, pinned]);
  const inPath = !!finding, panel = !show && (inPath || selected.length > 0);
  const current = options?.find((o) => o.id === centre);
  const props = { model, look, onPick, onOpen, onPin: pin, onFocus: setFocused };
  const nameOf = (id: number) => (g.hasNode(String(id)) ? g.getNodeAttribute(String(id), "label") : "");
  const plain = !webgl;
  const three = dim === "3d" && webgl;
  const loaded = g.order > 0;
  return (
    <div className="absolute inset-0 flex">
      <PageActions>
        {loaded && <button className="btn max-sm:hidden" onClick={() => setExportReq({
          title: "Export knowledge graph snapshot",
          defaultName: `mindsearch-graph-${three ? "3d" : "2d"}`,
          kind: "binary_base64",
          formats: ["png", "svg"],
          buildParams: async (fmt) => {
            if (fmt === "png") {
              const canvas = document.querySelector("main canvas") as HTMLCanvasElement | null;
              if (!canvas) throw new Error("No graph canvas is available to capture");
              // Ensure WebGL renders one clean frame before reading pixels
              const url = canvas.toDataURL("image/png");
              return { data: url.split(",")[1] || "" };
            }
            // Generate clean vector SVG snapshot from current graph nodes & edges
            const W = 1200, H = 800;
            const dark = document.documentElement.dataset.theme === "dark";
            const bg = dark ? "#090d17" : "#f4f6fb";
            const lineCol = dark ? "#2a3854" : "#c7d2e3";
            const textCol = dark ? "#e9edf7" : "#131a2c";
            const nodes = g.nodes().map((id) => ({ id, a: g.getNodeAttributes(id) }));
            const coords = new Map<string, [number, number]>();
            nodes.forEach((n, idx) => {
              const sp = spots.current.get(Number(n.id));
              if (sp && three) coords.set(n.id, [sp[0], sp[1]]);
              else if (typeof n.a.x === "number" && typeof n.a.y === "number") coords.set(n.id, [n.a.x, n.a.y]);
              else {
                const ang = (idx / Math.max(nodes.length, 1)) * Math.PI * 2;
                coords.set(n.id, [Math.cos(ang) * 300, Math.sin(ang) * 240]);
              }
            });
            const xs = [...coords.values()].map((p) => p[0]);
            const ys = [...coords.values()].map((p) => p[1]);
            const minX = Math.min(...xs, -1), maxX = Math.max(...xs, 1);
            const minY = Math.min(...ys, -1), maxY = Math.max(...ys, 1);
            const mapX = (x: number) => 80 + ((x - minX) / (maxX - minX || 1)) * (W - 160);
            const mapY = (y: number) => 80 + ((y - minY) / (maxY - minY || 1)) * (H - 160);
            const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
            const edgesSvg = g.mapEdges((_, __, s, t) => {
              const a = coords.get(s), b = coords.get(t);
              if (!a || !b) return "";
              return `<line x1="${mapX(a[0]).toFixed(1)}" y1="${mapY(a[1]).toFixed(1)}" x2="${mapX(b[0]).toFixed(1)}" y2="${mapY(b[1]).toFixed(1)}" stroke="${lineCol}" stroke-width="1" stroke-opacity="0.65"/>`;
            }).join("");
            const nodesSvg = nodes.map((n) => {
              const p = coords.get(n.id)!;
              const cx = mapX(p[0]).toFixed(1), cy = mapY(p[1]).toFixed(1);
              const col = selected.includes(Number(n.id)) ? "#45d3ec" : dark ? "#5b93ff" : "#2459d8";
              return `<circle cx="${cx}" cy="${cy}" r="5.5" fill="${col}"/><text x="${(Number(cx) + 8).toFixed(1)}" y="${(Number(cy) + 4).toFixed(1)}" font-family="sans-serif" font-size="11" fill="${textCol}">${esc(String(n.a.label || n.id).slice(0, 32))}</text>`;
            }).join("");
            const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="${bg}"/>${edgesSvg}${nodesSvg}</svg>`;
            const bytes = new TextEncoder().encode(svg);
            let bin = "";
            for (const b of bytes) bin += String.fromCharCode(b);
            return { data: btoa(bin) };
          },
        })}><Download size={14} />Export snapshot</button>}
        <Segmented label="Dimensions" value={three ? "3d" : "2d"} onChange={setDim} options={[{ value: "3d", label: "3D", icon: Box }, { value: "2d", label: "2D", icon: Square }]} />
      </PageActions>
      <div className="relative min-w-0 flex-1 overflow-hidden">
        {q.error ? <Failed error={q.error} retry={q.refetch} /> : noFile ? <Failed error={noFile} /> : !loaded && (q.isLoading || waiting || !q.data || q.data.nodes.length > 0) ? <div className="p-4"><Rows n={5} /></div> : !loaded ? <Empty title={focus ? `Nothing connected in ${focus.name}` : "No connections yet"}>The graph is built from what your files actually mention: topics, people, technologies and links between files. {focus ? "Leave the focus to see the whole library." : "Add a folder, and it appears once indexing finishes."}</Empty>
          : three ? <View3D key={lost} ref={view} spots={spots} {...props} onLost={() => { setLost((n) => n + 1); if (lost > 1) { setWebgl(false); toast("The graphics driver stopped the 3D view, so the 2D view is shown"); } }} /> : plain ? <Plain2D ref={view} {...props} layout={layout} /> : <View2D ref={view} {...props} layout={layout} />}
        {loaded && <>
          <div className={`absolute top-2.5 left-2.5 z-10 flex-wrap items-center gap-1.5 ${show ? "hidden" : "flex"} ${panel ? "right-[360px] max-md:right-2.5" : "right-2.5"}`}>
            <Finder glass label="Find in the graph" placeholder="Find a topic, person or file" className="w-52 max-sm:w-40" onPick={(n) => reach(n.id)} />
            <Menu label="Explore by" width={280} trigger={({ props: p }) => <button className={`btn glass ${by !== "global" || centre ? "btn-on" : ""}`} {...p}>{centre ? <span className="max-w-[150px] truncate">{current?.name ?? title ?? "One item"}</span> : MODES.find((m) => m[0] === by)![1]}<ChevronDown size={13} /></button>}>
              <MenuLabel>Show</MenuLabel>{MODES.map(([k, l]) => <MenuItem key={k} checked={by === k && !centre} onSelect={() => setBy(k)}>{l}</MenuItem>)}
              {!!options?.length && <><MenuLabel>Start from one of them</MenuLabel>{options.slice(0, 40).map((o) => <MenuItem key={o.id} checked={o.id === centre} hint={String(o.files)} onSelect={() => setCentre(o.id)}>{o.name}</MenuItem>)}</>}
            </Menu>
            {centre && <button className="btn glass btn-icon" aria-label="Show everything" onClick={() => setCentre(null)}><X size={14} /></button>}
            <Menu label="Filter items" width={230} trigger={({ props: p }) => <button className={`btn glass ${hidden.length ? "btn-on" : ""}`} {...p}><Filter size={14} />Items</button>}>{Object.entries(TYPES).filter(([k]) => present[k]).map(([k, t]) => <MenuItem key={k} keep checked={!hidden.includes(k)} hint={String(present[k])} onSelect={() => setHidden(flip(hidden, k))}><span className="flex items-center gap-2"><i className="h-2.5 w-2.5 rounded-full" style={{ background: `var(${t.color})` }} />{t.label}</span></MenuItem>)}{hidden.length > 0 && <MenuItem onSelect={() => setHidden([])}>Show all kinds</MenuItem>}</Menu>
            <Menu label="Filter connections" width={270} trigger={({ props: p }) => <button className={`btn glass ${noEdges.length || minScore ? "btn-on" : ""}`} {...p}><Spline size={14} />Connections</button>}>
              {Object.entries(EDGES).filter(([k]) => presentEdges[k]).map(([k, l]) => <MenuItem key={k} keep checked={!noEdges.includes(k)} hint={String(presentEdges[k])} onSelect={() => setNoEdges(flip(noEdges, k))}>{l}</MenuItem>)}
              <label className="block px-2.5 pt-2 pb-2 text-xs text-ink-2">Only similarity above <span className="tnum">{minScore.toFixed(2)}</span><input type="range" min={0} max={0.95} step={0.05} value={minScore} onChange={(e) => setMinScore(Number(e.target.value))} className="mt-1.5 block w-full accent-(--cyan)" /></label>
            </Menu>
            <Menu label="Layout" width={250} trigger={({ props: p }) => <button className={`btn glass ${group !== "none" ? "btn-on" : ""}`} {...p}><Layers size={14} />{group === "topics" ? "Topic clusters" : group === "projects" ? "By project" : "Arrange"}</button>}>
              <MenuLabel>Group</MenuLabel>{([["none", "By connection"], ["topics", "In topic clusters"], ["projects", "By project or folder"]] as const).map(([k, l]) => <MenuItem key={k} checked={group === k} onSelect={() => { setGroup(k); setLayout(k === "none" ? "force" : "clusters"); }}>{l}</MenuItem>)}
              {!three && <MenuItem checked={layout === "circle"} onSelect={() => { setGroup("none"); setLayout("circle"); }}>In a circle, by kind</MenuItem>}<MenuItem icon={RotateCcw} onSelect={() => view.current?.rearrange()}>Arrange again</MenuItem>
              <label className="block px-2.5 pt-3 pb-2 text-xs text-ink-2">Show up to <span className="tnum">{limit}</span> items<input type="range" min={40} max={800} step={20} defaultValue={limit} onPointerUp={(e) => setLimit(Number(e.currentTarget.value))} onKeyUp={(e) => setLimit(Number(e.currentTarget.value))} className="mt-1.5 block w-full accent-(--cyan)" /></label>
            </Menu>
            <button className="btn glass" aria-pressed={only} disabled={!selected.length && !trail} onClick={() => setOnly(!only)}><Focus size={14} />Isolate</button>
            <button className="btn glass" aria-pressed={inPath} onClick={() => { if (inPath) { setFinding(null); setTrail(null); } else if (selected.length === 2) startPath(selected[0], selected[1]); else selected.length ? startPath(selected[0]) : setFinding({ a: null, b: null }); }}><Route size={14} />Path</button>
            {three && <button className="btn glass max-md:hidden" onClick={() => setShow(true)}><Presentation size={14} />Present</button>}
            {busy && <Loader2 size={16} className="animate-spin text-ink-3" />}
            <div className="flex basis-full flex-wrap gap-1.5 empty:hidden" aria-live="polite">
            <AnimatePresence>
              {selected.length===1 && g.hasNode(String(selected[0])) && <button className="btn glass pointer-events-auto" onClick={()=>{
                const id = String(selected[0]);
                const ids = new Set(selected);
                g.forEachEdge(id,(_,e,a,b)=>{
                  const other=a===id?b:a;
                  if(!noEdges.includes(e.kind)&&!hidden.includes(g.getNodeAttribute(other,"kind"))) ids.add(Number(other));
                });
                setSelected([...ids]);
              }}>Select neighbours</button>}
              {focused !== null && <motion.span key="focus" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.18, ease: EASE }} className="glass pointer-events-auto flex h-8 items-center gap-1.5 rounded-lg border border-line pr-1 pl-2.5 text-[12.5px] shadow-pop"><Crosshair size={13} className="text-cyan" />Turning around <span className="max-w-[180px] truncate font-medium">{nameOf(focused)}</span><button className="btn btn-quiet !h-6 !px-2 text-xs" onClick={() => view.current?.unfocus()}>Stop focusing</button></motion.span>}
              {(selected.length > 0 || !!trail) && <motion.button key="clear" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.18, ease: EASE }} className="btn glass pointer-events-auto shadow-pop" onClick={clear}><X size={13} />Clear selection</motion.button>}
              {pinned.length > 0 && <motion.button key="pins" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.18, ease: EASE }} className="btn glass pointer-events-auto shadow-pop" onClick={() => setPinned([])}><PinOff size={13} />Unpin {count(pinned.length, "item")}</motion.button>}
            </AnimatePresence>
            </div>
          </div>
          <div className="glass absolute bottom-3 left-[170px] z-10 flex flex-col rounded-lg border border-line p-0.5 max-sm:left-3">
            <IconButton label="Zoom in" className="!h-7 !w-7" onClick={() => view.current?.zoomIn()}><Plus size={15} /></IconButton><IconButton label="Zoom out" className="!h-7 !w-7" onClick={() => view.current?.zoomOut()}><Minus size={15} /></IconButton><IconButton label="Fit to screen" className="!h-7 !w-7" onClick={() => view.current?.fit()}><Maximize size={14} /></IconButton>
            {three && <IconButton label="Reset the view" className="!h-7 !w-7" onClick={() => view.current?.reset()}><RotateCcw size={14} /></IconButton>}{selected.length > 0 && <IconButton label="Show the selection" className="!h-7 !w-7" onClick={() => view.current?.goTo(selected)}><Crosshair size={15} /></IconButton>}
          </div>
          <AnimatePresence>{show && <Presenter key="show" g={g} view={view} ids={trail ? [...trail.nodes] : selected.length > 1 ? selected : []} onSelect={(id) => setSelected(id === null ? [] : [id])} onEnd={() => { setShow(false); clear(); view.current?.fit(); }} />}</AnimatePresence>
          <div className={`absolute bottom-3 z-10 flex items-end gap-1.5 transition-[right] duration-200 max-md:hidden ${panel ? "right-[360px]" : "right-3"}`}>
            {(dim === "3d" && plain) && <span className="glass rounded-lg border border-line px-2.5 py-1.5 text-xs">This browser has no WebGL, so the graph is drawn in 2D.</span>}
            <span className="faint text-xs" aria-live="polite">{count(g.order, "item")} shown{q.data?.total_nodes && q.data.total_nodes > g.order ? ` of ${q.data.total_nodes}` : ""}, {count(g.size, "connection")}</span>
            <span className="relative"><IconButton label="How to move around" className="!h-7 !w-7 glass" aria-expanded={help} onClick={() => setHelp(!help)}><Info size={14} /></IconButton>
              <AnimatePresence>{help && <motion.dl initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.16, ease: EASE }} className="glass absolute right-0 bottom-9 grid w-[292px] grid-cols-[108px_1fr] gap-x-3 gap-y-1 rounded-xl border border-line p-3 text-xs shadow-pop">{(three ? [["Drag", "Turn the graph"], ["Right-drag, or Shift", "Move it"], ["Wheel", "Zoom to the pointer"], ["Click", "Select, empty space clears"], ["Shift-click", "Select several"], ["Double-click", "Focus and expand"], ["Drag an item", "Move it"], ["X", "Pin or unpin it"], ["C", "Focus the camera on it"], ["Esc", "Stop focusing, then deselect"], ["N, P", "Next or previous item"], ["Arrows, + −, 0", "Turn, zoom, reset"]] : [["Drag", "Move the graph"], ["Wheel", "Zoom"], ["Click", "Select, empty space clears"], ["Shift-click", "Select several"], ["Double-click", "Go there and expand"], ["Drag an item", "Place it by hand"]]).map(([k, t]) => <div key={k} className="contents"><dt className="font-medium">{k}</dt><dd className="muted">{t}</dd></div>)}</motion.dl>}</AnimatePresence></span>
          </div>
        </>}
      </div>
      <AnimatePresence>{panel && <motion.aside key="inspector" initial={{ x: 40, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 40, opacity: 0 }} transition={{ duration: 0.2, ease: EASE }} className="absolute inset-y-0 right-0 z-20 w-[348px] overflow-hidden border-l border-line bg-surface shadow-pop max-md:inset-x-0 max-md:top-auto max-md:bottom-0 max-md:h-[58%] max-md:!w-full max-md:rounded-t-2xl max-md:border-t max-md:border-l-0 max-md:shadow-pop" aria-label="Inspector">
        <div className="h-full w-[348px] max-md:w-full">{finding ? <PathPanel a={finding.a} b={finding.b} setEnds={(a, b) => setFinding({ a, b })} onTrail={onTrail} onPick={(id) => reach(id)} onClose={() => { setFinding(null); setTrail(null); }} />
          : selected.length === 1 ? <Inspector id={selected[0]} onPick={reach} onExpand={() => expand(selected[0])} onFold={() => { const n = fold(selected[0]); toast(n ? `${count(n, "item")} folded away` : "These items are also connected to others, so they stay"); }} onCentre={() => zoomTo(selected[0])} focused={focused === selected[0]} pinned={pinned.includes(selected[0])} onPin={three ? () => pin(selected[0], !pinned.includes(selected[0])) : undefined} onPath={() => startPath(selected[0])} onClose={clear} />
            : selected.length > 1 ? <Several ids={selected} onPick={reach} onDrop={(id) => setSelected(selected.filter((x) => x !== id))} onPath={() => startPath(selected[0], selected[1])} onClose={() => setSelected([])} /> : null}</div>
      </motion.aside>}</AnimatePresence>
      <ExportDialog request={exportReq} onClose={() => setExportReq(null)} />
    </div>
  );
}
