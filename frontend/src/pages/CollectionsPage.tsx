import { useQueryClient } from "@tanstack/react-query";
import { ArrowDownWideNarrow, Check, ChevronDown, Combine, Copy as CopyIcon, Download, FolderPlus, Globe, Grid2x2, List, MessageCircleQuestion, MoreHorizontal, Pencil, Plus, RefreshCw, Scissors, Search, Sparkles, Star, Trash2, Waypoints, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useFileActions } from "@/components/actions";
import { CategoryIcon, Confirm, Dialog, EASE, Empty, Failed, FileThumb, IconButton, Menu, MenuItem, MenuLabel, Panel, Rows, Segmented } from "@/components/ui";
import { api } from "@/lib/api";
import { ago, bytes, CATEGORY, count, date, parent } from "@/lib/format";
import { useCrumb, useGet, useSettings } from "@/lib/hooks";
import { DRAG, dragFiles } from "@/lib/drag";
import { ExportDialog, type ExportRequest } from "@/components/ExportDialog";
import { PageActions } from "@/components/Shell";
import { KeptPages, Topics } from "@/components/WebKept";
import { cleanWeb, webLink, type Scope, type WebOptions } from "@/lib/web";
import { searchLink } from "./SearchPage";
import { problem, toast, useUI } from "@/lib/store";
import type { Category, CollectionDetail, CollectionItem, CollectionSuggestion, FileCard, Filters } from "@/lib/types";


export default function CollectionsPage() {
  const { id } = useParams();
  return id ? <Detail id={Number(id)} /> : <Overview />;
}

function useRefresh() {
  const qc = useQueryClient();
  return () => ["collections", "collection", "suggestions", "tidy", "file"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
}

type Order = "recent" | "name" | "size";
function Overview() {
  const [sp, setSp] = useSearchParams();
  const view = sp.get("view") ?? "all";
  const [q, setQ] = useState("");
  const [order, setOrder] = useState<Order>("recent");
  const [kind, setKind] = useState<Category | null>(null);
  const [starred, setStarred] = useState(false);
  const [grid, setGrid] = useState<"visual" | "compact">("visual");
  const [creating, setCreating] = useState(false);
  const [merging, setMerging] = useState<number[] | null>(null);
  const { data, error, refetch } = useGet<CollectionItem[]>(["collections"], "/collections");
  const { data: sug } = useGet<CollectionSuggestion[]>(["suggestions"], "/collections/suggestions");
  const refresh = useRefresh();
  const list = useMemo(() => (data ?? []).filter((c) => (!starred || c.favourite) && (!kind || c.categories[kind]) && `${c.name} ${c.description} ${c.tags.join(" ")} ${c.topics.join(" ")}`.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => (order === "name" ? a.name.localeCompare(b.name) : order === "size" ? b.files - a.files : Number(b.favourite) - Number(a.favourite) || b.updated_at - a.updated_at)), [data, q, order, kind, starred]);
  const kinds = useMemo(() => [...new Set((data ?? []).flatMap((c) => Object.keys(c.categories)))] as Category[], [data]);
  const merge = async () => { try { const [to, ...from] = merging!; await api.post(`/collections/${to}/merge`, { source_ids: from }); toast("Collections merged. The files themselves were not touched."); setMerging(null); refresh(); } catch (e) { problem(e); } };
  const narrowed = !!q || !!kind || starred;
  return (
    <div className="page">
      <PageActions>{view === "all" && <button className="btn btn-primary" aria-label="New collection" onClick={() => setCreating(true)}><Plus size={14} /><span className="max-lg:hidden">New collection</span><span className="lg:hidden">New</span></button>}</PageActions>
      <div className="mb-2.5 flex flex-wrap items-center gap-1.5">
        <Segmented label="Show" value={view} onChange={(v) => setSp(v === "all" ? {} : { view: v })} options={[{ value: "all", label: "Collections" }, { value: "favourites", label: "Favourite files" }, { value: "pages", label: "Saved pages" }, { value: "saved", label: "Saved searches" }, { value: "topics", label: "Watched topics" }, { value: "tidy", label: "Tidy up" }]} />
        {view === "all" && !!data?.length && <>
          <span className="relative max-sm:flex-1"><Search size={14} className="absolute top-1/2 left-2.5 -translate-y-1/2 text-ink-3" /><input className="field w-48 !pl-8 max-sm:w-full" aria-label="Find a collection" placeholder="Name, topic or tag" value={q} onChange={(e) => setQ(e.target.value)} /></span>
          <button className="btn" aria-pressed={starred} onClick={() => setStarred(!starred)}><Star size={14} className={starred ? "fill-warn text-warn" : ""} />Favourites</button>
          <Menu label="Contains" trigger={({ props }) => <button className={`btn ${kind ? "btn-on" : ""}`} {...props}>{kind ? CATEGORY[kind].many : "Any type"}<ChevronDown size={13} /></button>}><MenuItem checked={!kind} onSelect={() => setKind(null)}>Any type</MenuItem>{kinds.map((k) => <MenuItem key={k} checked={kind === k} onSelect={() => setKind(k)}>{CATEGORY[k].many}</MenuItem>)}</Menu>
          <Menu label="Order" trigger={({ props }) => <button className="btn" {...props}><ArrowDownWideNarrow size={14} />{{ recent: "Recently changed", name: "Name", size: "Most files" }[order]}</button>}>{(["recent", "name", "size"] as const).map((o) => <MenuItem key={o} checked={order === o} onSelect={() => setOrder(o)}>{{ recent: "Recently changed", name: "Name", size: "Most files" }[o]}</MenuItem>)}</Menu>
          <span className="ml-auto flex gap-1.5">{data.length > 1 && <button className="btn" aria-pressed={!!merging} onClick={() => setMerging(merging ? null : [])}><Combine size={14} />Merge</button>}<Segmented small label="Layout" value={grid} onChange={setGrid} options={[{ value: "visual", label: "Cards", icon: Grid2x2 }, { value: "compact", label: "Compact", icon: List }]} /></span></>}
      </div>
      {view === "favourites" ? <Favourites /> : view === "saved" ? <Saved /> : view === "pages" ? <KeptPages /> : view === "topics" ? <Topics /> : view === "tidy" ? <Tidy /> : error ? <Failed error={error} retry={refetch} /> : !data ? <Rows n={3} h={160} /> : (
        <>
          {!!data.length && (list.length ? <div className={grid === "visual" ? "grid grid-cols-[repeat(auto-fill,minmax(248px,1fr))] gap-2.5" : "panel flex flex-col overflow-hidden"}><AnimatePresence initial={false}>{list.map((c, i) => <Card key={c.id} c={c} i={i} compact={grid === "compact"} chosen={merging ? merging.indexOf(c.id) : null} onChoose={() => setMerging(merging!.includes(c.id) ? merging!.filter((x) => x !== c.id) : [...merging!, c.id])} />)}</AnimatePresence></div>
            : <Empty title="No collection matches" action={<button className="btn" onClick={() => { setQ(""); setKind(null); setStarred(false); }}>Show all</button>} />)}
          {!data.length && <div className="panel mb-2.5 flex flex-wrap items-center gap-4 p-4"><div className="min-w-0 flex-1"><h2 className="text-[15px] font-semibold">Group files that belong together</h2><p className="muted text-[13px]">Collections only exist in MindSearch. Your folders stay exactly as they are. {sug?.length ? "Accept a suggestion below, or start one yourself." : "Start one, then add files from any search result."}</p></div><button className="btn btn-primary" onClick={() => setCreating(true)}><Plus size={14} />Start a collection</button></div>}
          {!!sug?.length && !narrowed && <Suggestions list={sug} />}
        </>
      )}
      <Create open={creating} onClose={() => setCreating(false)} />
      <AnimatePresence>{merging && <motion.div initial={{ y: 60, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 60, opacity: 0 }} transition={{ duration: 0.2, ease: EASE }} className="glass fixed bottom-5 left-1/2 z-30 flex w-max max-w-[94vw] -translate-x-1/2 items-center gap-3 rounded-2xl border border-line py-2 pr-2 pl-4 shadow-pop max-md:bottom-16"><span className="text-[13px]">{merging.length < 2 ? "Choose two or more collections. The first one keeps its name." : `Merge ${merging.length} into “${data?.find((c) => c.id === merging[0])?.name}”`}</span><button className="btn" onClick={() => setMerging(null)}>Cancel</button><button className="btn btn-primary" disabled={merging.length < 2} onClick={merge}>Merge</button></motion.div>}</AnimatePresence>
    </div>
  );
}

const held = (c: CollectionItem) => [(c.files > 0 || !c.pages) && count(c.files, "file"), !!c.pages && count(c.pages, "web page")].filter(Boolean).join(", ");

function Covers({ covers, className }: { covers: CollectionItem["covers"]; className: string }) {
  if (!covers.length) return <div className={`grid place-items-center bg-sunken text-[13px] text-ink-3 ${className}`}>Drop files here</div>;
  const [a, ...rest] = covers;
  return <div className={`flex gap-[2px] bg-sunken ${className}`}><FileThumb rich file={a} className="h-full flex-[2]" />{rest.length > 0 && <div className="flex flex-1 flex-col gap-[2px]">{rest.slice(0, 3).map((f) => <FileThumb key={f.file_id} file={f} className="min-h-0 w-full flex-1" />)}</div>}</div>;
}

export function useDropFiles(id: number, name: string) {
  const [over, setOver] = useState(false);
  const refresh = useRefresh();
  return { over, props: {
    onDragOver: (e: React.DragEvent) => { if (e.dataTransfer.types.includes(DRAG)) { e.preventDefault(); setOver(true); } }, onDragLeave: () => setOver(false),
    onDrop: async (e: React.DragEvent) => { e.preventDefault(); setOver(false); const ids: number[] = JSON.parse(e.dataTransfer.getData(DRAG) || "[]"); if (!ids.length) return; try { const r = await api.post<{ added: number }>(`/collections/${id}/files`, { file_ids: ids }); toast(r.added ? `Added ${count(r.added, "file")} to ${name}` : `Already in ${name}`); refresh(); } catch (x) { problem(x); } },
  } };
}

function Card({ c, i, compact, chosen, onChoose }: { c: CollectionItem; i: number; compact: boolean; chosen: number | null; onChoose: () => void }) {
  const go = useNavigate();
  const drop = useDropFiles(c.id, c.name);
  const refresh = useRefresh();
  const [edit, setEdit] = useState(false);
  const [del, setDel] = useState(false);
  const click = () => (chosen === null ? go(`/collections/${c.id}`) : onChoose());
  const star = async () => { try { await api.patch(`/collections/${c.id}`, { favourite: !c.favourite }); refresh(); } catch (e) { problem(e); } };
  const cats = Object.entries(c.categories).sort((a, b) => b[1] - a[1]) as [Category, number][];
  const kinds = cats.map(([k, n]) => `${n} ${(n === 1 ? CATEGORY[k]?.one : CATEGORY[k]?.many)?.toLowerCase()}`).join(", ");
  const mark = chosen !== null && <span className={`tnum grid h-6 w-6 shrink-0 place-items-center rounded-full border text-xs font-semibold ${chosen >= 0 ? "border-cyan bg-cyan text-bg" : "border-line-strong bg-surface"}`}>{chosen >= 0 ? chosen + 1 : ""}</span>;
  const tools = chosen === null && <span className="flex shrink-0"><IconButton label={c.favourite ? `Remove ${c.name} from favourites` : `Add ${c.name} to favourites`} aria-pressed={c.favourite} className="!h-7 !w-7 !bg-transparent" onClick={star}><Star size={14} className={c.favourite ? "fill-warn text-warn" : ""} /></IconButton>
    <Menu align="right" label={`Actions for ${c.name}`} trigger={({ props }) => <button className="btn btn-quiet btn-icon !h-7 !w-7" aria-label={`Actions for ${c.name}`} {...props}><MoreHorizontal size={15} /></button>}><MenuItem icon={Search} onSelect={() => go(`/?f=${encodeURIComponent(JSON.stringify({ collection_id: c.id }))}`)}>Search inside</MenuItem><MenuItem icon={MessageCircleQuestion} onSelect={() => go(`/ask?collection=${c.id}`)}>Ask about it</MenuItem><MenuItem icon={Pencil} onSelect={() => setEdit(true)}>Rename or edit</MenuItem><MenuItem icon={Trash2} danger onSelect={() => setDel(true)}>Delete collection</MenuItem></Menu></span>;
  const dialogs = <><Create open={edit} onClose={() => setEdit(false)} edit={c} /><Remove c={c} open={del} onClose={() => setDel(false)} onDone={refresh} /></>;
  if (compact) return <div {...drop.props} className={`row-hover flex items-center gap-3 border-b border-line px-2.5 py-1.5 last:border-0 ${drop.over ? "bg-cyan-soft" : ""}`}>{mark}<button onClick={click} className="flex min-w-0 flex-1 items-center gap-3 text-left"><span className="flex w-24 shrink-0 gap-1">{c.covers.slice(0, 3).map((f) => <FileThumb key={f.file_id} file={f} className="h-7 w-7 rounded" />)}</span><span className="min-w-0 flex-1"><span className="block truncate font-semibold">{c.name}</span><span className="faint block truncate text-xs">{c.topics.join(", ") || kinds}</span></span><span className="faint tnum text-xs">{held(c)}</span><span className="faint w-24 text-right text-xs max-sm:hidden">{ago(c.updated_at)}</span></button>{tools}{dialogs}</div>;
  return (
    <motion.article layout="position" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.97 }} transition={{ duration: 0.2, delay: Math.min(i, 9) * 0.02, ease: EASE }} {...(drop.props as object)} className={`panel panel-hover group flex flex-col overflow-hidden ${drop.over ? "!border-cyan ring-4 ring-cyan/20" : ""} ${chosen !== null && chosen >= 0 ? "!border-cyan" : ""}`}>
      <button onClick={click} aria-label={c.name} className="relative block w-full overflow-hidden"><Covers covers={c.covers} className="h-[118px] transition-transform duration-300 ease-out group-hover:scale-[1.025]" />{mark && <span className="absolute top-2 left-2">{mark}</span>}<span className="tnum absolute right-2 bottom-2 rounded-md bg-black/65 px-1.5 py-0.5 text-[11.5px] font-medium text-white">{held(c)}</span></button>
      <div className="flex gap-[1px]" aria-hidden>{cats.map(([k, n]) => <span key={k} className="h-[3px]" style={{ flex: n, background: `var(--c-${k})` }} />)}</div>
      <div className="flex flex-1 flex-col px-3 pt-2 pb-2.5"><div className="flex items-center gap-1"><button className="min-w-0 flex-1 truncate text-left text-[14px] font-semibold hover:underline" onClick={click}>{c.name}</button>{tools}</div><p className="faint truncate text-xs">{[kinds || "Empty", ago(c.updated_at)].join(", ")}</p>{c.topics.length > 0 && <p className="muted mt-1.5 line-clamp-1 text-[12.5px]">{c.topics.join(", ")}</p>}</div>
      {dialogs}
    </motion.article>
  );
}

function Remove({ c, open, onClose, onDone }: { c: { id: number; name: string }; open: boolean; onClose: () => void; onDone: () => void }) {
  return <Confirm open={open} onClose={onClose} title={`Delete “${c.name}”?`} body="Only the grouping is deleted. Every file stays in your library and on disk." action="Delete collection" onConfirm={async () => { try { await api.del(`/collections/${c.id}`); toast("Collection deleted. No file was touched."); onClose(); onDone(); } catch (e) { problem(e); } }} />;
}

function Suggestions({ list }: { list: CollectionSuggestion[] }) {
  const refresh = useRefresh();
  const [busy, setBusy] = useState(false);
  const again = async () => { setBusy(true); try { const r = await api.post<{ count: number }>("/collections/suggestions/refresh"); toast(r.count ? `${count(r.count, "suggestion")} found` : "No groups stand out right now"); refresh(); } catch (e) { problem(e); } finally { setBusy(false); } };
  return (
    <section className="mt-3.5" aria-label="Suggestions">
      <div className="mb-1.5 flex items-center gap-2"><Sparkles size={16} className="text-violet" /><h2 className="h2">Suggested from what your files contain</h2><IconButton label="Look again" disabled={busy} onClick={again}><RefreshCw size={14} className={busy ? "animate-spin" : ""} /></IconButton></div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(290px,1fr))] gap-2.5"><AnimatePresence>{list.map((s) => <SuggestionCard key={s.id} s={s} onDone={refresh} />)}</AnimatePresence></div>
    </section>
  );
}

function SuggestionCard({ s, onDone }: { s: CollectionSuggestion; onDone: () => void }) {
  const [name, setName] = useState(s.name);
  const [out, setOut] = useState<number[]>([]);
  const [all, setAll] = useState(false);
  const { openPreview } = useUI();
  const decide = async (accept: boolean) => { try { await api.post(`/collections/suggestions/${s.id}`, { accept, name, file_ids: s.files.filter((f) => !out.includes(f.file_id)).map((f) => f.file_id) }); toast(accept ? (s.kind === "new" ? `Created ${name}` : `Added to ${s.name}`) : "Dismissed. It will not be suggested again."); onDone(); } catch (e) { problem(e); } };
  const shared = s.evidence.shared.slice(0, 4).map((x) => x.name).join(", ");
  const shown = all ? s.files : s.files.slice(0, 3);
  return (
    <motion.article layout exit={{ opacity: 0, scale: 0.97 }} transition={{ duration: 0.2, ease: EASE }} className="flex flex-col rounded-xl border border-dashed border-violet/40 bg-violet-soft/25 p-3">
      <div className="mb-2 flex h-14 gap-1 overflow-hidden rounded-md">{s.files.slice(0, 5).map((f) => <FileThumb key={f.file_id} file={f} className="h-full min-w-0 flex-1" />)}</div>
      {s.kind === "new" ? <input aria-label="Collection name" className="-ml-1.5 rounded-md bg-transparent px-1.5 py-0.5 text-[15px] font-semibold outline-none hover:bg-ink/5 focus:bg-ink/5" value={name} onChange={(e) => setName(e.target.value)} /> : <h3 className="text-[15px] font-semibold">Add to {s.name}?</h3>}
      <p className="muted mt-1 text-[13px]">{s.evidence.space === "image" ? "These pictures look alike" : s.kind === "new" ? "Close in content" : "Close to what is already there"}{shared && `. In common: ${shared}`}. <span className="faint tnum" title="Cosine similarity">Similarity {(s.evidence.cohesion ?? s.evidence.similarity ?? s.score).toFixed(2)}</span></p>
      <ul className="mt-2 flex-1">{shown.map((f) => <li key={f.file_id} className="flex items-center gap-2 py-0.5 text-[13px]">{s.kind === "new" && <input type="checkbox" className="accent-(--cyan)" aria-label={`Include ${f.name}`} checked={!out.includes(f.file_id)} onChange={() => setOut(out.includes(f.file_id) ? out.filter((x) => x !== f.file_id) : [...out, f.file_id])} />}<CategoryIcon category={f.category} size={14} /><button className="min-w-0 flex-1 truncate text-left hover:underline" onClick={() => openPreview({ fileId: f.file_id })}>{f.name}</button></li>)}{s.files.length > 3 && <li><button className="link text-xs" onClick={() => setAll(!all)}>{all ? "Show fewer" : `${s.files.length - 3} more`}</button></li>}</ul>
      <div className="mt-3 flex gap-1.5"><button className="btn" disabled={!name.trim() || out.length === s.files.length} onClick={() => decide(true)}><Check size={14} />{s.kind === "new" ? "Create collection" : "Add file"}</button><button className="btn btn-quiet" onClick={() => decide(false)}>Dismiss</button></div>
    </motion.article>
  );
}

function Create({ open, onClose, edit }: { open: boolean; onClose: () => void; edit?: Pick<CollectionItem, "id" | "name" | "description" | "tags"> }) {
  const [v, set] = useState({ name: "", description: "", tags: "" });
  const go = useNavigate();
  const refresh = useRefresh();
  useEffect(() => { if (open) set({ name: edit?.name ?? "", description: edit?.description ?? "", tags: edit?.tags.join(", ") ?? "" }); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    const body = { name: v.name.trim(), description: v.description, tags: v.tags.split(",").map((t) => t.trim()).filter(Boolean) };
    try { if (edit) await api.patch(`/collections/${edit.id}`, body); else { const r = await api.post<{ id: number }>("/collections", body); go(`/collections/${r.id}`); } toast(edit ? "Changes saved" : "Collection created"); refresh(); onClose(); } catch (e) { problem(e); }
  };
  return (
    <Dialog open={open} onClose={onClose} title={edit ? "Edit collection" : "New collection"} width={440} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={!v.name.trim()} onClick={save}>{edit ? "Save changes" : "Create collection"}</button></>}>
      <div className="flex flex-col gap-3 text-[13px]"><label>Name<input data-autofocus className="field mt-1 w-full" value={v.name} maxLength={120} onChange={(e) => set({ ...v, name: e.target.value })} onKeyDown={(e) => e.key === "Enter" && v.name.trim() && save()} /></label><label>Description<textarea className="field mt-1 !h-20 w-full py-2" value={v.description} onChange={(e) => set({ ...v, description: e.target.value })} /></label><label>Tags, separated by commas<input className="field mt-1 w-full" value={v.tags} onChange={(e) => set({ ...v, tags: e.target.value })} /></label></div>
    </Dialog>
  );
}

function Detail({ id }: { id: number }) {
  const { data: c, error } = useGet<CollectionDetail>(["collection", id], `/collections/${id}`, { keep: true });
  const { data: others } = useGet<CollectionItem[]>(["collections"], "/collections");
  const settings = useSettings();
  const go = useNavigate();
  const refresh = useRefresh();
  const { openPreview, setFocus } = useUI();
  const [only, setOnly] = useState<Category | null>(null);
  const [look, setLook] = useState<"cards" | "list">("cards");
  const [picked, setPicked] = useState<number[]>([]);
  const [q, setQ] = useState("");
  const [edit, setEdit] = useState(false);
  const [del, setDel] = useState(false);
  const [plan, setPlan] = useState<{ groups: { name: string; files: number[] }[]; separation: number | null } | null>(null);
  const [writing, setWriting] = useState(false);
  const [exportReq, setExportReq] = useState<ExportRequest | null>(null);
  const drop = useDropFiles(id, c?.name ?? "this collection");
  useCrumb(c?.name);
  useEffect(() => { setPicked([]); setOnly(null); }, [id]);
  if (error) return <Empty title="This collection no longer exists" action={<button className="btn" onClick={() => go("/collections")}>All collections</button>} />;
  if (!c) return <div className="page"><Rows /></div>;
  const ins = c.insights;
  const research = () => go(webLink([c.name, ...ins.topics.slice(0, 2).map((t) => t.name).filter((t) => !c.name.toLowerCase().includes(t.toLowerCase()))].join(" "), {}));
  const files = c.files.filter((f) => (!only || f.category === only) && f.name.toLowerCase().includes(q.trim().toLowerCase()));
  const act = async (f: () => Promise<unknown>, msg?: string) => { try { await f(); if (msg) toast(msg); refresh(); } catch (e) { problem(e); } };
  const remove = (ids: number[]) => act(() => api.post(`/collections/${id}/files/remove`, { file_ids: ids }), `${count(ids.length, "file")} removed from the collection. Nothing was deleted from disk.`).then(() => setPicked([]));
  const total = Object.values(ins.categories).reduce((a, b) => a + b, 0);
  const cats = Object.entries(ins.categories).sort((a, b) => b[1] - a[1]) as [Category, number][];
  const open = (f: { file_id: number }) => openPreview({ fileId: f.file_id, siblings: files.map((x) => x.file_id) });
  const pick = (f: number) => setPicked(picked.includes(f) ? picked.filter((x) => x !== f) : [...picked, f]);
  return (
    <div className="page grid grid-cols-[minmax(0,1fr)_300px] gap-2.5 max-lg:grid-cols-1" {...drop.props}>
      <PageActions><button className="btn max-sm:hidden" onClick={() => go(`/?f=${encodeURIComponent(JSON.stringify({ collection_id: id }))}`)}><Search size={14} />Search inside</button><button className="btn max-sm:hidden" onClick={() => go(`/ask?collection=${id}`)}><MessageCircleQuestion size={14} />Ask</button><button className="btn max-xl:hidden" title="Search the web for what this collection is about" onClick={research}><Globe size={14} />Research</button>
        <IconButton label={c.favourite ? "Remove from favourites" : "Add to favourites"} aria-pressed={c.favourite} onClick={() => act(() => api.patch(`/collections/${id}`, { favourite: !c.favourite }))}><Star size={16} className={c.favourite ? "fill-warn text-warn" : ""} /></IconButton>
        <Menu align="right" label="Collection" trigger={({ props }) => <button className="btn btn-quiet btn-icon" aria-label="More" {...props}><MoreHorizontal size={16} /></button>}><MenuItem icon={Download} disabled={!c.files.length} onSelect={() => setExportReq({
          title: `Export “${c.name}”`,
          defaultName: `collection-${c.name}`,
          kind: "rows",
          formats: ["csv", "json", "md", "pdf"],
          params: {
            title: `Collection: ${c.name}`,
            columns: ["file_id", "name", "category", "ext", "size", "modified", "path", "fit"],
            rows: c.files.map((f) => ({
              file_id: f.file_id, name: f.name, category: f.category, ext: f.ext, size: f.size,
              modified: date(f.modified), path: f.path, fit: f.fit ?? "",
            })),
          },
        })}>Export collection…</MenuItem><MenuItem icon={Globe} onSelect={research}>Research on the web</MenuItem><MenuItem icon={Waypoints} onSelect={() => { setFocus({ kind: "collection", id, name: c.name }); go("/graph"); }}>Focus and map</MenuItem><MenuItem icon={Pencil} onSelect={() => setEdit(true)}>Edit name and tags</MenuItem><MenuItem icon={Scissors} disabled={c.files.length < 3} onSelect={() => api.get<typeof plan>(`/collections/${id}/split`).then(setPlan).catch(problem)}>Split in two</MenuItem><MenuItem icon={Trash2} danger onSelect={() => setDel(true)}>Delete collection</MenuItem></Menu></PageActions>
      <div className="flex min-w-0 flex-col gap-2.5">
      <section className={`panel min-w-0 transition-shadow ${drop.over ? "!border-cyan ring-4 ring-cyan/20" : ""}`}>
        {(c.description || c.tags.length > 0) && <div className="border-b border-line px-3 py-2.5">{c.description && <p className="muted max-w-[80ch]">{c.description}</p>}{c.tags.length > 0 && <p className="mt-1.5 flex gap-1.5">{c.tags.map((t) => <span key={t} className="chip !h-6">{t}</span>)}</p>}</div>}
        <div className="flex flex-wrap items-center gap-1.5 px-3 py-2"><h2 className="h2 mr-1">{count(c.files.length, "file")}</h2>
          {cats.length > 1 && cats.map(([k, n]) => <button key={k} className="chip !h-6" aria-pressed={only === k} onClick={() => setOnly(only === k ? null : k)}><CategoryIcon category={k} size={13} />{CATEGORY[k].many}<span className="faint tnum">{n}</span></button>)}
          <input className="field ml-auto !h-7 w-40" aria-label="Filter files" placeholder="Filter by name" value={q} onChange={(e) => setQ(e.target.value)} /><Segmented small label="Layout" value={look} onChange={setLook} options={[{ value: "cards", label: "Cards", icon: Grid2x2 }, { value: "list", label: "List", icon: List }]} /></div>
        <AnimatePresence initial={false}>{picked.length > 0 && <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.18, ease: EASE }} className="overflow-hidden"><div className="flex flex-wrap items-center gap-1.5 bg-cyan-soft/50 px-3 py-1.5"><span className="mr-1 font-medium">{count(picked.length, "file")} selected</span><Menu width={240} label="Move" trigger={({ props }) => <button className="btn !h-7" {...props}><FolderPlus size={14} />Also add to</button>}>{others?.filter((o) => o.id !== id).map((o) => <MenuItem key={o.id} onSelect={() => act(() => api.post(`/collections/${o.id}/files`, { file_ids: picked }), `Added to ${o.name}`)}>{o.name}</MenuItem>)}{others?.length === 1 && <MenuLabel>No other collections yet</MenuLabel>}</Menu><button className="btn !h-7" onClick={() => remove(picked)}><X size={14} />Remove {picked.length}</button><button className="btn btn-quiet !h-7" onClick={() => setPicked([])}>Clear</button></div></motion.div>}</AnimatePresence>
        {!c.files.length ? <Empty title="Nothing in here yet" action={<button className="btn" onClick={() => go("/")}><Search size={14} />Find files to add</button>}>Use “Add to collection” on any file or web page, or drag files onto a collection.</Empty> : !files.length ? <Empty title="No file matches" action={<button className="btn" onClick={() => { setQ(""); setOnly(null); }}>Show all</button>} />
          : look === "cards" ? <ul className="grid grid-cols-[repeat(auto-fill,minmax(158px,1fr))] gap-2 px-3 pt-1 pb-3">{files.map((f) => <li key={f.file_id} draggable onDragStart={(e) => dragFiles(e, f.file_id, picked)} className={`group relative min-w-0 rounded-lg border p-1.5 transition-colors ${picked.includes(f.file_id) ? "border-cyan bg-cyan-soft/40" : "border-line hover:border-line-strong"}`}>
            <button className="block w-full text-left" onClick={() => open(f)}><FileThumb rich file={f} className="h-[96px] w-full rounded-md" /><span className="mt-1.5 block truncate text-[12.5px] font-medium">{f.name}</span><span className="faint block truncate text-[11.5px]">{date(f.modified)}</span></button>
            <label className={`absolute top-2.5 left-2.5 grid h-6 w-6 cursor-pointer place-items-center rounded-md bg-surface/90 transition-opacity ${picked.includes(f.file_id) ? "" : "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"}`}><input type="checkbox" className="accent-(--cyan)" aria-label={`Select ${f.name}`} checked={picked.includes(f.file_id)} onChange={() => pick(f.file_id)} /></label>
            <span className="absolute top-2 right-2 rounded-md bg-surface/90 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100"><IconButton label="Remove from collection" className="!h-6 !w-6" onClick={() => remove([f.file_id])}><X size={13} /></IconButton></span>{ins.outliers.includes(f.file_id) && <span className="block truncate text-[11px] text-warn" title="Little in common with the rest">Little in common</span>}</li>)}</ul>
          : <ul className="border-t border-line">{files.map((f) => (
              <li key={f.file_id} draggable onDragStart={(e) => dragFiles(e, f.file_id, picked)} className={`group flex items-center gap-2.5 border-b border-line py-1 pr-1.5 last:border-0 ${picked.includes(f.file_id) ? "bg-cyan-soft/40" : "row-hover"}`}>
                <input type="checkbox" className="ml-3 accent-(--cyan)" aria-label={`Select ${f.name}`} checked={picked.includes(f.file_id)} onChange={() => pick(f.file_id)} />
                <FileThumb file={f} className="h-9 w-9 shrink-0 rounded-md" /><button className="min-w-0 flex-1 text-left" onClick={() => open(f)}><span className="block truncate font-medium">{f.name}</span><span className="faint block truncate text-xs">{date(f.modified)}, {bytes(f.size)}{f.added_by === "suggestion" ? ", suggested" : ""}</span></button>
                {ins.outliers.includes(f.file_id) && <span className="text-xs text-warn">Little in common with the rest</span>}{f.fit !== null && <span className="faint tnum w-10 text-right text-xs" title="Similarity to the other files here">{f.fit.toFixed(2)}</span>}
                <IconButton label="Remove from collection" onClick={() => remove([f.file_id])}><X size={15} /></IconButton></li>))}</ul>}
      </section>
      <KeptPages collection={{ id, name: c.name }} />
      </div>
      <aside className="flex flex-col gap-2.5 text-[13px]">
        <Panel title="At a glance"><div className="flex h-2 gap-[2px] overflow-hidden rounded-full">{cats.map(([k, n]) => <span key={k} style={{ flex: n, background: `var(--c-${k})` }} />)}</div><ul className="mt-2 flex flex-col gap-0.5">{cats.map(([k, n]) => <li key={k} className="flex items-center gap-2"><CategoryIcon category={k} size={14} /><span className="flex-1">{CATEGORY[k].many}</span><span className="tnum">{n}</span></li>)}{!total && <li className="faint">No files yet</li>}</ul>
          {ins.quality && <p className="muted mt-2">{ins.quality.label}. <span className="faint tnum">Average similarity {ins.quality.cohesion.toFixed(2)} across {count(ins.quality.measured_files, "file")}.</span></p>}</Panel>
        {ins.topics.length > 0 && <Panel title="What it is about"><div className="flex flex-wrap gap-1.5">{ins.topics.map((t) => <button key={t.type + t.name} className="chip" title={`${t.type}, in ${count(t.files, "file")}`} disabled={!t.node_id} onClick={() => go(`/graph?node=${t.node_id}`)}>{t.name}<span className="faint tnum">{t.files}</span></button>)}</div></Panel>}
        <Panel title="Summary">{c.summary ? <><p className="muted">{c.summary}</p><p className="faint mt-1 text-xs">Written by a local language model from the first passage of each file.</p></> : settings?.ollama_model ? <button className="btn" disabled={writing || !c.files.length} onClick={async () => { setWriting(true); await act(() => api.post(`/collections/${id}/summary`)); setWriting(false); }}>{writing ? "Writing…" : "Write a summary"}</button> : <p className="muted">A summary needs a local language model. <button className="link" onClick={() => go("/settings/models")}>Set one up</button></p>}</Panel>
        {ins.related.length > 0 && <Panel title="Related collections"><ul>{ins.related.map((r) => <li key={r.id}><button className="row-hover -mx-1.5 flex w-[calc(100%+12px)] items-center gap-2 rounded-lg px-1.5 py-1 text-left" onClick={() => go(`/collections/${r.id}`)}><span className="flex-1 truncate font-medium">{r.name}</span><span className="faint text-xs">{r.shared_files ? `${count(r.shared_files, "file")} in both` : `similarity ${r.similarity?.toFixed(2)}`}</span></button></li>)}</ul></Panel>}
        {ins.latest.length > 0 && <Panel title="Changed most recently"><ul>{ins.latest.map((f) => <li key={f.file_id} className="flex justify-between gap-3 py-0.5"><button data-file={f.file_id} className="truncate hover:underline" onClick={() => openPreview({ fileId: f.file_id })}>{f.name}</button><span className="faint text-xs whitespace-nowrap">{date(f.modified)}</span></li>)}</ul></Panel>}
      </aside>
      <Create open={edit} onClose={() => setEdit(false)} edit={c} />
      <Remove c={c} open={del} onClose={() => setDel(false)} onDone={() => { refresh(); go("/collections"); }} />
      <Dialog open={!!plan} onClose={() => setPlan(null)} title="Split this collection" width={560} footer={plan?.groups.length ? <><button className="btn" onClick={() => setPlan(null)}>Cancel</button><button className="btn btn-primary" onClick={() => act(() => api.post(`/collections/${id}/split`, { name: plan.groups[1].name, file_ids: plan.groups[1].files }), "Collection split").then(() => setPlan(null))}>Move the second group out</button></> : undefined}>
        {plan?.groups.length ? <><p className="muted mb-3 text-[13px]">These are the two most distinct groups by content.{plan.separation !== null && plan.separation < 0.12 ? " They are not very different, so splitting may not help." : ""}</p><div className="grid gap-4 sm:grid-cols-2">{plan.groups.map((g, i) => <div key={i}>{i ? <input className="field mb-2 w-full" aria-label="Name for the new collection" value={g.name} onChange={(e) => setPlan({ ...plan, groups: [plan.groups[0], { ...g, name: e.target.value }] })} /> : <p className="mb-2 flex h-8 items-center font-semibold">{c.name}</p>}<ul className="text-[13px]">{g.files.map((f) => <li key={f} className="truncate py-0.5">{c.files.find((x) => x.file_id === f)?.name}</li>)}</ul></div>)}</div></> : <p className="muted">There are too few readable documents here to find two groups. Select files and remove them instead.</p>}
      </Dialog>
      <ExportDialog request={exportReq} onClose={() => setExportReq(null)} />
    </div>
  );
}

function FileList({ files, empty }: { files?: FileCard[]; empty: React.ReactNode }) {
  const open = useUI((s) => s.openPreview);
  if (!files) return <Rows />;
  if (!files.length) return <>{empty}</>;
  return <ul className="panel overflow-hidden">{files.map((f) => <li key={f.file_id} draggable onDragStart={(e) => dragFiles(e, f.file_id, [])} className="border-b border-line last:border-0"><button className="row-hover flex w-full items-center gap-3 px-2.5 py-1 text-left" onClick={() => open({ fileId: f.file_id, siblings: files.map((x) => x.file_id) })}><FileThumb file={f} className="h-10 w-10 shrink-0 rounded-md" /><span className="min-w-0 flex-1"><span className="block truncate font-medium">{f.name}</span><span className="faint block truncate text-xs">{parent(f.rel_path ?? f.path)}</span></span><span className="faint text-xs">{date(f.modified)}</span></button></li>)}</ul>;
}
const Favourites = () => { const { data } = useGet<FileCard[]>(["favourites"], "/favourites"); return <FileList files={data} empty={<Empty icon={Star} title="No favourites yet">Mark a file with the star in its preview to keep it here.</Empty>} />; };

function Saved() {
  const { data } = useGet<{ id: number; name: string; query: string; mode: string; filters: Filters; scope?: Scope; web?: WebOptions; created_at: number }[]>(["saved"], "/search/saved");
  const go = useNavigate();
  const qc = useQueryClient();
  if (!data) return <Rows />;
  if (!data.length) return <Empty icon={Search} title="No saved searches">After a search, use the bookmark button to keep it. Saved searches always show current results.</Empty>;
  return <ul className="panel overflow-hidden">{data.map((s) => <li key={s.id} className="row-hover flex items-center border-b border-line pr-1.5 last:border-0"><button className="min-w-0 flex-1 px-3 py-1.5 text-left" onClick={() => go(searchLink(s))}><span className="block font-medium">{s.name}</span><span className="faint text-xs">{{ local: "My files", web: "The web", both: "Files and web" }[s.scope ?? "local"]}, saved {date(s.created_at)}{Object.keys(s.filters).length || Object.keys(cleanWeb(s.web ?? {})).length ? ", with filters" : ""}</span></button><IconButton label="Delete saved search" onClick={async () => { await api.del(`/search/saved/${s.id}`).catch(problem); qc.invalidateQueries({ queryKey: ["saved"] }); }}><Trash2 size={15} /></IconButton></li>)}</ul>;
}

type Dup = FileCard & { distance?: number; width?: number; height?: number };
function Tidy() {
  const { data } = useGet<{ exact: Dup[][]; near: Dup[][]; orphans: FileCard[]; overlaps: { a: { id: number; name: string }; b: { id: number; name: string }; shared_files: number; overlap: number }[] }>(["tidy"], "/collections/maintenance");
  const a = useFileActions();
  const go = useNavigate();
  const { openPreview } = useUI();
  if (!data) return <Rows />;
  const waste = data.exact.reduce((s, g) => s + g[0].size * (g.length - 1), 0);
  const Dups = ({ g }: { g: Dup[] }) => <div className="border-b border-line py-2">{g.map((f) => <div key={f.file_id} className="row-hover flex items-center gap-3 rounded-lg px-2 py-1"><FileThumb file={f} className="h-9 w-9 rounded-md" /><button className="min-w-0 flex-1 text-left" onClick={() => openPreview({ fileId: f.file_id, siblings: g.map((x) => x.file_id) })}><span className="block truncate font-medium">{f.name}</span><span className="faint block truncate text-xs">{f.path}</span></button><span className="faint tnum text-xs whitespace-nowrap">{f.width ? `${f.width} × ${f.height}, ` : ""}{bytes(f.size)}</span><IconButton label="Copy path" onClick={() => a.copyPath(f.path)}><CopyIcon size={14} /></IconButton></div>)}</div>;
  return (
    <div className="grid items-start gap-2.5 lg:grid-cols-2">
      <section className="panel p-3"><h2 className="h2">Identical files</h2><p className="muted mb-2 text-[13px]">{data.exact.length ? `The same bytes stored more than once. Extra copies use ${bytes(waste)}. MindSearch never deletes files; copy a path to deal with one yourself.` : "Every file in your library is stored once."}</p>{data.exact.map((g) => <Dups key={g[0].file_id} g={g} />)}</section>
      <section className="panel p-3"><h2 className="h2">Pictures that are nearly the same</h2><p className="muted mb-2 text-[13px]">{data.near.length ? "Resized or recompressed versions of one picture." : "No near-duplicates found."}</p>{data.near.map((g) => <Dups key={g[0].file_id} g={g} />)}</section>
      <section className="panel p-3"><h2 className="h2">Collections that overlap</h2>{data.overlaps.length ? <ul className="mt-2">{data.overlaps.map((o) => <li key={`${o.a.id}-${o.b.id}`} className="flex items-center gap-2 border-b border-line py-2 text-[13px]"><span className="flex-1"><button className="font-medium hover:underline" onClick={() => go(`/collections/${o.a.id}`)}>{o.a.name}</button> and <button className="font-medium hover:underline" onClick={() => go(`/collections/${o.b.id}`)}>{o.b.name}</button></span><span className="faint">{count(o.shared_files, "file")} in both</span></li>)}</ul> : <p className="muted text-[13px]">No two collections hold mostly the same files.</p>}</section>
      <section className="panel p-3"><h2 className="h2">In no collection</h2><p className="muted mb-2 text-[13px]">{data.orphans.length ? `${count(data.orphans.length, "file")} without a collection or a suggestion. That is fine; not everything needs one.` : "Every file is in a collection or a suggestion."}</p><div className="max-h-[420px] overflow-auto"><FileList files={data.orphans.slice(0, 60)} empty={null} /></div></section>
    </div>
  );
}
