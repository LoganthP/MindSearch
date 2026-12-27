import { AddFiles, Storage } from "@/components/Storage";
import { ExportDialog, type ExportRequest } from "@/components/ExportDialog";
import { useFileActions } from "@/components/actions";
import { useQueryClient } from "@tanstack/react-query";
import { Check, ChevronDown, Database, Download, ExternalLink, FolderPlus, FolderTree, TriangleAlert, FolderX, Pause, Play, RefreshCw, RotateCcw, Settings2, Square, Unplug } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { Fragment, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ModelConsent, useAddFolder } from "@/components/Setup";
import { CategoryIcon, Confirm, Dialog, EASE, Empty, Failed, IconButton, Load, Menu, MenuItem, Meter, Panel, Rows, Segmented } from "@/components/ui";
import { PageActions } from "@/components/Shell";
import { Health } from "@/components/IndexCare";
import { api } from "@/lib/api";
import { ago, bytes, count, dateTime, duration } from "@/lib/format";
import { useApp, useGet, useIndex, useStats } from "@/lib/hooks";
import { problem, toast, useUI } from "@/lib/store";
import type { Category, Folder, IndexError, IndexStatus, Job } from "@/lib/types";

const STAGES = [["discover", "Look for files"], ["read", "Read contents"], ["recognise", "Recognise text in images"], ["understand", "Understand meaning"], ["connect", "Link knowledge"]] as const;

export default function IndexingPage() {
  const s = useIndex();
  const stats = useStats();
  const { start, dialog } = useAddFolder();
  const folders = useGet<Folder[]>(["folders"], "/folders");
  if (!s || !stats) return <div className="page"><Rows /></div>;
  return (
    <div className="page grid grid-cols-12 gap-2.5">
      <Storage /><PageActions><AddFiles/><button className="btn" onClick={start}><FolderPlus size={15} />Add a folder</button></PageActions>
      {!!folders.data?.length && <Live s={s} />}
      {!!folders.data?.length && <Totals status={stats.status} passages={stats.passages} size={stats.size} />}
      <div className="col-span-12 empty:hidden"><ModelConsent /></div>
      <Panel title="Folders in your library" icon={FolderTree} className="col-span-7 max-lg:col-span-12" flush><Load q={folders} rows={2} empty={<Empty title="No folders yet" action={<button className="btn" onClick={start}><FolderPlus size={14} />Add a folder</button>}>Enable storage discovery or choose a location.</Empty>}>{(d) => <ul className="pb-1">{d.map((f) => <FolderRow key={f.id} f={f} />)}<li className="px-3 pt-1 pb-2"><button className="flex h-10 w-full items-center justify-center gap-2 rounded-lg border border-dashed border-line-strong text-ink-2 transition-colors hover:border-blue hover:text-ink" onClick={start}><FolderPlus size={15} />Add another folder</button></li></ul>}</Load></Panel>
      <Trouble />
      {!!folders.data?.length && <FilesByStatus status={stats.status} />}
      <Health className="col-span-12" />
      <Jobs />
      {dialog}
    </div>
  );
}

/** What the index holds. Every number comes from the database. */
function Totals({ status, passages, size }: { status: Record<string, number>; passages: number; size: number }) {
  const all = Object.values(status).reduce((a, b) => a + b, 0) || 1;
  const parts = [["indexed", "Searchable", "--good"], ["pending", "Waiting", "--cyan"], ["skipped", "Skipped", "--ink-3"], ["unsupported", "Unsupported", "--line-strong"], ["failed", "Problems", "--bad"]] as const;
  return (
    <Panel title="In the index" icon={Database} className="col-span-4 max-lg:col-span-12"><p className="tnum text-[24px] leading-none font-semibold">{(status.indexed ?? 0).toLocaleString()}<span className="muted ml-1.5 text-[13px] font-normal">of {count(all, "file")} searchable</span></p><p className="faint mt-1 text-xs">{count(passages, "passage")}, {bytes(size)} on disk</p>
      <div className="mt-2.5 flex h-2 gap-[2px] overflow-hidden rounded-full">{parts.map(([k, l, c]) => (status[k] ?? 0) > 0 && <motion.span key={k} layout title={`${l}: ${status[k]}`} style={{ flex: Math.max(status[k]!, all * 0.012), background: `var(${c})` }} transition={{ duration: 0.3, ease: EASE }} />)}</div>
      <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-0.5 text-[12.5px]">{parts.map(([k, l, c]) => <div key={k} className="flex items-center gap-2"><dt className="flex flex-1 items-center gap-2"><i className="inline-block h-2 w-2 rounded-full" style={{ background: `var(${c})` }} />{l}</dt><dd className="tnum">{(status[k] ?? 0).toLocaleString()}</dd></div>)}</dl></Panel>
  );
}

/** The run in progress. Every number is a count reported by the indexer. */
function Live({ s }: { s: IndexStatus }) {
  const stats = useStats();
  const [busyAct, setBusyAct] = useState("");
  const wait = s.trouble && s.retry_at ? Math.max(0, Math.round(s.retry_at - Date.now() / 1000)) : 0;
  const act = async (a: string, msg?: string) => { setBusyAct(a); try { await api.post(`/index/${a}`); if (msg) toast(msg); } catch (e) { problem(e); } finally { setBusyAct(""); } };
  const j = s.job;
  const done = j ? j.processed + j.failed : 0, all = done + s.waiting;
  const at = STAGES.findIndex(([k]) => k === (s.stage === "store" ? "understand" : s.stage));
  const busy = s.state === "working";
  const [, tick] = useState(0);
  useEffect(() => { if (!busy && !s.trouble) return; const t = setInterval(() => tick((x) => x + 1), 1000); return () => clearInterval(t); }, [busy, s.trouble]);
  return (
    <section aria-label="Current run" className="panel col-span-8 flex flex-col overflow-hidden max-lg:col-span-12">
      <div className="flex flex-wrap items-center gap-2 px-3.5 pt-3">
        <div className="min-w-0 flex-1"><h2 className="text-[16px] font-semibold" aria-live="polite">{s.state === "paused" ? "Paused" : busy ? (s.stage === "connect" ? "Linking what your files have in common" : s.stage === "discover" ? "Looking for new and changed files" : `Reading ${count(all, "file")}`) : s.waiting > 0 ? `Queued (${count(s.waiting, "file")} waiting)` : "Up to date"}</h2>
          <p className="muted truncate text-[12.5px]">{s.state === "paused" ? `${count(s.waiting, "file")} waiting. Nothing is read while paused.` : busy ? [s.folder && `In ${s.folder.label}`, s.stage_detail !== s.folder?.label && s.stage_detail].filter(Boolean).join(": ") || " " : [stats?.last_indexed_at ? `Last change indexed ${ago(stats.last_indexed_at)}` : "No files indexed yet", stats?.last_scan_at ? `Last check ${ago(stats.last_scan_at)}` : null].filter(Boolean).join(" · ")}</p></div>
        {s.state === "paused" ? <button className="btn btn-primary" disabled={!!busyAct} onClick={() => act("resume")}><Play size={14} />Resume</button> : <button className="btn" disabled={!!busyAct} onClick={() => act("pause")}><Pause size={14} />Pause</button>}
        {(s.waiting > 0 || busy) && <button className="btn" disabled={!!busyAct} onClick={() => act("cancel", "Stopped. Files already read stay searchable.")}><Square size={12} />Stop</button>}
        {!busy && s.state !== "paused" && <button className="btn" disabled={!!busyAct} onClick={() => act("scan", "Checking your folders")}><RefreshCw size={14} className={busyAct === "scan" ? "animate-spin" : ""} />Check now</button>}
      </div>
      {!!s.trouble && <p role="status" className="mx-3.5 mt-2 rounded-lg bg-bad-soft px-3 py-2 text-[13px]">The last run stopped because of an unexpected problem. It continues where it was {wait ? `in ${duration(wait)}` : "in a moment"}. <button className="font-medium underline underline-offset-2" onClick={() => act("scan", "Trying again")}>Try now</button></p>}
      {!!s.deferred && !busy && <p className="muted mx-3.5 mt-2 text-[12.5px]">{count(s.deferred, "file")} {s.deferred === 1 ? "is" : "are"} in use or still being written, and will be read shortly.</p>}
      {s.current.map(c => <div key={c.id} className="mx-3 my-1 truncate text-xs" title={c.entry}>{c.name} {c.size != null && bytes(c.size)} &middot; {duration(Date.now()/1000-c.started)} {c.entry && <span className="text-cyan"> / {c.entry}</span>}</div>)}
      <Pipeline at={busy ? at : -1} files={busy ? s.current.map((c) => ({ id: c.id, category: c.category, name: c.name })) : []} busy={busy} done={!busy && s.state !== "paused"} />
      <AnimatePresence initial={false}>{(busy || s.state === "paused") && j && <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.22, ease: EASE }} className="overflow-hidden"><div className="px-3.5 pb-3"><Meter value={done} max={Math.max(all, 1)} label="Files processed in this run" />
        <dl className="mt-2.5 grid grid-cols-8 gap-x-3 gap-y-1.5 text-[13px] max-xl:grid-cols-4">{([["Found", j.discovered], ["Processed", j.processed], ["Skipped", j.skipped], ["Problems", j.failed], ["Removed", j.removed], ["Speed", s.rate ? `${s.rate} files/s` : "Measuring"], ["Time left", s.eta_seconds !== null ? `about ${duration(s.eta_seconds)}` : s.waiting ? "Calculating..." : "Almost done"], ["Running for", duration(Date.now() / 1000 - j.started_at)]] as const).map(([k, v]) => <div key={k}><dt className="faint text-[11.5px]">{k}</dt><dd className="tnum font-medium">{typeof v === "number" ? v.toLocaleString() : v}</dd></div>)}</dl></div></motion.div>}</AnimatePresence>
    </section>
  );
}

/** What went wrong lately, with the reason and a way to try again. */
function Trouble() {
  const q = useGet<IndexError[]>(["errors"], "/index/errors");
  const retry = useRetry();
  return (
    <Panel title="Recent problems" icon={TriangleAlert} className="col-span-5 max-lg:col-span-12" flush action={q.data?.some((e) => e.file_id) ? <button className="btn !h-7" onClick={() => retry()}><RotateCcw size={13} />Try all again</button> : undefined}>
      <Load q={q} rows={3} h={36} empty={<p className="muted flex items-center gap-2 px-3 pt-1 pb-3"><Check size={15} className="text-good" />Every supported file was read without problems.</p>}>{(d) => <ul className="max-h-[230px] overflow-y-auto pb-1">{d.slice(0, 30).map((e) => <li key={e.id} className="row-hover flex items-center gap-2 px-3 py-1"><TriangleAlert size={14} className="shrink-0 text-bad" /><div className="min-w-0 flex-1" title={e.path ?? undefined}><p className="truncate font-medium">{e.name ?? e.path}</p><p className="muted truncate text-[12px]">{e.message}, {ago(e.at)}</p></div>{e.file_id && <button className="btn btn-quiet !h-7 !px-2" onClick={() => retry(e.file_id!)}>Retry</button>}</li>)}</ul>}</Load>
    </Panel>
  );
}
function useRetry() {
  const qc = useQueryClient();
  return async (id?: number) => { try { const r = await api.post<{ count: number }>(id ? `/files/${id}/retry` : "/index/retry"); toast(r.count ? `Trying ${count(r.count, "file")} again` : "Nothing to retry"); ["index-files", "errors", "stats"].forEach((k) => qc.invalidateQueries({ queryKey: [k] })); } catch (e) { problem(e); } };
}

function Pipeline({ at, files, busy, done }: { at: number; files: { id: number; category: Category; name: string }[]; busy: boolean; done: boolean }) {
  return (
    <div className="flex flex-1 flex-col justify-center px-3.5 py-3">
      <ol className="relative flex">
        <span className="absolute top-[14px] right-[10%] left-[10%] h-px bg-line-strong" /><motion.span className="absolute top-[13.5px] right-[10%] left-[10%] h-[2px] origin-left rounded-full bg-cyan" initial={false} animate={{ scaleX: at > 0 ? at / (STAGES.length - 1) : 0 }} transition={{ duration: 0.35, ease: EASE }} />
        {STAGES.map(([k, label], i) => (
          <li key={k} aria-current={i === at ? "step" : undefined} className="relative flex flex-1 flex-col items-center gap-1 text-center">
            <span className="relative grid h-[29px] w-[29px] place-items-center rounded-full bg-surface ring-1 ring-line">
              {i === at && <motion.span layoutId="stage" className="absolute inset-0 rounded-full bg-cyan-soft ring-1 ring-cyan" transition={{ duration: 0.25, ease: EASE }} />}
              {done || (busy && i < at) ? <Check size={13} className={done ? "text-good" : "text-cyan"} /> : <span className={`relative h-2 w-2 rounded-full transition-colors duration-200 ${i === at ? "bg-cyan" : "bg-line-strong"}`} />}
            </span>
            <span className={`text-[12px] leading-tight ${i === at ? "font-semibold" : "text-ink-2"}`}>{label}</span>
          </li>))}
      </ol>
      {busy && <div className="mt-2.5 flex min-h-6 flex-wrap justify-center gap-1.5">{files.map((f) => <motion.span key={f.id} initial={{ opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.16 }} className="chip !h-6 max-w-[240px]"><CategoryIcon category={f.category} size={13} /><span className="truncate">{f.name}</span></motion.span>)}</div>}
    </div>
  );
}

function FolderRow({ f }: { f: Folder }) {
  const estimate = useIndex()?.folder_eta?.[f.id];
  const qc = useQueryClient();
  const go = useNavigate();
  const [ask, setAsk] = useState<"remove" | "rebuild" | null>(null);
  const [opts, setOpts] = useState(false);
  const done = () => ["folders", "stats", "index"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
  const run = async (fn: () => Promise<unknown>, msg: string) => { try { await fn(); toast(msg); done(); } catch (e) { problem(e); } finally { setAsk(null); } };
  const n = f.status.indexed ?? 0;
  const parts = [`${n.toLocaleString()} searchable`, f.status.pending && `${f.status.pending} waiting`, f.status.failed && `${f.status.failed} with problems`, f.status.unsupported && `${f.status.unsupported} unsupported`, f.status.skipped && `${f.status.skipped} skipped`].filter(Boolean).join(", ");
  return (
    <li className="row-hover flex items-center gap-2 px-3 py-1.5">
      <div className="min-w-0 flex-1"><div className="flex items-center gap-2"><span className="truncate text-[14px] font-semibold">{f.label}</span><span className="chip" title={f.kind === "drive" ? "Included via automatic storage discovery" : f.kind === "file" ? "Added individually" : f.kind === "pages" ? "Managed by MindSearch" : "Added explicitly by you; watched for changes regardless of drive exclusions"}>{f.kind === "drive" ? "Automatic" : f.kind === "file" ? "Imported" : f.kind === "pages" ? "Web" : "Added folder"}</span>{f.paused && <span className="chip !h-5 text-xs"><Pause size={10} />Paused</span>}{!f.available && <span className="chip !h-5 text-xs text-warn"><Unplug size={11} />Not connected</span>}</div><p className="faint truncate text-xs" title={f.path}>{f.path}</p>
        <p className="muted text-[12.5px]">{count(f.files, "file")} discovered &middot; {parts || "Nothing found yet"}. <span className="faint">{bytes(f.size)}{f.last_scan_at ? `, checked ${ago(f.last_scan_at)}` : ""}</span></p>
        {(f.elapsed != null || !!f.status.pending) && <dl className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-[11.5px] text-ink-2">
          <div><dt className="inline faint">Elapsed: </dt><dd className="inline tnum font-medium text-cyan">{f.elapsed != null ? duration(f.elapsed) : "Calculating..."}</dd></div>
          <div><dt className="inline faint">Avg/file: </dt><dd className="inline tnum font-medium">{formatSeconds(f.avg_seconds)}</dd></div>
          <div><dt className="inline faint">Throughput: </dt><dd className="inline tnum font-medium">{f.per_minute != null ? `${f.per_minute.toFixed(1)} files/min` : "Calculating..."}</dd></div>
          {!!f.status.pending && <div><dt className="inline faint">ETA: </dt><dd className="inline tnum font-medium text-cyan">{estimate ? `~${duration(estimate)}` : "Calculating..."}</dd></div>}
        </dl>}
        {!f.available && <p className="text-[13px]">{f.note ? `${f.note.replace(/\.$/, "")}. ` : "Reconnect the drive to update it. "}What was indexed is kept and stays searchable.</p>}{f.kind === "pages" && <p className="faint text-xs">Text of web pages you chose to keep. This folder belongs to MindSearch.</p>}</div>
      <IconButton label={f.paused ? "Resume this folder" : "Pause this folder"} onClick={() => run(() => api.patch(`/folders/${f.id}`, { paused: !f.paused }), f.paused ? "Folder resumed" : "Folder paused")}>{f.paused ? <Play size={16} /> : <Pause size={16} />}</IconButton>
      <Menu align="right" width={230} label={`Options for ${f.label}`} trigger={({ props }) => <button className="btn" {...props}>Options<ChevronDown size={13} /></button>}>
        <MenuItem icon={RefreshCw} onSelect={() => run(() => api.post(`/folders/${f.id}/scan`), "Checking for changes")}>Check for changes</MenuItem><MenuItem icon={Settings2} onSelect={() => setOpts(true)}>Name and exclusions</MenuItem><MenuItem icon={FolderPlus} onSelect={() => go(`/ask?folder=${f.id}`)}>Ask about this folder</MenuItem><MenuItem icon={RotateCcw} onSelect={() => setAsk("rebuild")}>Rebuild its index</MenuItem><MenuItem icon={FolderX} danger onSelect={() => setAsk("remove")}>Remove from library</MenuItem>
      </Menu>
      <Confirm open={ask === "remove"} onClose={() => setAsk(null)} title={`Remove “${f.label}” from the library?`} action="Remove from library" onConfirm={() => run(() => api.del(`/folders/${f.id}`), "Folder removed from the library")} body={<>MindSearch will forget these {count(f.files, "file")}: their text, connections, tags and places in collections. <strong className="text-ink">The folder and its files stay on your disk, untouched.</strong></>} />
      <Confirm open={ask === "rebuild"} onClose={() => setAsk(null)} title={`Rebuild the index of “${f.label}”?`} action="Rebuild index" onConfirm={() => run(() => api.post(`/folders/${f.id}/rebuild`), "Rebuilding")} body={`All ${count(f.files, "file")} will be read again. Collections, favourites and tags are kept. Until it finishes, some files will be missing from search.`} />
      <FolderOptions f={f} open={opts} onClose={() => setOpts(false)} onSaved={done} />
    </li>
  );
}

function FolderOptions({ f, open, onClose, onSaved }: { f: Folder; open: boolean; onClose: () => void; onSaved: () => void }) {
  const [v, set] = useState({ label: "", dirs: "", exts: "" });
  useEffect(() => { if (open) set({ label: f.label, dirs: f.excluded_dirs.join("\n"), exts: f.excluded_extensions.join(", ") }); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => { try { await api.patch(`/folders/${f.id}`, { label: v.label.trim() || f.label, excluded_dirs: v.dirs.split("\n").map((x) => x.trim()).filter(Boolean), excluded_extensions: v.exts.split(/[,\s]+/).filter(Boolean) }); toast("Folder settings saved"); onSaved(); onClose(); } catch (e) { problem(e); } };
  return (
    <Dialog open={open} onClose={onClose} title="Name and exclusions" width={460} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={save}>Save</button></>}>
      <div className="flex flex-col gap-4 text-[13px]"><label>Name in MindSearch<input className="field mt-1 w-full" value={v.label} onChange={(e) => set({ ...v, label: e.target.value })} /></label><label>Folders to leave out, one per line<textarea className="field mt-1 !h-28 w-full py-2 font-mono !text-xs" placeholder={"Private\nBackups/2019"} value={v.dirs} onChange={(e) => set({ ...v, dirs: e.target.value })} /><span className="faint">A name such as Private matches at any depth. A path such as Backups/2019 matches only there.</span></label><label>File types to leave out<input className="field mt-1 w-full" placeholder=".log, .tmp" value={v.exts} onChange={(e) => set({ ...v, exts: e.target.value })} /></label></div>
    </Dialog>
  );
}

const TABS = [["failed", "Problems"], ["unsupported", "Unsupported"], ["skipped", "Skipped"], ["pending", "Waiting"], ["indexed", "Indexed"]] as const;
const ERROR_CATEGORIES: Record<string, string> = {
  timeout: "Timeout", format_mismatch: "Format mismatch", archive: "Archive", password_protected: "Password protected",
  permission: "Permission / locked", empty: "Empty file", size_limit: "Size limit", corrupted: "Damaged / unreadable",
  storage: "Storage", unsupported: "Unsupported", other: "Other",
};
const formatSeconds = (n?: number | null) => n == null ? "Calculating..." : n < 60 ? n.toFixed(2) + " s" : duration(n);
const formatTiming = (n?: number | null) => n == null ? "Unavailable" : n < 60 ? n.toFixed(2) + " s" : duration(n);
type ArchiveEntryStats = { processed: number; failed: number; slow_entries: { entry: string; seconds: number }[]; failed_entries: { entry: string; reason: string }[]; skipped: Record<string, number> };
type FileRecord = { file_id: number; name: string; folder?: string; path: string; category: Category; stage: string; status: string; size: number; reason: string | null; error_category?: string | null; queued: number | null; started: number | null; finished: number | null; seconds: number | null; wait_seconds: number | null; entry_stats?: ArchiveEntryStats };
function FilesByStatus({ status }: { status: Record<string, number> }) {
  type S = (typeof TABS)[number][0];
  const [tab, setTab] = useState<S | null>(null);
  const cur = tab ?? (status.pending ? "pending" : "indexed");
  const [filters, set] = useState({ q: "", folder_id: "", stage: "", error_category: "", minimum: "", ext: "", sort: "recent" });
  const [offset, page] = useState(0);
  const [detail, inspect] = useState<FileRecord | null>(null);
  const [exportReq, setExportReq] = useState<ExportRequest | null>(null);
  const fileActions = useFileActions();
  const folders = useGet<Folder[]>(["folders"], "/folders");
  const active = useIndex();
  const query = new URLSearchParams({ status: cur });
  for (const [k, v] of Object.entries(filters)) if (v && !(k === "sort" && v === "recent")) query.set(k, k === "ext" && !v.startsWith(".") ? "." + v : v);
  const url = "/index/files?" + query;
  const { data, error, refetch } = useGet<{ total: number; files: FileRecord[] }>(["index-files", url, offset], url + "&limit=100&offset=" + offset);
  useEffect(() => {
    if (active?.state !== "working") return;
    const timer = setInterval(() => void refetch(), 3000);
    return () => clearInterval(timer);
  }, [active?.state, refetch]);
  const open = useUI((s) => s.openPreview);
  const retry = useRetry();
  function filter(k: keyof typeof filters, v: string) { page(0); set((prev) => ({ ...prev, [k]: v })); }
  const stamp = (n: number | null) => n ? new Date(n * 1000).toLocaleString() : "Unavailable";
  return <section className="panel col-span-12">
    <div className="flex flex-wrap items-center gap-2 p-3"><h2 className="h2">Files</h2>
      <Segmented label="Status" value={cur} onChange={(v: S) => { page(0); setTab(v); set((prev) => ({ ...prev, stage: "", error_category: "" })); }} options={TABS.map(([value, l]) => ({ value, label: l + " " + (status[value] ?? 0).toLocaleString() }))} />
      <div className="ml-auto flex items-center gap-1.5">
        <button className="btn" onClick={() => setExportReq({
          title: `Export ${TABS.find((t) => t[0] === cur)?.[1] ?? cur} report`,
          defaultName: `mindsearch-index-${cur}`,
          kind: "index_files",
          formats: ["csv", "xlsx", "json", "jsonl", "pdf"],
          params: {
            status: cur,
            folder_id: filters.folder_id ? Number(filters.folder_id) : null,
            ext: filters.ext,
            stage: filters.stage,
            error_category: filters.error_category,
            q: filters.q,
            minimum: Number(filters.minimum) || 0,
            sort: filters.sort,
          },
        })}><Download size={14} />Export report…</button>
      </div>
    </div>
    <div className="flex flex-wrap gap-2 px-3 pb-2">
      <input className="field w-44" aria-label="Filter these files" placeholder="Filter by name" value={filters.q} onChange={(e) => filter("q", e.target.value)} />
      <select className="field max-w-52" aria-label="Folder" value={filters.folder_id} onChange={(e) => filter("folder_id", e.target.value)}><option value="">All locations</option>{folders.data?.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}</select>
      <input className="field w-28" aria-label="Extension" placeholder="Type (.pdf)" value={filters.ext} onChange={(e) => filter("ext", e.target.value)} />
      <input className="field w-32" type="number" min="0" step="any" aria-label="Minimum processing seconds" placeholder="Min seconds" value={filters.minimum} onChange={(e) => filter("minimum", e.target.value)} />
      <select className="field" aria-label="Sort files" value={filters.sort} onChange={(e) => filter("sort", e.target.value)}>
        <option value="recent">Most recent</option>
        <option value="duration_desc">Longest first</option>
        <option value="duration_asc">Fastest first</option>
        <option value="size_desc">Largest first</option>
        <option value="name">Name (A-Z)</option>
      </select>
      {cur === "failed" && <select className="field" aria-label="Error stage" value={filters.stage} onChange={(e) => filter("stage", e.target.value)}>
        <option value="">All stages</option>
        <option value="discover">Discovery</option>
        <option value="read">Reading</option>
        <option value="recognise">OCR</option>
        <option value="understand">Embedding</option>
        <option value="store">Storage</option>
        <option value="connect">Linking</option>
      </select>}
      {(cur === "failed" || cur === "skipped") && <select className="field" aria-label="Error category" value={filters.error_category} onChange={(e) => filter("error_category", e.target.value)}>
        <option value="">All error categories</option>
        {Object.entries(ERROR_CATEGORIES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      </select>}
    </div>
    {error ? <Failed error={error} retry={refetch} /> : !data ? <Rows /> : <div className="max-h-96 overflow-auto">
      {data.files.map((f) => {
        const running = active?.current.find((c) => c.id === f.file_id);
        const left = running?.expected ? running.expected - (Date.now() / 1000 - running.started) : 0;
        const catLabel = f.error_category ? ERROR_CATEGORIES[f.error_category] ?? f.error_category : null;
        return <div key={f.file_id} className="flex flex-wrap items-center gap-3 border-t border-line px-3 py-2 text-xs">
          <CategoryIcon category={f.category} size={16} />
          <button className="min-w-36 flex-1 truncate text-left" title={f.path} onClick={() => cur === "indexed" ? open({ fileId: f.file_id }) : inspect(f)}>
            <span className="flex items-center gap-1.5">
              <strong className="truncate">{f.name}</strong>
              <span className="faint shrink-0">{bytes(f.size)}</span>
              {catLabel && f.status === "failed" && <span className="rounded bg-bad-soft px-1.5 py-0.5 text-[10.5px] font-medium text-bad shrink-0">{catLabel}</span>}
            </span>
            <span className="muted block truncate">{running?.entry || f.reason || f.path}</span>
          </button>
          <span className="capitalize">{running ? "Reading" : f.stage}</span>
          <span className="tnum">Queue {formatTiming(f.wait_seconds ?? (cur === "pending" && f.queued ? Math.max(0, Date.now() / 1000 - f.queued) : null))}</span>
          <span className="tnum">Processing {formatTiming(f.seconds ?? (running ? Math.max(0, Date.now() / 1000 - running.started) : null))}</span>
          <span className="muted tnum">{cur === "pending" ? (left > 0 ? "ETA ~" + formatTiming(left) : "ETA Calculating...") : stamp(f.finished)}</span>
          <button className="btn !h-7 !px-2" onClick={() => inspect(f)}>Details</button>
          {cur === "failed" && <button className="btn !h-7 !px-2" onClick={() => retry(f.file_id)}>Try again</button>}
        </div>;
      })}
      {!data.files.length && <p className="muted p-3">No matching files.</p>}
    </div>}
    {!!data && data.total > 100 && <div className="flex items-center gap-2 p-2 text-xs"><button className="btn !h-7" disabled={!offset} onClick={() => page(offset - 100)}>Previous</button><span>{offset + 1} – {offset + data.files.length} of {data.total}</span><button className="btn !h-7" disabled={offset + 100 >= data.total} onClick={() => page(offset + 100)}>Next</button></div>}
    <Dialog open={!!detail} title="Processing details" width={540} onClose={() => inspect(null)}>{detail && <div className="space-y-3 break-words text-[13px]">
      <div><strong className="text-[14.5px]">{detail.name}</strong><p className="faint text-xs">{detail.path}</p></div>
      <div className="flex flex-wrap gap-2 text-xs">
        <span className="chip capitalize">{detail.status}</span>
        <span className="chip capitalize">Stage: {detail.stage}</span>
        <span className="chip">{bytes(detail.size)}</span>
        {detail.folder && <span className="chip">{detail.folder}</span>}
        {detail.error_category && <span className="chip !border-bad/40 text-bad">{ERROR_CATEGORIES[detail.error_category] ?? detail.error_category}</span>}
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-lg bg-sunken/50 p-3 text-xs">
        <dt className="faint">Queued</dt><dd className="tnum">{stamp(detail.queued)}</dd>
        <dt className="faint">Started</dt><dd className="tnum">{stamp(detail.started)}</dd>
        <dt className="faint">Completed</dt><dd className="tnum">{stamp(detail.finished)}</dd>
        <dt className="faint">Queue wait</dt><dd className="tnum">{formatTiming(detail.wait_seconds)}</dd>
        <dt className="faint">Processing duration</dt><dd className="tnum">{formatTiming(detail.seconds)}</dd>
      </dl>
      {detail.reason && <div className="rounded-lg border border-bad/30 bg-bad-soft/60 p-3 text-xs"><p className="font-medium">Notes / Error details</p><p className="mt-1">{detail.reason}</p></div>}
      {detail.entry_stats && <div className="rounded-lg border border-line p-3 text-xs space-y-2">
        <p className="font-medium">Archive breakdown: {detail.entry_stats.processed} processed, {detail.entry_stats.failed} failed</p>
        {detail.entry_stats.slow_entries.length > 0 && <div><p className="faint font-medium">Slow entries</p><ul className="mt-1 space-y-0.5 font-mono text-[11px]">{detail.entry_stats.slow_entries.map((e, i) => <li key={i}>{e.entry} ({e.seconds}s)</li>)}</ul></div>}
        {detail.entry_stats.failed_entries.length > 0 && <div><p className="font-medium text-bad">Problematic entries</p><ul className="mt-1 space-y-0.5 font-mono text-[11px]">{detail.entry_stats.failed_entries.slice(0, 20).map((e, i) => <li key={i}>{e.entry}: {e.reason}</li>)}</ul></div>}
      </div>}
      {detail.status === "failed" && <div className="rounded-lg border border-line bg-sunken/40 p-2.5 text-xs space-y-1">
        <p><span className="faint">Detected category:</span> <strong>{detail.error_category ? ERROR_CATEGORIES[detail.error_category] ?? detail.error_category : "Unknown"}</strong></p>
        <p><span className="faint">Recoverable:</span> {detail.error_category === "timeout" || detail.error_category === "permission" ? "Yes — retry once the file is unlocked or ready." : detail.error_category === "format_mismatch" ? "Inspect the real format or re-export as a supported type (.pptx, .pdf, .docx)." : "Check the original file or exclude this type if not needed."}</p>
      </div>}
      {detail.status === "unsupported" && <div className="rounded-lg border border-line bg-sunken/40 p-2.5 text-xs space-y-1">
        <p><span className="faint">Extension:</span> <span className="font-mono">{detail.name.includes(".") ? "." + detail.name.split(".").pop()?.toLowerCase() : "(none)"}</span></p>
        <p><span className="faint">Status:</span> Format is not currently supported for full-text extraction.</p>
        <p><span className="faint">Recommended action:</span> Convert to PDF, DOCX, PPTX, TXT, or CSV if you need its contents searchable, or open the original file directly.</p>
      </div>}
      <p className="muted text-xs">Processing runs through searchable storage. Shared model embedding and relationship linking are tracked at the job level. All timestamps use your local system timezone.</p>
      <div className="flex flex-wrap gap-2">
        {(detail.status === "failed" || detail.status === "unsupported" || detail.status === "skipped") && <button className="btn btn-primary" onClick={() => { retry(detail.file_id); inspect(null); }}><RotateCcw size={14} />Retry this file</button>}
        <button className="btn" onClick={() => fileActions.open(detail.file_id)}><ExternalLink size={14} />Open original</button>
        <button className="btn" onClick={() => fileActions.copyPath(detail.path)}>Copy path</button>
      </div>
    </div>}</Dialog>
    <ExportDialog request={exportReq} onClose={() => setExportReq(null)} />
  </section>;
}

const STEPS: [string, string][] = [["found", "New or changed files found"], ["moved", "Recognised as moved or renamed"], ["checked", "Files compared with the index"], ["known", "Same content as before, not read again"], ["read", "Files read"], ["recognised", "With text recognised in pictures"], ["pictures", "With pictures understood"], ["passages", "Passages made"], ["vectors", "Vectors calculated"], ["stored", "Files stored"]];
const AT: Record<string, string> = { read: "while reading", recognise: "while recognising text", understand: "while working out the meaning", store: "while storing", connect: "while linking knowledge", discover: "while looking for files" };
/** What a run really did, counted as it happened. */
function JobDetail({ j }: { j: Job }) {
  const steps = STEPS.filter(([k]) => j.steps?.[k]), bad = Object.entries(j.problems ?? {});
  return <div className="flex flex-wrap gap-x-10 gap-y-3">{steps.length ? <dl className="grid grid-cols-[auto_auto] gap-x-4 gap-y-0.5">{steps.map(([k, l]) => <div key={k} className="contents"><dt className="muted">{l}</dt><dd className="text-right font-medium">{j.steps![k].toLocaleString()}</dd></div>)}</dl> : <p className="muted">{j.processed ? "This run was made before MindSearch counted its steps." : "Nothing had changed."}</p>}
    <div className="muted flex flex-col gap-0.5">{bad.map(([k, n]) => <p key={k} className="text-bad">{count(n, "problem")} {AT[k] ?? `at “${k}”`}</p>)}{!!j.retries && <p>Continued {j.retries === 1 ? "once" : `${j.retries} times`} after an interruption</p>}{j.detail && <p>{j.detail}</p>}{!!j.updated_at && !j.finished_at && <p>Last saved {ago(j.updated_at)}</p>}</div></div>;
}

export function Jobs({ limit = 8 }: { limit?: number }) {
  const { data } = useGet<Job[]>(["jobs", limit], `/index/jobs?limit=${limit}`);
  const app = useApp();
  const [open, setOpen] = useState<number | null>(null);
  if (!data?.length) return null;
  const word: Record<string, string> = { completed: "Finished", problems: "Finished, some files had problems", paused: "Paused", cancelled: "Stopped by you", interrupted: "Interrupted, continued later", failed: "Failed", running: "Running" };
  const most = Math.max(1, ...data.map((j) => j.processed));
  return (
    <section className="panel col-span-12 pb-1"><h2 className="h2 px-3 pt-2.5 pb-1">Recent runs</h2><div className="overflow-x-auto"><table className="w-full min-w-[720px] text-[12.5px]"><thead><tr className="faint text-left text-[11.5px]">{["Started", "What", "Read", "Problems", "Skipped", "Removed", "Took", "Result"].map((h) => <th key={h} className="px-3 py-1 font-medium">{h}</th>)}</tr></thead><tbody>{data.map((j) => <Fragment key={j.id}><tr className="row-hover cursor-pointer border-t border-line/60" onClick={() => setOpen(open === j.id ? null : j.id)}><td className="px-3 py-1 whitespace-nowrap">{dateTime(j.started_at)}</td><td className="px-3">{j.kind[0].toUpperCase() + j.kind.slice(1)}{j.folder ? `, ${j.folder}` : ""}</td><td className="tnum px-3"><span className="flex items-center gap-2"><span className="w-9">{j.processed}</span><span className="h-1.5 rounded-full bg-cyan/70" style={{ width: Math.max(j.processed ? 3 : 0, (90 * j.processed) / most) }} /></span></td><td className={`tnum px-3 ${j.failed ? "text-bad" : ""}`}>{j.failed}</td><td className="tnum px-3">{j.skipped}</td><td className="tnum px-3">{j.removed}</td><td className="tnum px-3 whitespace-nowrap">{j.finished_at ? duration(j.finished_at - j.started_at) : ""}</td><td className="px-3"><button aria-expanded={open === j.id} className="inline-flex items-center gap-1 text-left">{word[j.status] ?? j.status}<ChevronDown size={12} className={`text-ink-3 transition-transform ${open === j.id ? "rotate-180" : ""}`} /></button></td></tr>{open === j.id && <tr><td colSpan={8} className="bg-sunken/40 px-3 py-2"><JobDetail j={j} /></td></tr>}</Fragment>)}</tbody></table></div>{app?.mode === "docker" && <p className="faint px-3 py-1.5 text-xs">In Docker, changes on your computer are found by checking the folders every couple of minutes.</p>}</section>
  );
}
