import { useQueryClient } from "@tanstack/react-query";
import { CalendarDays, ChevronDown, ChevronRight, Download, Eye, Globe, Library, MessageCircleQuestion, Pencil, Play, Repeat2, Search, Trash2, X, type LucideIcon } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ExportDialog, type ExportRequest } from "@/components/ExportDialog";
import { PageActions } from "@/components/Shell";
import { CategoryIcon, Confirm, EASE, Empty, Failed, FileThumb, IconButton, Menu, MenuItem, Rows } from "@/components/ui";
import { api } from "@/lib/api";
import { CATEGORIES, CATEGORY, count, date, dateTime, duration, time } from "@/lib/format";
import { useDebounced, useGet, useScoped, useSize } from "@/lib/hooks";
import { focusFrom, problem, toast, useUI } from "@/lib/store";
import type { ActivityData, ActivityItem, HistoryItem } from "@/lib/types";
import { usePages } from "@/lib/web";
import { searchLink } from "./SearchPage";
import { EVENT } from "./TimelinePage";

const GROUPS: Record<string, { label: string; kinds: string[]; color: string }> = {
  storage: { label: "Storage", kinds: ["connected", "disconnected"], color: "--cyan" },
  search: { label: "Searches", kinds: ["search"], color: "--cyan" }, opened: { label: "Opened files", kinds: ["opened", "previewed"], color: "--c-image" }, indexed: { label: "Indexing", kinds: ["indexed", "modified", "renamed", "removed"], color: "--c-archive" },
  question: { label: "Questions", kinds: ["question"], color: "--blue" }, web: { label: "Web pages", kinds: ["web"], color: "--out" },
  run: { label: "Index runs", kinds: ["run"], color: "--violet" }, collection: { label: "Collections", kinds: ["collection"], color: "--c-spreadsheet" }, failed: { label: "Problems", kinds: ["failed"], color: "--bad" },
};
const RANGES = [["all", "Any time", null], ["today", "Today", 0], ["week", "Last 7 days", 6], ["month", "Last 30 days", 29]] as const;
const midnight = (back: number) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - back); return d.getTime() / 1000; };
const DID: Record<string, string> = { created: "Collection created", deleted: "Collection deleted", renamed: "Collection renamed", added: "Files added to collection", removed: "Files removed from collection", merged: "Collections merged", split: "Collection split", accepted: "Suggestion accepted" };
const WEB: Record<string, string> = { opened: "Website opened", read: "Page read here", saved: "Page saved", kept: "Text put in the library", alert: "Watched topic" };
const look = (e: ActivityItem): { icon: LucideIcon; text: string } => ["connected", "disconnected"].includes(e.kind) ? { icon: Library, text: `${e.detail.volume} ${e.kind}` } : e.kind === "web" ? { icon: Globe, text: WEB[e.detail.action] ?? "Web page" } : e.kind === "question" ? { icon: MessageCircleQuestion, text: "Question" } : e.kind === "search" && e.detail.scope && e.detail.scope !== "local" ? { icon: Globe, text: e.detail.scope === "both" ? "Search in files and web" : "Web search" } : e.kind === "run" ? { icon: Play, text: "Index run" } : e.kind === "collection" ? { icon: Library, text: DID[e.detail.action] ?? "Collection changed" } : { icon: EVENT[e.kind]?.icon ?? Eye, text: EVENT[e.kind]?.label ?? e.kind };
const isoLocal = (t: number) => new Date(t * 1000 - new Date(t * 1000).getTimezoneOffset() * 60000).toISOString().slice(0, 10);

export default function ActivityPage() {
  const [sp, setSp] = useSearchParams();
  const show = (sp.get("show") ?? "").split(",").filter((k) => GROUPS[k]);
  const [range, setRange] = useState<string>("all");
  const [custom, setCustom] = useState<[string, string]>(["", ""]);
  const [cats, setCats] = useState<string[]>([]);
  const [text, setText] = useState("");
  const words = useDebounced(text.trim(), 220);
  const [limit, setLimit] = useState(300);
  const [open, setOpen] = useState<ActivityItem | null>(null);
  const [ask, setAsk] = useState(false);
  const [exportReq, setExportReq] = useState<ExportRequest | null>(null);
  const qc = useQueryClient();
  const back = RANGES.find((r) => r[0] === range)?.[2];
  const from = range === "custom" ? (custom[0] ? new Date(`${custom[0]}T00:00:00`).getTime() / 1000 : null) : back == null ? null : midnight(back);
  const to = range === "custom" && custom[1] ? new Date(`${custom[1]}T00:00:00`).getTime() / 1000 + 86400 : null;
  const base = new URLSearchParams({ text: words, categories: cats.join(","), ...(from ? { start: String(from) } : {}), ...(to ? { end: String(to) } : {}) }).toString();
  const kinds = show.flatMap((k) => GROUPS[k].kinds).join(",");
  const q = useScoped<ActivityData>(["activity", base, kinds, limit], `/activity/feed?${base}&kinds=${kinds}&limit=${limit}`, { keep: true });
  const all = useScoped<ActivityData>(["activity", base, "", 1], `/activity/feed?${base}&limit=1`, { keep: true }); // counts for every filter button
  const flip = (k: string) => { const n = show.includes(k) ? show.filter((x) => x !== k) : [...show, k]; const p = new URLSearchParams(sp); n.length ? p.set("show", n.join(",")) : p.delete("show"); setSp(p, { replace: true }); };
  const clear = async () => { try { await api.post("/privacy/clear", { what: "activity" }); await api.post("/privacy/clear", { what: "history" }); toast("Activity and search history deleted"); qc.invalidateQueries(); } catch (e) { problem(e); } setAsk(false); };
  const narrowed = show.length > 0 || range !== "all" || cats.length > 0 || !!words;
  const days = useMemo(() => group(q.data?.items ?? []), [q.data]);
  return (
    <div className="page grid grid-cols-[minmax(0,1fr)_320px] items-start gap-2.5 max-lg:grid-cols-1">
      <PageActions>
        <button className="btn max-sm:hidden" disabled={!q.data?.items.length} onClick={() => setExportReq({
          title: "Export activity log",
          defaultName: "mindsearch-activity",
          kind: "rows",
          formats: ["csv", "json", "pdf"],
          params: {
            title: "MindSearch Activity Log",
            columns: ["when", "kind", "name", "path", "detail"],
            rows: (q.data?.items ?? []).map((e) => ({
              when: dateTime(e.at), kind: e.kind, name: e.name ?? "", path: e.path ?? "",
              detail: e.detail ? JSON.stringify(e.detail) : "",
            })),
          },
        })}><Download size={14} />Export…</button>
        <button className="btn max-sm:hidden" onClick={() => setAsk(true)}><Trash2 size={14} />Clear</button>
      </PageActions>
      <section className="panel min-w-0">
        <div className="flex flex-wrap items-center gap-1.5 border-b border-line px-3 py-2">
          {Object.entries(GROUPS).map(([k, g]) => { const n = g.kinds.reduce((a, x) => a + (all.data?.kinds[x] ?? 0), 0); return <button key={k} className="chip" aria-pressed={show.includes(k)} onClick={() => flip(k)}><i className="inline-block h-2 w-2 rounded-full" style={{ background: `var(${g.color})` }} />{g.label}<span className="faint tnum">{n}</span></button>; })}
          <span className="ml-auto flex flex-wrap items-center gap-1.5">
            <Menu align="right" label="When" width={230} trigger={({ props }) => <button className={`btn ${range !== "all" ? "btn-on" : ""}`} {...props}><CalendarDays size={14} />{range === "custom" ? [custom[0], custom[1]].filter(Boolean).join(" to ") || "Dates" : RANGES.find((r) => r[0] === range)![1]}<ChevronDown size={13} /></button>}>{RANGES.map(([k, l]) => <MenuItem key={k} checked={range === k} onSelect={() => setRange(k)}>{l}</MenuItem>)}<div className="flex flex-col gap-1.5 p-2 text-xs"><label className="flex items-center gap-2"><span className="w-9">From</span><input type="date" className="field !h-7 flex-1" value={custom[0]} onChange={(e) => { setCustom([e.target.value, custom[1]]); setRange("custom"); }} /></label><label className="flex items-center gap-2"><span className="w-9">Until</span><input type="date" className="field !h-7 flex-1" value={custom[1]} onChange={(e) => { setCustom([custom[0], e.target.value]); setRange("custom"); }} /></label></div></Menu>
            <Menu align="right" label="File types" trigger={({ props }) => <button className={`btn ${cats.length ? "btn-on" : ""}`} {...props}>{cats.length === 1 ? CATEGORY[cats[0] as "code"].many : cats.length ? `${cats.length} types` : "Any file type"}<ChevronDown size={13} /></button>}>{CATEGORIES.map((c) => <MenuItem key={c} keep checked={cats.includes(c)} onSelect={() => setCats(cats.includes(c) ? cats.filter((x) => x !== c) : [...cats, c])}>{CATEGORY[c].many}</MenuItem>)}</Menu>
            <span className="relative"><Search size={14} className="absolute top-1/2 left-2.5 -translate-y-1/2 text-ink-3" /><input data-search className="field w-44 !pl-8" aria-label="Search activity" placeholder="Name or words" value={text} onChange={(e) => setText(e.target.value)} />{text && <button aria-label="Clear words" className="absolute top-1/2 right-2 -translate-y-1/2" onClick={() => setText("")}><X size={12} /></button>}</span>
          </span>
        </div>
        {q.data && Object.keys(q.data.days).length > 1 && <Days days={q.data.days} onPick={(d) => { setCustom([d, d]); setRange("custom"); }} />}
        {q.error ? <Failed error={q.error} retry={q.refetch} /> : !q.data ? <div className="p-3"><Rows h={30} /></div> : !q.data.items.length ? <Empty title={narrowed ? "Nothing matches these filters" : "Nothing has happened yet"} action={narrowed && <button className="btn" onClick={() => { setSp({}, { replace: true }); setRange("all"); setCats([]); setText(""); }}>Show everything</button>}>{!narrowed && "Searches, opened files, indexing and collection changes appear here."}</Empty>
          : <div className={`transition-opacity ${q.isPlaceholderData ? "opacity-55" : ""}`}>{days.map(([d, rows]) => <section key={d}><h2 className="faint sticky top-0 z-[1] bg-surface px-3 py-1 text-[11.5px] font-medium">{d === date(Date.now() / 1000) ? "Today" : d}</h2><ul>{rows.map((r) => <Bundle key={`${r[0].kind}${r[0].ref}`} items={r} open={open} onOpen={setOpen} />)}</ul></section>)}
            {q.data.total > q.data.items.length && <button className="btn m-3" onClick={() => setLimit(limit + 300)}>Show more ({count(q.data.total - q.data.items.length, "event")})</button>}</div>}
      </section>
      <aside aria-label="Details" className="sticky top-0 flex flex-col gap-2.5 max-lg:static max-lg:-order-1 max-lg:empty:hidden">
        <AnimatePresence mode="wait" initial={false}>{open ? <motion.div key={open.kind + open.ref} initial={{ opacity: 0, x: 8 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, transition: { duration: 0.06 } }} transition={{ duration: 0.18, ease: EASE }}><Details e={open} onClose={() => setOpen(null)} /></motion.div> : <motion.div key="none" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.06 } }} className="max-lg:hidden"><Past /></motion.div>}</AnimatePresence>
        <p className="faint px-1 text-xs max-lg:hidden">Kept on this computer only. Settings, under Privacy, lets you stop recording.</p>
      </aside>
      <Confirm open={ask} onClose={() => setAsk(false)} title="Delete all activity?" body="The log and your search history are deleted. Files, collections and the index stay as they are." action="Delete activity" onConfirm={clear} />
      <ExportDialog request={exportReq} onClose={() => setExportReq(null)} />
    </div>
  );
}

/** Days, and within a day runs of the same event folded into one line. */
function group(items: ActivityItem[]): [string, ActivityItem[][]][] {
  const out = new Map<string, ActivityItem[][]>();
  for (const e of items) {
    const d = date(e.at), rows = out.get(d) ?? [], last = rows[rows.length - 1];
    if (last && last[0].kind === e.kind && ["indexed", "removed", "modified", "failed"].includes(e.kind)) last.push(e); else rows.push([e]);
    out.set(d, rows);
  }
  return [...out];
}

function Days({ days, onPick }: { days: ActivityData["days"]; onPick: (d: string) => void }) {
  const list = useMemo(() => { const keys = Object.keys(days), out: string[] = []; for (let t = new Date(`${keys[0]}T12:00:00`).getTime() / 1000; out.length < 400; t += 86400) { const d = isoLocal(t); out.push(d); if (d >= keys[keys.length - 1]) break; } return out.slice(-90); }, [days]);
  const [ref, { width }] = useSize<HTMLDivElement>();
  const [hover, setHover] = useState<string | null>(null);
  const sum = (d: string) => Object.values(days[d] ?? {}).reduce((a, b) => a + b, 0), max = Math.max(...list.map(sum), 1);
  const w = Math.min(26, (width - 8) / list.length);
  return <div className="border-b border-line px-3 pt-2 pb-1"><div ref={ref} className="flex h-11 items-end" role="group" aria-label="Events per day" onPointerLeave={() => setHover(null)}>{width > 0 && list.map((d) => <button key={d} aria-label={`${d}, ${count(sum(d), "event")}`} onPointerEnter={() => setHover(d)} onFocus={() => setHover(d)} onClick={() => onPick(d)} className="group flex h-full items-end px-px" style={{ width: w }}><span className="w-full overflow-hidden rounded-t-[3px] bg-sunken"><span className="flex w-full flex-col-reverse group-hover:brightness-125">{Object.entries(GROUPS).map(([k, g]) => { const n = g.kinds.reduce((a, x) => a + (days[d]?.[x] ?? 0), 0); return n ? <i key={k} className="block" style={{ height: Math.max(2, (40 * Math.sqrt(sum(d) / max) * n) / sum(d)), background: `var(${g.color})` }} /> : null; })}{!sum(d) && <i className="block h-[2px]" />}</span></span></button>)}</div><p className="faint mt-0.5 h-4 text-[11.5px]">{hover ? `${date(new Date(`${hover}T12:00:00`).getTime() / 1000)}: ${count(sum(hover), "event")}` : `${date(new Date(`${list[0]}T12:00:00`).getTime() / 1000)} to today. Choose a day to see only that one.`}</p></div>;
}

function Bundle({ items, open, onOpen }: { items: ActivityItem[]; open: ActivityItem | null; onOpen: (e: ActivityItem) => void }) {
  const [wide, setWide] = useState(false);
  if (items.length < 4) return <>{items.map((e) => <Row key={e.ref} e={e} on={open?.ref === e.ref && open.kind === e.kind} onOpen={onOpen} />)}</>;
  const k = look(items[0]);
  return (
    <li><button aria-expanded={wide} className="row-hover flex w-full items-center gap-2.5 px-3 py-[5px] text-left" onClick={() => setWide(!wide)}><span className="faint tnum w-10 text-xs">{time(items[0].at)}</span><k.icon size={15} className={items[0].kind === "failed" ? "text-bad" : "text-ink-3"} /><span className="font-medium">{count(items.length, "file")} {{ indexed: "indexed", removed: "left the library", modified: "changed", failed: "could not be read" }[items[0].kind]}</span><span className="flex min-w-0 flex-1 gap-1">{items.slice(0, 7).map((e) => e.file_id && e.category && <FileThumb key={e.ref} file={{ file_id: e.file_id, name: e.name ?? "", category: e.category, ext: e.ext ?? "" }} className="h-6 w-6 rounded" />)}</span><ChevronRight size={14} className={`text-ink-3 transition-transform ${wide ? "rotate-90" : ""}`} /></button>
      <AnimatePresence initial={false}>{wide && <motion.ul initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.2, ease: EASE }} className="max-h-[420px] overflow-y-auto border-y border-line/60 bg-sunken/40">{items.map((e) => <Row key={e.ref} e={e} on={open?.ref === e.ref && open.kind === e.kind} onOpen={onOpen} />)}</motion.ul>}</AnimatePresence></li>
  );
}

function Row({ e, on, onOpen }: { e: ActivityItem; on: boolean; onOpen: (e: ActivityItem) => void }) {
  const k = look(e), d = e.detail;
  const extra = e.kind === "search" ? [d.scope !== "web" && count(d.results ?? 0, "file"), d.scope && d.scope !== "local" && count(d.web_count ?? 0, "page"), d.status && d.status !== "complete" && STATUS[d.status]].filter(Boolean).join(", ") : e.kind === "web" ? d.site ?? (d.new ? `${d.new} new` : "") : e.kind === "question" ? { files: "your files", web: "the web", all: "files and web" }[d.source as "web"] ?? "" : e.kind === "run" && d.status !== "completed" ? RUN[d.status] ?? d.status : e.kind === "run" ? `${count(d.processed ?? 0, "file")} read` : e.kind === "collection" && d.files ? count(d.files, "file") : d.reason ?? (e.kind === "renamed" && d.from ? `from ${d.from}` : "");
  return (
    <li><button data-file={e.file_id && e.kind !== "removed" ? e.file_id : undefined} aria-current={on || undefined} onClick={() => onOpen(e)} className={`flex w-full items-center gap-2.5 px-3 py-[5px] text-left ${on ? "bg-blue-soft" : "row-hover"}`}>
      <span className="faint tnum w-10 shrink-0 text-xs">{time(e.at)}</span><k.icon size={15} className={`shrink-0 ${e.kind === "failed" ? "text-bad" : e.kind === "search" && (d.scope ?? "local") === "local" ? "text-cyan" : e.kind === "web" || (e.kind === "search" && d.scope !== "local") ? "text-out" : "text-ink-3"}`} />{e.category && <CategoryIcon category={e.category} size={14} />}
      <span className="min-w-0 truncate font-medium">{e.kind === "search" ? `“${d.name || e.name}”` : e.name ?? "A removed file"}</span><span className="faint min-w-0 flex-1 truncate text-xs">{[e.kind === "search" && (d.scope ?? "local") === "local" ? null : k.text, extra].filter(Boolean).join(", ")}</span></button></li>
  );
}

const STATUS: Record<string, string> = { failed: "failed", partial: "the web did not answer", cancelled: "stopped" };
const RUN: Record<string, string> = { problems: "finished with problems", interrupted: "interrupted", cancelled: "stopped", failed: "failed", running: "running" };

function Details({ e, onClose }: { e: ActivityItem; onClose: () => void }) {
  const go = useNavigate();
  const { openPreview, setFocus } = useUI();
  const pages = usePages();
  const k = look(e), d = e.detail;
  const { data: past } = useGet<HistoryItem[]>(["history", "seen", 300], e.kind === "search" ? "/discover/history?limit=300" : null);
  const found = past?.find((h) => h.id === e.ref);
  const facts: [string, string | null | undefined][] = [["When", dateTime(e.at)], ["Folder", e.kind === "run" ? e.name : null], ["Path", e.path], ["Reason", d.reason], ["Before", d.from ?? d.before], ["Files", d.files ? String(d.files) : null], ["Merged", d.sources?.join(", ")],
    ["Results", e.kind === "search" ? [d.scope !== "web" && count(d.results ?? 0, "file"), d.scope && d.scope !== "local" && count(d.web_count ?? 0, "web page")].filter(Boolean).join(", ") + (d.took_ms >= 1 ? ` in ${Math.round(d.took_ms)} ms` : "") : null], ["Service", e.kind === "search" ? d.provider : null], ["State", e.kind === "search" && d.status !== "complete" ? STATUS[d.status] ?? d.status : null], ["Address", d.url], ["In", e.kind === "question" ? d.title : null], ["Read", e.kind === "run" ? String(d.processed) : null], ["Problems", e.kind === "run" ? String(d.failed) : null], ["Removed", e.kind === "run" ? String(d.removed) : null], ["Took", d.finished_at ? duration(d.finished_at - e.at) : null], ["Result", e.kind === "run" ? d.status : null]];
  return (
    <section className="panel p-3"><div className="mb-2 flex items-start gap-2"><k.icon size={16} className="mt-0.5 shrink-0 text-ink-3" /><div className="min-w-0 flex-1"><h2 className="leading-snug font-semibold break-words">{e.name ?? "A removed file"}</h2><p className="faint text-xs">{k.text}</p></div><IconButton label="Close details" className="-mt-1 -mr-1" onClick={onClose}><X size={15} /></IconButton></div>
      {e.file_id && e.category && e.kind !== "removed" && <button className="mb-2 block w-full" aria-label={`Preview ${e.name}`} onClick={() => openPreview({ fileId: e.file_id! })}><FileThumb rich fit="contain" file={{ file_id: e.file_id, name: e.name ?? "", category: e.category, ext: e.ext ?? "" }} className="h-36 w-full rounded-lg ring-1 ring-line" /></button>}
      <dl className="grid grid-cols-[64px_1fr] gap-x-3 gap-y-1 text-[12.5px]">{facts.filter(([, v]) => v).map(([a, v]) => <div key={a} className="contents"><dt className="faint">{a}</dt><dd className="min-w-0 break-words">{v}</dd></div>)}</dl>
      {!!found?.files.length && <div className="mt-2.5"><h3 className="h2 mb-1">What it found first</h3><ul className="grid grid-cols-4 gap-1.5">{found.files.slice(0, 8).map((f) => <li key={f.file_id}><button title={f.name} aria-label={`Preview ${f.name}`} className="block w-full" onClick={() => openPreview({ fileId: f.file_id, query: e.name ?? undefined })}><FileThumb file={f} className="h-14 w-full rounded-md ring-1 ring-line" /></button></li>)}</ul></div>}
      <div className="mt-3 flex flex-wrap gap-1.5">
        {e.kind === "search" && <button className="btn btn-primary" onClick={() => { setFocus(focusFrom(d.filters?.within)); go(searchLink({ query: e.name ?? "", mode: d.mode, filters: d.filters ?? {}, scope: d.scope, web: d.web ?? {} })); }}><Repeat2 size={14} />Search again</button>}
        {e.file_id && e.kind !== "removed" && <><button className="btn btn-primary" onClick={() => openPreview({ fileId: e.file_id! })}>Preview</button><button className="btn" onClick={() => go(`/graph?file=${e.file_id}`)}>Relationships</button></>}
        {e.kind === "question" && <button className="btn btn-primary" onClick={() => go(`/ask/${d.conversation_id}`)}>Open conversation</button>}{d.url && <><button className="btn btn-primary" onClick={() => pages.read({ url: d.url, title: e.name ?? d.url, site: d.site ?? "" })}>Read here</button><a className="btn" {...pages.link({ url: d.url, title: e.name ?? "", site: d.site ?? "" })}>Open website</a></>}{e.kind === "web" && d.action === "alert" && <button className="btn" onClick={() => go("/collections?view=topics")}>Watched topics</button>}
        {e.kind === "collection" && d.collection_id && <button className="btn btn-primary" onClick={() => go(`/collections/${d.collection_id}`)}>Open collection</button>}{(e.kind === "run" || e.kind === "failed") && <button className="btn" onClick={() => go("/indexing")}>Open indexing</button>}
      </div>
    </section>
  );
}

/** Every search that was made, kept in the database: find, rename, repeat or
 *  forget them. Pictures of what was found are easier to recognise than words. */
function Past() {
  const [text, setText] = useState(""), [where, setWhere] = useState<"" | "local" | "web" | "both">("");
  const words = useDebounced(text.trim(), 200);
  const [limit, setLimit] = useState(40);
  const q = useGet<HistoryItem[]>(["history", "seen", limit, words, where], `/discover/history?limit=${limit}&text=${encodeURIComponent(words)}&scope=${where}`, { keep: true });
  const [edit, setEdit] = useState<number | null>(null), [name, setName] = useState("");
  const go = useNavigate();
  const qc = useQueryClient();
  const setFocus = useUI((s) => s.setFocus);
  const refresh = () => ["history", "activity"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
  useEffect(() => { qc.invalidateQueries({ queryKey: ["history"] }); }, [qc]);
  const rename = async (h: HistoryItem) => { setEdit(null); if (name.trim() !== (h.name ?? "")) { await api.patch(`/search/history/${h.id}`, { name: name.trim() }).catch(problem); refresh(); } };
  if (q.data && !q.data.length && !words && !where) return <section className="panel p-3"><h2 className="h2">Search history</h2><p className="muted mt-1 text-[12.5px]">Your searches will appear here with pictures of what they found.</p></section>;
  const today = date(Date.now() / 1000), yesterday = date(Date.now() / 1000 - 86400);
  return (
    <section className="panel" aria-label="Search history"><div className="flex items-center gap-1.5 px-3 pt-2 pb-1.5"><h2 className="h2 flex-1">Search history</h2>
      <Menu align="right" width={180} label="Where it was searched" trigger={({ props }) => <button className={`btn !h-7 !px-2 text-xs ${where ? "btn-on" : ""}`} {...props}>{{ "": "Everywhere", local: "My files", web: "The web", both: "Both" }[where]}<ChevronDown size={12} /></button>}>{([["", "Everywhere"], ["local", "My files"], ["web", "The web"], ["both", "Both"]] as const).map(([k, l]) => <MenuItem key={k} checked={where === k} onSelect={() => setWhere(k)}>{l}</MenuItem>)}</Menu></div>
      <div className="px-3 pb-2"><input className="field !h-7 w-full" aria-label="Find an earlier search" placeholder="Find an earlier search" value={text} onChange={(e) => setText(e.target.value)} /></div>
      {q.error ? <Failed error={q.error} retry={q.refetch} /> : !q.data ? <div className="px-3 pb-3"><Rows n={4} /></div> : !q.data.length ? <p className="muted px-3 pb-3 text-[12.5px]">No earlier search matches.</p> :
        <ul className="max-h-[calc(100vh-190px)] overflow-y-auto px-2 pb-2">{q.data.map((h, i) => { const d = date(h.at), first = i === 0 || date(q.data![i - 1].at) !== d, web = h.scope && h.scope !== "local"; return <li key={h.id}>{first && <h3 className="faint px-1.5 pt-1.5 pb-0.5 text-[11.5px] font-medium">{d === today ? "Today" : d === yesterday ? "Yesterday" : d}</h3>}
          {edit === h.id ? <input autoFocus className="field mx-1 my-1 w-[calc(100%-8px)]" aria-label="Name for this search" placeholder={h.query} value={name} maxLength={200} onChange={(e) => setName(e.target.value)} onBlur={() => rename(h)} onKeyDown={(e) => { if (e.key === "Enter") rename(h); if (e.key === "Escape") setEdit(null); }} /> :
          <div className="group relative"><button className="row-hover w-full rounded-lg p-1.5 text-left" onClick={() => { setFocus(focusFrom(h.filters.within)); go(searchLink(h)); }}>
            {h.files.length > 0 && <span className="mb-1 grid h-[52px] grid-cols-4 gap-1">{h.files.slice(0, 4).map((f) => <FileThumb key={f.file_id} file={f} className="h-full w-full rounded-md" />)}</span>}<span className="flex items-center gap-1.5 pr-14">{web && <Globe size={13} className="shrink-0 text-out" />}<span className="truncate font-medium">{h.name || h.query}</span></span><span className="faint block truncate text-[11.5px]">{[h.name && `“${h.query}”`, h.scope !== "web" && count(h.result_count, "file"), web && count(h.web_count ?? 0, "page"), h.status && h.status !== "complete" && STATUS[h.status], h.filters.within?.name && `in ${h.filters.within.name}`, time(h.at)].filter(Boolean).join(", ")}</span></button>
            <span className="absolute right-1 bottom-2 flex opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100"><IconButton label={`Rename “${h.name || h.query}”`} className="!h-7 !w-7" onClick={() => { setEdit(h.id); setName(h.name ?? ""); }}><Pencil size={13} /></IconButton><IconButton label={`Forget “${h.query}”`} className="!h-7 !w-7" onClick={async () => { await api.del(`/search/history/${h.id}`).catch(problem); refresh(); }}><Trash2 size={13} /></IconButton></span></div>}</li>; })}
          {q.data.length === limit && <li className="p-1.5"><button className="btn w-full" onClick={() => setLimit(limit + 80)}>Show earlier searches</button></li>}</ul>}</section>
  );
}
