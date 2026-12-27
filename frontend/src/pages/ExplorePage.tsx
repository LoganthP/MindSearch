import { Box, Boxes, FolderPlus, GalleryHorizontalEnd, Images, MessageCircleQuestion, Orbit, Search, Shapes, Sparkles, Square, Waypoints } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Feed } from "@/components/Feed";
import { CategoryIcon, EASE, Empty, Failed, FileThumb, IconButton, Panel, Rows, Segmented } from "@/components/ui";
import { Dot } from "@/graph/Finder";
import { TYPES } from "@/graph/meta";
import { CATEGORY, count, where } from "@/lib/format";
import { useGet, useScoped, useStats } from "@/lib/hooks";
import { useUI } from "@/lib/store";
import type { Category, Cluster, NodeDetail } from "@/lib/types";

const MiniSky = lazy(() => import("@/graph/MiniSky"));
interface Ent { id: number; name: string; type: string; files: number }
const KINDS = [["topic,concept", "Topics"], ["project", "Projects"], ["technology,language", "Technologies"], ["person", "People"], ["organization,location", "Places and organisations"]] as const;

/** Discovery workspace: what the library holds, how it hangs together, and
 *  what you may not know about it. */
export default function ExplorePage() {
  const stats = useStats();
  const go = useNavigate();
  const { data: g } = useGet<{ nodes: Record<string, number>; edges: Record<string, number> }>(["graph", "stats"], "/graph/stats");
  if (!stats) return <div className="page"><Rows /></div>;
  if (!stats.files) return <Empty title="Nothing to explore yet" action={<button className="btn" onClick={() => go("/")}>Add a folder</button>} />;
  const links = Object.values(g?.edges ?? {}).reduce((a, b) => a + b, 0), items = Object.values(g?.nodes ?? {}).reduce((a, b) => a + b, 0);
  const tools = [
    { to: "/graph?mode=3d", icon: Box, name: "Knowledge graph in 3D", text: `${count(items, "item")}, ${count(links, "connection")}` }, { to: "/graph?mode=2d", icon: Square, name: "Knowledge graph in 2D", text: "Flat, with named connections" }, { to: "/constellation", icon: Orbit, name: "File constellation", text: "Similar files stand close together" },
    { to: "/visual", icon: Images, name: "Visual search", text: `${count(stats.image_vectors, "picture")} to describe or match` }, { to: "/timeline", icon: GalleryHorizontalEnd, name: "Timeline", text: "Day by day, from real dates" },
  ];
  const cats = (Object.entries(stats.categories) as [Category, number][]).sort((a, b) => b[1] - a[1]);
  const filter = (f: object) => go(`/?f=${encodeURIComponent(JSON.stringify(f))}`);
  return (
    <div className="page grid grid-cols-12 gap-2.5">
      <section className="panel relative col-span-8 overflow-hidden max-lg:col-span-12"><Suspense fallback={<Rows n={3} h={90} />}><MiniSky className="h-full min-h-[330px]" /></Suspense>
        <div className="pointer-events-none absolute inset-x-3 top-2 flex items-center gap-2"><Orbit size={14} className="text-cyan" /><h2 className="h2 flex-1">Your files in space</h2><button className="btn glass pointer-events-auto max-sm:hidden" onClick={() => go("/constellation")}>Open constellation</button><button className="btn glass pointer-events-auto" onClick={() => go("/graph?mode=3d")}><Waypoints size={14} />Open 3D graph</button></div></section>
      <div className="col-span-4 flex flex-col gap-2.5 max-lg:col-span-12">
        <Panel title="Ways to look at it" icon={Shapes}><ul className="max-lg:grid max-lg:grid-cols-2 max-sm:grid-cols-1">{tools.map((t) => <li key={t.to}><button onClick={() => go(t.to)} className="group row-hover -mx-1.5 flex w-[calc(100%+12px)] items-center gap-2.5 rounded-lg px-1.5 py-1 text-left"><span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-sunken text-ink-2 transition-colors group-hover:text-cyan"><t.icon size={15} /></span><span className="min-w-0"><span className="block truncate leading-tight font-medium">{t.name}</span><span className="faint block truncate text-[11.5px]">{t.text}</span></span></button></li>)}</ul></Panel>
        <Panel title="By type" className="flex-1"><div className="mb-2 flex h-2 gap-[2px] overflow-hidden rounded-full">{cats.map(([c, n]) => <button key={c} aria-label={`${CATEGORY[c].many}, ${n}`} title={`${CATEGORY[c].many}: ${n}`} onClick={() => filter({ categories: [c] })} style={{ flex: n, background: `var(--c-${c})` }} />)}</div><ul className="grid grid-cols-2 gap-x-3">{cats.map(([c, n]) => <li key={c}><button className="row-hover -mx-1.5 flex w-[calc(100%+12px)] items-center gap-2 rounded-md px-1.5 py-[3px]" onClick={() => filter({ categories: [c] })}><CategoryIcon category={c} size={14} /><span className="flex-1 truncate text-left">{CATEGORY[c].many}</span><span className="faint tnum text-xs">{n}</span></button></li>)}</ul></Panel>
      </div>
      <Topics />
      <Clusters />
      <div className="col-span-12"><Feed limit={16} /></div>
    </div>
  );
}

/** Pick a subject on the left, see where it appears and what goes with it. */
function Topics() {
  const [kind, setKind] = useState<string>(KINDS[0][0]);
  const [id, setId] = useState<number | null>(null);
  const q = useScoped<Ent[]>(["entities", "explore", kind], `/graph/entities?type=${kind}&limit=80`, { keep: true });
  const cur = q.data?.some((e) => e.id === id) ? id : q.data?.[0]?.id ?? null;
  const { data: n } = useGet<NodeDetail>(["graph-node", cur], cur ? `/graph/node/${cur}` : null, { keep: true });
  const { openPreview, setFocus } = useUI();
  const go = useNavigate();
  const files = useMemo(() => [...new Map((n?.links ?? []).map((l) => [l.source_file_id, l])).values()], [n]);
  const max = Math.max(1, ...(q.data ?? []).map((e) => e.files));
  return (
    <Panel title="Topic explorer" icon={Sparkles} tone="violet" className="col-span-12" action={<Segmented label="Kind of subject" value={kind} onChange={(k) => { setKind(k); setId(null); }} options={KINDS.map(([value, label]) => ({ value, label }))} />}>
      {q.error ? <Failed error={q.error} retry={q.refetch} /> : !q.data ? <Rows n={4} h={30} /> : !q.data.length ? <p className="muted py-4">Nothing of this kind was found in your files.</p> : (
        <div className="mt-1.5 grid grid-cols-[230px_1fr] gap-3 max-md:grid-cols-1">
          <ul role="listbox" aria-label="Subjects" className="max-h-[264px] overflow-y-auto border-r border-line pr-2 max-md:max-h-40 max-md:border-r-0">{q.data.map((e) => <li key={e.id} role="option" aria-selected={e.id === cur}><button onClick={() => setId(e.id)} className={`relative flex w-full items-center gap-2 overflow-hidden rounded-md px-2 py-1 text-left ${e.id === cur ? "bg-violet-soft font-medium" : "row-hover"}`}><Dot type={e.type} size={8} /><span className="min-w-0 flex-1 truncate">{e.name}</span><span className="h-1 rounded-full bg-violet/60" style={{ width: 4 + (30 * e.files) / max }} /><span className="faint tnum w-4 text-right text-xs">{e.files}</span></button></li>)}</ul>
          <AnimatePresence mode="wait" initial={false}>{n && n.id === cur ? <motion.div key={n.id} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.06 } }} transition={{ duration: 0.18, ease: EASE }} className="min-w-0">
            <div className="mb-2 flex flex-wrap items-center gap-1.5"><h3 className="mr-1 text-[15px] font-semibold">{n.name}</h3><span className="faint text-xs">{TYPES[n.type].one} in {count(n.file_count, "file")}</span><span className="ml-auto flex flex-wrap gap-1.5"><button className="btn" onClick={() => go(`/graph?node=${n.id}`)}><Waypoints size={14} />In the graph</button><button className="btn" onClick={() => go(`/?f=${encodeURIComponent(JSON.stringify({ file_ids: files.map((l) => l.source_file_id) }))}`)}><Search size={14} />Show files</button><button className="btn" onClick={() => go(`/ask?files=${files.slice(0, 60).map((l) => l.source_file_id).join(",")}`)}><MessageCircleQuestion size={14} />Ask</button>{(n.type === "topic" || n.type === "project") && <button className="btn" onClick={() => setFocus({ kind: n.type as "topic", id: n.id, name: n.name })}>Focus on it</button>}</span></div>
            <ul className="grid max-h-[190px] grid-cols-[repeat(auto-fill,minmax(270px,1fr))] gap-1.5 overflow-y-auto">{files.slice(0, 24).map((l) => <li key={l.edge_id}><button className="row-hover flex h-full w-full gap-2.5 rounded-lg border border-line p-2 text-left" onClick={() => openPreview({ fileId: l.source_file_id, query: n.name, passage: l.chunk_id ? { chunk_id: l.chunk_id, page: l.page, line: l.line } : undefined, siblings: files.map((f) => f.source_file_id) })}><FileThumb rich file={{ file_id: l.source_file_id, name: l.source_name, category: l.source_category, ext: l.source_ext }} className="h-[62px] w-[58px] shrink-0 rounded-md ring-1 ring-line" /><span className="min-w-0 flex-1"><span className="block truncate font-medium">{l.source_name}</span>{l.evidence && <span className="muted line-clamp-2 text-[12px]">{l.chunk_id ? `“${l.evidence}”` : l.evidence}</span>}<span className="faint text-[11.5px]">{where({ page: l.page, line: l.page ? null : l.line })}</span></span></button></li>)}</ul>
            {n.similar.length > 0 && <div className="mt-2 flex flex-wrap items-center gap-1.5"><span className="faint text-xs">Goes with</span>{n.similar.slice(0, 10).map((s) => <button key={s.id} className="chip !h-6" onClick={() => { const k = KINDS.find(([t]) => t.split(",").includes(s.type)); if (k) setKind(k[0]); setId(s.id); }}>{s.name}<span className="faint tnum">{s.shared_files}</span></button>)}</div>}
          </motion.div> : <Rows n={3} h={40} />}</AnimatePresence>
        </div>)}
    </Panel>
  );
}

function Clusters() {
  const q = useScoped<Cluster[]>(["clusters"], "/discover/clusters", { keep: true });
  const { openPreview, collect } = useUI();
  const go = useNavigate();
  const [tab, setTab] = useState<"all" | "text" | "image">("all");
  const list = q.data?.filter((c) => tab === "all" || c.kind === tab) ?? [];
  useEffect(() => { if (tab !== "all" && q.data && !q.data.some((c) => c.kind === tab)) setTab("all"); }, [q.data, tab]);
  return (
    <Panel title="Groups that belong together" icon={Boxes} tone="violet" className="col-span-12" action={<Segmented label="Kind of group" value={tab} onChange={setTab} options={[{ value: "all", label: "All" }, { value: "text", label: "By text" }, { value: "image", label: "By picture" }]} />}>
      {q.error ? <Failed error={q.error} retry={q.refetch} /> : !q.data ? <Rows n={2} h={90} /> : !list.length ? <p className="muted py-3">No group stands out. Groups form when at least three files are clearly close in content.</p> : (
        <ul className="mt-1.5 grid grid-cols-[repeat(auto-fill,minmax(236px,1fr))] gap-2">{list.map((c, i) => (
          <motion.li key={c.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2, delay: Math.min(i, 9) * 0.025, ease: EASE }} className="rounded-lg border border-line bg-raised/50 p-2 transition-colors hover:border-line-strong">
            <div className="grid h-[84px] grid-cols-3 grid-rows-2 gap-1">{c.files.slice(0, 5).map((f, k) => <button key={f.file_id} aria-label={`Preview ${f.name}`} title={f.name} onClick={() => openPreview({ fileId: f.file_id, siblings: c.file_ids })} className={k === 0 ? "row-span-2" : ""}><FileThumb rich={k === 0} file={f} className="h-full w-full rounded-md transition-[filter] hover:brightness-110" /></button>)}</div>
            <div className="mt-1.5 flex items-center gap-1"><div className="min-w-0 flex-1"><h3 className="truncate leading-tight font-semibold">{c.name}</h3><p className="faint text-[11.5px]">{count(c.total, c.kind === "image" ? "picture" : "file")}</p></div><IconButton label="Make a collection of these" className="!h-7 !w-7" onClick={() => collect(c.file_ids)}><FolderPlus size={14} /></IconButton><IconButton label="Ask about these" className="!h-7 !w-7" onClick={() => go(`/ask?files=${c.file_ids.slice(0, 60).join(",")}`)}><MessageCircleQuestion size={14} /></IconButton><IconButton label="Show these files" className="!h-7 !w-7" onClick={() => go(`/?f=${encodeURIComponent(JSON.stringify({ file_ids: c.file_ids }))}`)}><Search size={14} /></IconButton></div>
          </motion.li>))}</ul>)}
    </Panel>
  );
}
