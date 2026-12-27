import { Crosshair, FolderPlus, Maximize, MessageCircleQuestion, Minus, Orbit, Plus, RotateCcw, Search, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Strip } from "@/components/Strip";
import { CategoryIcon, EASE, Empty, Failed, FileThumb, IconButton, Rows, Segmented } from "@/components/ui";
import { CLUSTER } from "@/graph/meta";
import { hasWebGL, Space, type Item, type Tie } from "@/graph/space";
import { Map3D, palette } from "@/graph/View3D";
import { thumb } from "@/lib/api";
import { ago, bytes, CATEGORY, count, date } from "@/lib/format";
import { useGet, useThemeVersion } from "@/lib/hooks";
import { isStill, scopeQuery, useUI } from "@/lib/store";
import type { Category, SkyData, Star } from "@/lib/types";

type Paint = "type" | "group" | "age";

/** Every file as a star. Files that are alike stand close together, measured
 *  with the same vectors that search uses. */
export default function ConstellationPage() {
  const q = useGet<SkyData>(["sky"], "/discover/constellation", { keep: true });
  const focus = useUI((s) => s.focus);
  const { data: inside } = useGet<{ file_ids: number[] }>(["focus-files", focus?.kind, focus?.id], focus ? `/discover/files${scopeQuery(focus, "?")}` : null);
  if (q.error) return <Failed error={q.error} retry={q.refetch} />;
  if (!q.data) return <div className="page"><p className="muted mb-3">Placing every file next to what it resembles. The first time takes a moment.</p><Rows /></div>;
  if (!q.data.points.length) return <Empty icon={Orbit} title="No stars yet">Index documents or install the picture model to place images here.</Empty>;
  return hasWebGL() ? <Sky data={q.data} scope={focus && inside ? new Set(inside.file_ids) : null} /> : <Flat data={q.data} />;
}

function Sky({ data, scope }: { data: SkyData; scope: Set<number> | null }) {
  const box = useRef<HTMLDivElement>(null);
  const space = useRef<Space | null>(null);
  const map = useRef<() => void>(() => {});
  const theme = useThemeVersion();
  const [sp] = useSearchParams();
  const [paint, setPaint] = useState<Paint>("type");
  const [picked, setPicked] = useState<number[]>([]);
  const [hover, setHover] = useState<number | null>(null);
  const [find, setFind] = useState("");
  const { openPreview, collect } = useUI();
  const go = useNavigate();
  const colors = useMemo(palette, [theme]);
  const stars = useMemo(() => new Map(data.points.map((p) => [p.file_id, p])), [data]);
  const near = useMemo(() => { const m = new Map<number, [number, number][]>(); data.links.forEach(([a, b, s]) => { m.set(a, [...(m.get(a) ?? []), [b, s]]); m.set(b, [...(m.get(b) ?? []), [a, s]]); }); return m; }, [data]);
  const open = useRef(openPreview); open.current = openPreview;

  useEffect(() => {
    const s = new Space(box.current!, { pick: (id, more) => setPicked((p) => (id === null ? (p.length ? [] : p) : more ? (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]) : [id])), open: (id) => { s.goTo([id]); open.current({ fileId: id }); }, hover: setHover, cloud: (c) => { s.goTo(c.ids); setPicked(c.ids); }, lost: () => location.reload(), drawn: () => map.current() }, { fixed: true });
    s.still = isStill();
    space.current = s;
    (window as any).__space = s;
    return () => { s.dispose(); space.current = null; delete (window as any).__space; };
  }, []);
  useEffect(() => { space.current?.setColors(colors, document.documentElement.dataset.theme === "dark"); }, [colors]);
  useEffect(() => {
    const t = data.points.map((p) => p.modified).sort((a, b) => a - b), rank = (m: number) => { let i = 0; while (i < t.length && t[i] < m) i++; return i / Math.max(t.length - 1, 1); };
    const old = colors["--c-archive"], fresh = colors["--cyan"], mix = (k: number) => { const h = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)); const a = h(old), b = h(fresh); return `rgb(${a.map((x, i) => Math.round(x + (b[i] - x) * k)).join(",")})`; };
    const items: Item[] = data.points.map((p) => ({ id: p.file_id, kind: p.category === "image" ? "image" : "document", label: p.name, r: p.category === "image" ? 2.7 : 1.75, weight: near.get(p.file_id)?.length ?? 0, group: p.group ?? -1, thumb: p.category === "image" ? thumb(p.file_id) : undefined, color: paint === "type" ? colors[`--c-${p.category}`] || colors["--ink-3"] : paint === "group" ? colors[p.group === null ? "--ink-3" : CLUSTER[p.group % CLUSTER.length]] : mix(rank(p.modified)) }));
    const ties: Tie[] = data.links.map(([a, b], i) => ({ id: i, a, b, kind: "SIMILAR_TO", strong: true }));
    space.current?.setData(items, ties, { at: new Map(data.points.map((p) => [p.file_id, p.at])) });
  }, [data, paint, colors, near]);
  const words = find.trim().toLowerCase();
  const found = useMemo(() => (words ? data.points.filter((p) => p.name.toLowerCase().includes(words)).map((p) => p.file_id) : null), [data, words]);
  useEffect(() => {
    const from = hover !== null ? [hover] : picked, n = new Set(from.flatMap((id) => near.get(id)?.map(([o]) => o) ?? []));
    const hidden = new Set(scope ? data.points.filter((p) => !scope.has(p.file_id)).map((p) => p.file_id) : []);
    space.current?.setLook({ selected: new Set(picked), near: n, hover, hidden, hiddenTies: new Set(), trail: found && hover === null && !picked.length ? { nodes: new Set(found), ties: new Set() } : null, only: false, clouds: data.groups.map((g) => ({ id: g.id, name: g.name, ids: g.files })) });
  }, [picked, hover, found, data, near, scope]);
  useEffect(() => { const id = Number(sp.get("file")); if (id && stars.has(id)) { setPicked([id]); setTimeout(() => space.current?.goTo([id]), 700); } }, [sp, stars]);

  const one = picked.length === 1 ? stars.get(picked[0]) : null;
  const key = (e: React.KeyboardEvent) => {
    const s = space.current!, m: Record<string, () => void> = { ArrowLeft: () => s.orbit(-0.12, 0), ArrowRight: () => s.orbit(0.12, 0), ArrowUp: () => s.orbit(0, -0.1), ArrowDown: () => s.orbit(0, 0.1), "+": () => s.zoom(1.3), "=": () => s.zoom(1.3), "-": () => s.zoom(1 / 1.3), "0": () => s.frame(), Enter: () => one && openPreview({ fileId: one.file_id }) };
    if (e.key === "Escape" && picked.length) setPicked([]); else if (e.key === "n" || e.key === "p") { const l = data.points, i = one ? l.indexOf(one) : -1, x = l[(i + (e.key === "n" ? 1 : -1) + l.length) % l.length]; setPicked([x.file_id]); s.goTo([x.file_id]); } else if (m[e.key]) m[e.key](); else return;
    e.preventDefault(); e.stopPropagation();
  };
  return (
    <div className="absolute inset-0 flex">
      <div className="relative min-w-0 flex-1 overflow-hidden">
        <div ref={box} data-testid="sky" role="application" tabIndex={0} onKeyDown={key} aria-label={`Constellation of ${count(data.points.length, "file")}. Arrow keys turn it, N and P step through files, Enter previews.`} style={{ background: "var(--space)" }} className="absolute inset-0 outline-offset-[-2px]" />
        <div className="absolute top-2.5 left-2.5 z-10 flex flex-wrap items-center gap-1.5">
          <span className="relative"><Search size={14} className="absolute top-1/2 left-2.5 z-[1] -translate-y-1/2 text-ink-3" /><input className="field glass w-48 !pl-8" aria-label="Light up files by name" placeholder="Light up by name" value={find} onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && found?.length) space.current?.goTo(found); if (e.key === "Escape") setFind(""); }} /></span>
          {found && <span className="glass chip">{count(found.length, "file")}</span>}
          <Segmented<Paint> label="Colour by" value={paint} onChange={setPaint} options={[{ value: "type", label: "Type" }, { value: "group", label: "Group" }, { value: "age", label: "Age" }]} />
        </div>
        <div className="glass absolute bottom-3 left-[170px] z-10 flex flex-col rounded-lg border border-line p-0.5 max-sm:left-3"><IconButton label="Zoom in" className="!h-7 !w-7" onClick={() => space.current?.zoom(1.45)}><Plus size={15} /></IconButton><IconButton label="Zoom out" className="!h-7 !w-7" onClick={() => space.current?.zoom(1 / 1.45)}><Minus size={15} /></IconButton><IconButton label="Fit to screen" className="!h-7 !w-7" onClick={() => space.current?.fit()}><Maximize size={14} /></IconButton><IconButton label="Reset the view" className="!h-7 !w-7" onClick={() => space.current?.frame()}><RotateCcw size={14} /></IconButton></div>
        <Map3D space={space} draw={map} colors={colors} />
        <p className="faint absolute right-3 bottom-3 max-w-[340px] data-[side=true]:right-[326px] text-right text-xs max-md:hidden" data-side={picked.length > 0 || undefined}>Nearby files are similar. Text uses shared wording until model vectors are available. Images use the picture model.{data.left_out > 0 && ` ${count(data.left_out, "file")} without readable content ${data.left_out === 1 ? "is" : "are"} left out.`}</p>
      </div>
      <AnimatePresence>{picked.length > 0 && <motion.aside aria-label="Selected files" initial={{ x: 40, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 40, opacity: 0 }} transition={{ duration: 0.2, ease: EASE }} className="absolute inset-y-0 right-0 z-20 w-[312px] overflow-hidden border-l border-line bg-surface shadow-pop max-md:inset-x-0 max-md:top-auto max-md:bottom-0 max-md:max-h-[52%] max-md:!w-full max-md:border-t"><div className="h-full w-[312px] overflow-y-auto p-3.5 max-md:w-full">
        <div className="mb-2 flex items-start gap-2"><h2 className="min-w-0 flex-1 text-[15px] leading-snug font-semibold break-words">{one ? one.name : count(picked.length, "file")}</h2><IconButton label="Clear selection" className="-mt-1 -mr-1.5" onClick={() => setPicked([])}><X size={16} /></IconButton></div>
        {one ? <One s={one} near={near.get(one.file_id) ?? []} stars={stars} group={data.groups.find((g) => g.id === one.group)?.name} onPick={(id) => { setPicked([id]); space.current?.goTo([id]); }} onCentre={() => space.current?.goTo([one.file_id])} />
          : <><div className="mb-3 flex flex-wrap gap-1.5"><button className="btn btn-primary" onClick={() => collect(picked)}><FolderPlus size={14} />Add to collection</button><button className="btn" onClick={() => go(`/ask?files=${picked.slice(0, 60).join(",")}`)}><MessageCircleQuestion size={14} />Ask</button></div><ul>{picked.map((id) => stars.get(id)).filter((x): x is Star => !!x).map((s) => <li key={s.file_id}><button className="row-hover -mx-2 flex w-[calc(100%+16px)] items-center gap-2.5 rounded-lg px-2 py-1 text-left" onClick={() => setPicked([s.file_id])}><FileThumb file={s} className="h-9 w-9 shrink-0 rounded-md" /><span className="min-w-0"><span className="block truncate font-medium">{s.name}</span><span className="faint block truncate text-xs">{s.folder || "Top folder"}</span></span></button></li>)}</ul></>}
      </div></motion.aside>}</AnimatePresence>
    </div>
  );
}

function One({ s, near, stars, group, onPick, onCentre }: { s: Star; near: [number, number][]; stars: Map<number, Star>; group?: string; onPick: (id: number) => void; onCentre: () => void }) {
  const open = useUI((x) => x.openPreview);
  const go = useNavigate();
  return <>
    <button className="block w-full" aria-label={`Preview ${s.name}`} onClick={() => open({ fileId: s.file_id })}><FileThumb rich file={s} fit="contain" className="h-40 w-full rounded-lg ring-1 ring-line" /></button>
    <p className="faint mt-1.5 text-xs">{[CATEGORY[s.category].one, bytes(s.size), `changed ${ago(s.modified)}`].join(", ")}<br />{s.folder}</p>
    <div className="mt-2.5 mb-3 flex gap-1.5"><button className="btn btn-primary" onClick={() => open({ fileId: s.file_id })}>Preview</button><button className="btn" onClick={() => go(`/graph?file=${s.file_id}`)}>Relationships</button><IconButton label="Centre on this" onClick={onCentre}><Crosshair size={15} /></IconButton></div>
    {group && <p className="muted mb-3 text-[13px]">In the group <span className="font-medium text-ink">{group}</span></p>}
    <h3 className="h2 mb-1">Closest files</h3>{near.length ? <ul>{near.sort((a, b) => b[1] - a[1]).map(([id, sim]) => { const o = stars.get(id)!; return <li key={id}><button className="row-hover -mx-2 flex w-[calc(100%+16px)] items-center gap-2.5 rounded-lg px-2 py-1 text-left" onClick={() => onPick(id)}><FileThumb file={o} className="h-9 w-9 shrink-0 rounded-md" /><span className="min-w-0 flex-1 truncate font-medium">{o.name}</span><span className="faint tnum text-xs" title="Cosine similarity">{sim.toFixed(2)}</span></button></li>; })}</ul> : <p className="muted text-[13px]">Nothing else in the library is close to it.</p>}
  </>;
}

/** Without WebGL: the same groups as lists, and every file over time. */
function Flat({ data }: { data: SkyData }) {
  const open = useUI((s) => s.openPreview);
  const stars = new Map(data.points.map((p) => [p.file_id, p]));
  return <div className="page flex flex-col gap-3"><p className="muted">This browser has no WebGL, so the groups are listed instead of drawn in space.</p><div className="panel p-3"><Strip height={70} onPick={(id) => open({ fileId: id })} /></div>
    <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-2.5">{data.groups.map((g) => <section key={g.id} className="panel p-3"><h2 className="h2 mb-1.5">{g.name}</h2><ul>{g.files.map((id) => stars.get(id)!).map((f) => <li key={f.file_id}><button className="row-hover -mx-1.5 flex w-[calc(100%+12px)] items-center gap-2 rounded-md px-1.5 py-0.5 text-left" onClick={() => open({ fileId: f.file_id })}><CategoryIcon category={f.category as Category} size={14} /><span className="min-w-0 flex-1 truncate">{f.name}</span><span className="faint text-xs">{date(f.modified)}</span></button></li>)}</ul></section>)}</div></div>;
}
