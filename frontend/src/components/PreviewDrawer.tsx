import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Copy, Download, ExternalLink, EyeOff, FolderOpen, FolderPlus, Images, Maximize2, MessageCircleQuestion, Minimize2, Search, Star, Waypoints, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "@/lib/api";
import { bytes, count, date, dateTime, parent, where } from "@/lib/format";
import { useGet } from "@/lib/hooks";
import { problem, useUI, type PreviewTarget } from "@/lib/store";
import type { FileCard, FileInfo, Passage, Preview } from "@/lib/types";
import { Viewer } from "@/viewers";
import { useFileActions } from "./actions";
import { Snippet } from "./ResultItem";
import { CategoryIcon, EASE, Empty, FileThumb, IconButton, privateText, Rows, usePrivate } from "./ui";

export function PreviewDrawer() {
  const target = useUI((s) => s.preview);
  const wide = useUI((s) => s.wide);
  return (
    <AnimatePresence>
      {target && (
        <motion.aside key="drawer" aria-label="Preview" initial={{ x: 40, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 40, opacity: 0, transition: { duration: 0.13 } }} transition={{ duration: 0.22, ease: EASE }}
          className={`fixed top-0 right-0 bottom-0 z-40 flex flex-col border-l border-line bg-surface shadow-pop ${wide ? "left-0" : "w-[min(760px,54vw)] max-lg:w-[min(760px,92vw)] max-sm:left-0 max-sm:w-auto"}`}>
          <Body key={target.fileId} target={target} />
        </motion.aside>
      )}
    </AnimatePresence>
  );
}

function Body({ target }: { target: PreviewTarget }) {
  const { closePreview, openPreview, wide, setWide } = useUI();
  const a = useFileActions();
  const go = useNavigate();
  const hidden = usePrivate(target.fileId);
  const [shown, setShown] = useState(false);
  const { data: file, error } = useGet<FileInfo>(["file", target.fileId], `/files/${target.fileId}`);
  const [tab, setTab] = useState(target.tab ?? "preview");
  const [find, setFind] = useState("");
  const [finding, setFinding] = useState(false);
  const [n, setN] = useState(0);
  const [total, setTotal] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => { if (target.tab) setTab(target.tab); else if (target.passage) setTab("preview"); }, [target]);
  // The passage text is needed to highlight it; results only carry a snippet.
  const { data: passage } = useGet<{ text: string; page: number | null; line: number | null }>(["passage", target.fileId, target.passage?.chunk_id], target.passage?.chunk_id ? `/files/${target.fileId}/passage/${target.passage.chunk_id}` : null, { stale: 60_000 });
  const full: PreviewTarget = passage && target.passage ? { ...target, passage: { ...target.passage, ...passage } } : target;
  const { data, error: broken, isLoading } = useQuery({ queryKey: ["preview", target.fileId], queryFn: () => api.get<Preview>(`/files/${target.fileId}/preview`), retry: false, staleTime: 30_000 });
  const sib = target.siblings ?? [];
  const at = sib.indexOf(target.fileId);
  const move = (d: number) => { const id = sib[at + d]; if (id) openPreview({ fileId: id, query: target.query, siblings: sib }); };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") { e.preventDefault(); setTab("preview"); setFinding(true); requestAnimationFrame(() => input.current?.select()); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const stopFind = () => { setFinding(false); setFind(""); setN(0); };
  if (error) return <div className="relative flex-1"><div className="absolute top-3 right-3"><IconButton label="Close preview" onClick={closePreview}><X size={17} /></IconButton></div><Empty title="This file is no longer in the library">It may have been deleted, moved out of an indexed folder, or its folder was removed.</Empty></div>;
  const covered = hidden && !shown;
  const tabs = [["preview", "Preview"], ["matches", "Matches"], ["details", "Details"], ["history", "History"]] as const;
  return (
    <div ref={root} className="flex min-h-0 flex-1 flex-col">
      <header className="border-b border-line px-4 pt-3">
        <div className="flex items-start gap-2">
          <CategoryIcon category={file?.category ?? "other"} size={18} className="mt-1" />
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[15.5px] font-semibold" title={file?.path}>{file?.name ?? " "}</h2>
            <p className="faint truncate text-xs">{file ? [file.folder, parent(file.rel_path)].filter(Boolean).join(" / ") : " "}</p>
          </div>
          {sib.length > 1 && at >= 0 && <><IconButton label="Previous result" disabled={at <= 0} onClick={() => move(-1)}><ChevronLeft size={17} /></IconButton><IconButton label="Next result" disabled={at >= sib.length - 1} onClick={() => move(1)}><ChevronRight size={17} /></IconButton></>}
          <span className="max-sm:hidden"><IconButton label={wide ? "Smaller preview" : "Full width"} onClick={() => setWide(!wide)}>{wide ? <Minimize2 size={16} /> : <Maximize2 size={16} />}</IconButton></span>
          <IconButton label="Close preview" onClick={closePreview}><X size={17} /></IconButton>
        </div>
        {file && (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <button className="btn btn-primary" onClick={() => a.open(file.file_id)}>{a.native ? <ExternalLink size={14} /> : <Download size={14} />}{a.openLabel}</button>
            {a.native && <button className="btn" onClick={() => a.reveal(file.file_id)}><FolderOpen size={14} />Show in folder</button>}
            <IconButton label="Copy path" onClick={() => a.copyPath(file.path)}><Copy size={15} /></IconButton>
            <IconButton label={file.favourite ? "Remove from favourites" : "Add to favourites"} aria-pressed={file.favourite} onClick={() => a.favourite(file.file_id, !file.favourite)}><Star size={15} className={file.favourite ? "fill-warn text-warn" : ""} /></IconButton>
            <IconButton label="Add to collection" onClick={() => a.collect([file.file_id])}><FolderPlus size={15} /></IconButton>
            <IconButton label="Show relationships" onClick={() => { go(`/graph?file=${file.file_id}`); closePreview(); }}><Waypoints size={15} /></IconButton>
            {file.category === "image" ? <IconButton label="Find similar images" onClick={() => { go(`/visual?like=${file.file_id}`); closePreview(); }}><Images size={15} /></IconButton>
              : <IconButton label="Ask about this file" onClick={() => { go(`/ask?files=${file.file_id}`); closePreview(); }}><MessageCircleQuestion size={15} /></IconButton>}
          </div>
        )}
        <div className="mt-2 flex items-end justify-between">
          <div role="tablist" aria-label="Preview sections" className="-mb-px flex gap-4">
            {tabs.map(([k, label]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`relative pb-2 text-[13px] font-medium ${tab === k ? "text-ink" : "text-ink-2 hover:text-ink"}`}>{label}{tab === k && <motion.span layoutId="drawer-tab" className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-cyan" transition={{ duration: 0.2, ease: EASE }} />}</button>)}
          </div>
          {tab === "preview" && data && (finding ? (
            <div className="mb-1.5 flex items-center gap-1" role="search">
              <input ref={input} autoFocus aria-label="Find in this file" placeholder="Find in this file" value={find} className="field !h-7 w-40" onChange={(e) => { setFind(e.target.value); setN(0); }}
                onKeyDown={(e) => { if (e.key === "Enter") { setN((x) => x + (e.shiftKey ? -1 : 1)); e.preventDefault(); e.stopPropagation(); } if (e.key === "Escape") { stopFind(); e.stopPropagation(); } }} />
              <span className="faint tnum min-w-[52px] text-center text-xs">{find ? (total ? `${(((n % total) + total) % total) + 1} of ${total}` : "none") : ""}</span>
              <button className="btn btn-quiet btn-icon !h-7 !w-7" aria-label="Previous match" onClick={() => setN(n - 1)}><ArrowUp size={14} /></button><button className="btn btn-quiet btn-icon !h-7 !w-7" aria-label="Next match" onClick={() => setN(n + 1)}><ArrowDown size={14} /></button>
              <button className="btn btn-quiet btn-icon !h-7 !w-7" aria-label="Close find" onClick={stopFind}><X size={14} /></button>
            </div>
          ) : <button className="btn btn-quiet mb-1 !h-7 !px-2 text-xs" onClick={() => setFinding(true)}><Search size={13} />Find</button>)}
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-hidden" role="tabpanel">
        {tab === "preview" && covered ? <Empty icon={EyeOff} title="This file may contain private details" action={<button className="btn btn-primary" onClick={() => setShown(true)}>Show it</button>}>It seems to contain {privateText(hidden)}. It is covered so that it does not appear on the screen by accident. You can switch this off in Settings, under Privacy.</Empty> : tab === "preview" && (isLoading || !file ? <div className="p-6"><Rows n={6} h={18} /></div> : broken ? <Empty title="No preview" action={<button className="btn" onClick={() => setTab("details")}>Show details</button>}>{(broken as Error).message}</Empty>
          : data && <Viewer file={file} data={data} target={full} find={find} findIndex={n} onFindCount={setTotal} />)}
        {tab === "matches" && <Matches target={target} file={file} />}
        {tab === "details" && file && <Details file={file} />}
        {tab === "history" && file && <History file={file} />}
      </div>
    </div>
  );
}

function Matches({ target, file }: { target: PreviewTarget; file?: FileInfo }) {
  const open = useUI((s) => s.openPreview);
  const { data, isLoading } = useGet<Passage[]>(["matches", target.fileId, target.query], target.query ? `/files/${target.fileId}/matches?q=${encodeURIComponent(target.query)}` : null);
  if (!target.query) return <Empty title="No search to match">Open this file from a search to see every passage that matches.</Empty>;
  if (isLoading) return <div className="p-5"><Rows /></div>;
  if (!data?.length) return <Empty title="No passage contains these words">This file matched by meaning, by its name or by its picture. The preview shows the closest passage.</Empty>;
  return (
    <ul className="h-full divide-y divide-line overflow-auto px-2">
      {data.map((p) => <li key={p.chunk_id}><button className="row-hover w-full rounded-lg px-3 py-3 text-left" onClick={() => open({ ...target, tab: "preview", passage: p })}><span className="faint mb-1 block text-xs">{where(p, file) || "Text"}</span><Snippet p={p} lines={4} /></button></li>)}
    </ul>
  );
}

function Details({ file }: { file: FileInfo }) {
  const go = useNavigate();
  const qc = useQueryClient();
  const { openPreview, closePreview } = useUI();
  const { data: related } = useGet<{ file_id: number; similarity: number; shared: { type: string; name: string }[]; file: FileCard }[]>(["related", file.file_id], `/files/${file.file_id}/related?limit=6`);
  const [tag, setTag] = useState("");
  const setTags = async (tags: string[]) => { try { await api.put(`/files/${file.file_id}/tags`, { tags }); qc.invalidateQueries({ queryKey: ["file", file.file_id] }); qc.invalidateQueries({ queryKey: ["tags"] }); } catch (e) { problem(e); } };
  const facts: [string, string | null | undefined][] = [
    ["Location", file.path], ["Size", bytes(file.size)], ["Modified", dateTime(file.modified)], ["Created", file.created ? dateTime(file.created) : "Not recorded by this system"], ["Indexed", dateTime(file.last_indexed_at)],
    ["Title", file.content?.title], ["Length", file.content && file.category !== "image" ? [file.content.pages && count(file.content.pages, file.category === "presentation" ? "slide" : file.category === "spreadsheet" ? "sheet" : "page"), file.content.words && count(file.content.words, "word"), count(file.content.passages, "passage")].filter(Boolean).join(", ") : null],
    ["Dimensions", file.image && `${file.image.width} × ${file.image.height} ${file.image.format}`], ["Taken", file.image?.taken_at?.replace("T", ", ")], ["Camera", file.image && [file.image.meta.make, file.image.meta.model].filter(Boolean).join(" ")],
    ["Recognised as", file.image?.visual_type], ["Main colours", file.image?.palette.slice(0, 4).map((c) => c.name).join(", ")], ["Author", file.content?.meta.author], ["Note", file.reason], ["SHA-256", file.content?.sha256],
  ];
  return (
    <div className="h-full overflow-auto px-5 py-4 text-[13px]">
      <dl className="grid grid-cols-[120px_1fr] gap-x-4 gap-y-2">{facts.filter(([, v]) => v).map(([k, v]) => <div key={k} className="contents"><dt className="faint">{k}</dt><dd className="min-w-0 break-words">{v}</dd></div>)}</dl>
      <h3 className="h2 mt-6 mb-2">Tags</h3>
      <div className="flex flex-wrap items-center gap-1.5">
        {file.tags.map((t) => <span key={t} className="chip">{t}<button aria-label={`Remove tag ${t}`} onClick={() => setTags(file.tags.filter((x) => x !== t))}><X size={12} /></button></span>)}
        <form onSubmit={(e) => { e.preventDefault(); if (tag.trim()) { setTags([...file.tags, tag]); setTag(""); } }}><input className="field !h-7 w-32" placeholder="Add a tag" aria-label="Add a tag" value={tag} onChange={(e) => setTag(e.target.value)} /></form>
      </div>
      {file.collections.length > 0 && <><h3 className="h2 mt-6 mb-2">In collections</h3><div className="flex flex-wrap gap-1.5">{file.collections.map((c) => <button key={c.id} className="chip" onClick={() => { go(`/collections/${c.id}`); closePreview(); }}>{c.name}</button>)}</div></>}
      {file.entities.length > 0 && <><h3 className="h2 mt-6 mb-2">Mentions and topics</h3><div className="flex flex-wrap gap-1.5">{file.entities.map((e) => <button key={e.type + e.name} className="chip" title={e.type} disabled={!e.node_id} onClick={() => { go(`/graph?node=${e.node_id}`); closePreview(); }}>{e.name}</button>)}</div></>}
      {file.copies.length > 0 && <><h3 className="h2 mt-6 mb-2">Identical copies</h3><ul className="flex flex-col gap-1">{file.copies.map((c) => <li key={c.file_id}><button className="link text-left break-all" onClick={() => openPreview({ fileId: c.file_id })}>{c.path}</button></li>)}</ul></>}
      {!!related?.length && <><h3 className="h2 mt-6 mb-2">Similar files</h3><ul className="flex flex-col gap-1">{related.map((r) => <li key={r.file_id}><button className="row-hover -mx-2 flex w-[calc(100%+16px)] items-center gap-3 rounded-lg p-2 text-left" onClick={() => openPreview({ fileId: r.file_id })}><FileThumb file={r.file} className="h-10 w-10 shrink-0 rounded-md" /><span className="min-w-0 flex-1"><span className="block truncate font-medium">{r.file.name}</span><span className="faint block truncate text-xs">{r.shared.length ? `Both mention ${r.shared.slice(0, 4).map((s) => s.name).join(", ")}` : "Close in content"}</span></span><span className="faint tnum text-xs" title="Cosine similarity">{r.similarity.toFixed(2)}</span></button></li>)}</ul></>}
    </div>
  );
}

interface Version { id: number; sha256: string; size: number; fs_modified: number; recorded_at: number; has_text: boolean; current: boolean }
function History({ file }: { file: FileInfo }) {
  const { data } = useGet<{ versions: Version[]; history_enabled: boolean }>(["versions", file.file_id, file.last_indexed_at], `/files/${file.file_id}/versions`);
  const [pair, setPair] = useState<[number, number] | null>(null);
  const { data: diff } = useGet<{ available: boolean; message?: string; same_bytes: boolean; lines?: { op: string; text: string }[]; added?: number; removed?: number }>(["diff", pair], pair ? `/versions/diff?a=${pair[0]}&b=${pair[1]}` : null);
  if (!data) return <div className="p-5"><Rows n={3} /></div>;
  return (
    <div className="h-full overflow-auto px-5 py-4 text-[13px]">
      <p className="muted mb-4">{data.versions.length > 1 ? "MindSearch noticed these versions. It records when a file changed, not a copy of the file." : "Only the current version is known. Later changes will be listed here."}{!data.history_enabled && " To compare the text of versions, turn on text history in Settings, under Privacy."}</p>
      <ol className="flex flex-col">
        {data.versions.map((v, i) => { const older = data.versions[i + 1]; return (
          <li key={v.id} className="relative flex gap-3 pb-4 pl-1"><span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${v.current ? "bg-cyan" : "bg-line-strong"}`} />{older && <span className="absolute top-4 bottom-0 left-[7px] w-px bg-line" />}
            <div className="flex-1"><div className="font-medium">{dateTime(v.fs_modified)}{v.current && <span className="faint font-normal">, current</span>}</div><div className="faint text-xs">{bytes(v.size)}, noticed {date(v.recorded_at)}, {v.sha256.slice(0, 12)}</div></div>
            {older && <button className="btn" aria-pressed={pair?.[1] === v.id} onClick={() => setPair([older.id, v.id])}>Compare with previous</button>}</li>); })}
      </ol>
      {pair && diff && (diff.available ? (
        <div className="mt-2 overflow-hidden rounded-lg border border-line font-mono text-[12px]"><div className="muted border-b border-line bg-sunken px-3 py-2 font-sans">{count(diff.added ?? 0, "line")} added, {count(diff.removed ?? 0, "line")} removed</div>{diff.lines!.map((l, i) => <div key={i} className={`flex gap-2 px-3 py-0.5 whitespace-pre-wrap ${l.op === "added" ? "bg-good/14" : l.op === "removed" ? "bg-bad/14" : "text-ink-3"}`}><span aria-label={l.op} className="w-3 shrink-0 select-none">{l.op === "added" ? "+" : l.op === "removed" ? "−" : ""}</span><span className="min-w-0 break-words">{l.text}</span></div>)}</div>
      ) : <p className="rounded-lg bg-sunken p-3">{diff.message}</p>)}
    </div>
  );
}
