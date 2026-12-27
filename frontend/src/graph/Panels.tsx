import { ArrowDownUp, ArrowUpRight, Crosshair, Eye, Pin, PinOff, FoldHorizontal as Fold, FolderPlus, GitCommitHorizontal, MessageCircleQuestion, Route, Scale, Search, UnfoldHorizontal as Unfold, X } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { CategoryIcon, EASE, Empty, Failed, FileThumb, IconButton, Rows, Spinner } from "@/components/ui";
import { bytes, count, date, parent, where } from "@/lib/format";
import { useGet } from "@/lib/hooks";
import { useUI } from "@/lib/store";
import type { Category, CompareCard, CompareData, FileInfo, GLink, NodeDetail, PathData } from "@/lib/types";
import { Dot, Finder } from "./Finder";
import { EDGES, TYPES } from "./meta";

const filesFilter = (ids: number[]) => `/?f=${encodeURIComponent(JSON.stringify({ file_ids: ids }))}`;

/** Everything known about one item: what it is, what it is connected to, and
 *  the passage in your files that each connection comes from. */
export function Inspector({ id, onPick, onExpand, onFold, onCentre, onPath, onClose, pinned, onPin, focused }: { id: number; pinned: boolean; onPin?: () => void; focused: boolean; onPick: (id: number) => void; onExpand: () => void; onFold: () => void; onCentre: () => void; onPath: () => void; onClose: () => void }) {
  const q = useGet<NodeDetail>(["graph-node", id], `/graph/node/${id}`, { keep: true });
  const n = q.data;
  const { openPreview, setFocus, focus } = useUI();
  const go = useNavigate();
  const { data: file } = useGet<FileInfo>(["file", n?.file_id], n && n.id === id && n.file_id ? `/files/${n.file_id}` : null);
  if (q.error) return <><div className="flex justify-end p-2"><IconButton label="Close inspector" onClick={onClose}><X size={16} /></IconButton></div><Empty title="This item is gone">The files that mentioned it were changed or removed.</Empty></>;
  if (!n || n.id !== id) return <div className="p-4"><Rows /></div>;
  const isFile = n.file_id !== null;
  const files = [...new Map(n.links.map((l) => [l.source_file_id, l])).values()];
  const groups = Object.entries(n.links.reduce<Record<string, GLink[]>>((a, l) => { (a[isFile ? l.type : "files"] ??= []).push(l); return a; }, {})).sort((a, b) => b[1].length - a[1].length);
  const evidence = (l: GLink) => openPreview({ fileId: l.source_file_id, query: l.node.file_id === null ? l.node.name : n.name, passage: l.chunk_id ? { chunk_id: l.chunk_id, page: l.page, line: l.line } : undefined, tab: "preview" });
  const facts = file && [bytes(file.size), `changed ${date(file.modified)}`, file.content?.pages ? count(file.content.pages, file.category === "presentation" ? "slide" : file.category === "spreadsheet" ? "sheet" : "page") : null, file.image ? `${file.image.width} × ${file.image.height}` : null].filter(Boolean).join(", ");
  const canFocus = !isFile && (n.type === "project" || n.type === "topic") && focus?.id !== n.id;
  return (
    <div className="flex h-full flex-col">
      <header className="border-b border-line px-3.5 pt-3 pb-2.5">
        <div className="flex items-start gap-2"><span className="mt-[5px]"><Dot type={n.type} size={11} /></span><div className="min-w-0 flex-1"><h2 className="text-[15px] leading-snug font-semibold break-words">{n.name}</h2><p className="faint text-xs">{isFile ? count(n.links.length, "connection") : `${TYPES[n.type].one} in ${count(n.file_count, "file")}`}</p></div><IconButton label="Close inspector" className="-mt-1 -mr-1.5" onClick={onClose}><X size={16} /></IconButton></div>
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {isFile ? <button className="btn btn-primary" onClick={() => openPreview({ fileId: n.file_id! })}><Eye size={14} />Preview</button> : <button className="btn btn-primary" onClick={() => go(filesFilter(files.map((l) => l.source_file_id)))}><Search size={14} />Show these files</button>}
          <button className="btn" onClick={onExpand}><Unfold size={14} />Expand</button><button className="btn" onClick={onFold}><Fold size={14} />Fold</button>
          <span className="flex"><IconButton label={focused ? "Stop focusing" : "Focus the camera on this"} aria-pressed={focused} onClick={onCentre}><Crosshair size={15} /></IconButton>{onPin && <IconButton label={pinned ? "Unpin" : "Pin in place"} aria-pressed={pinned} onClick={onPin}>{pinned ? <PinOff size={15} /> : <Pin size={15} />}</IconButton>}<IconButton label="Find a path from here" onClick={onPath}><Route size={15} /></IconButton><IconButton label="Ask about this" onClick={() => go(`/ask?files=${isFile ? n.file_id : files.slice(0, 60).map((l) => l.source_file_id).join(",")}`)}><MessageCircleQuestion size={15} /></IconButton></span>
        </div>
        {canFocus && <button className="link mt-2 text-xs" onClick={() => setFocus({ kind: n.type as "project" | "topic", id: n.id, name: n.name })}>Focus the whole workspace on this {n.type}</button>}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-3.5 py-2.5">
        {isFile && <button className="mb-1.5 block w-full" aria-label={`Preview ${n.name}`} onClick={() => openPreview({ fileId: n.file_id! })}><FileThumb rich file={{ file_id: n.file_id!, name: n.name, category: n.meta.category, ext: n.meta.ext }} className="h-32 w-full rounded-lg ring-1 ring-line" fit="contain" /></button>}
        {isFile && file && <p className="faint mb-3 text-xs">{facts}<br />{[file.folder, parent(file.rel_path)].filter(Boolean).join(" / ")}</p>}
        {groups.map(([k, ls]) => (
          <section key={k} className="mb-3"><h3 className="h2 mb-0.5 flex items-baseline gap-2">{isFile ? (k === "REFERENCES" ? "Refers to, or is referred to by" : EDGES[k]) : "Where it appears"}<span className="faint tnum text-xs font-normal">{ls.length}</span></h3>
            <ul className="flex flex-col">{ls.slice(0, 40).map((l) => (
              <li key={l.edge_id} className="row-hover -mx-2 rounded-lg px-2 py-1.5">
                <div className="flex items-center gap-2"><Dot type={l.node.type} size={8} /><button className="min-w-0 flex-1 truncate text-left font-medium hover:underline" onClick={() => onPick(l.node.id)}>{l.node.name}</button>{l.score !== null && <span className="faint tnum text-xs" title={l.score_kind ?? ""}>{l.score.toFixed(2)}</span>}{l.mentions !== null && l.mentions > 1 && <span className="faint tnum text-xs">{l.mentions} times</span>}</div>
                {l.evidence && <p className="muted mt-0.5 line-clamp-3 pl-4 text-[12.5px]">{l.chunk_id ? `“${l.evidence}”` : l.evidence}</p>}
                {l.chunk_id && <button className="link mt-0.5 inline-flex items-center gap-1 pl-4 text-xs" onClick={() => evidence(l)}>{l.source_name}{where(l) && `, ${where({ page: l.page, line: l.page ? null : l.line })}`}<ArrowUpRight size={12} /></button>}
              </li>))}</ul></section>
        ))}
        {n.similar.length > 0 && <section className="mb-3"><h3 className="h2 mb-1.5">Often found in the same files</h3><div className="flex flex-wrap gap-1.5">{n.similar.map((s) => <button key={s.id} className="chip" onClick={() => onPick(s.id)}>{s.name}<span className="faint tnum">{s.shared_files}</span></button>)}</div></section>}
        {isFile && <RelatedFiles file={n.file_id!} />}
      </div>
    </div>
  );
}

export function RelatedFiles({ file }: { file: number }) {
  const { data } = useGet<{ file_id: number; similarity: number; shared: { name: string }[]; file: { name: string; category: Category; ext?: string } }[]>(["related", file], `/files/${file}/related?limit=6`);
  const open = useUI((s) => s.openPreview);
  if (!data?.length) return null;
  return <section><h3 className="h2 mb-1">Similar files and what they share</h3><ul>{data.map((r) => <li key={r.file_id}><button data-file={r.file_id} className="row-hover -mx-2 flex w-[calc(100%+16px)] items-center gap-2 rounded-lg px-2 py-1 text-left" onClick={() => open({ fileId: r.file_id })}><CategoryIcon category={r.file.category} /><span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-medium">{r.file.name}</span><span className="faint block truncate text-xs">{r.shared.map((s) => s.name).slice(0, 4).join(", ")}</span></span><span className="faint tnum text-xs" title="Cosine similarity">{r.similarity.toFixed(2)}</span></button></li>)}</ul></section>;
}

/** Several items side by side: what they share and what only one of them has. */
export function Several({ ids, onPick, onDrop, onPath, onClose }: { ids: number[]; onPick: (id: number) => void; onDrop: (id: number) => void; onPath: () => void; onClose: () => void }) {
  const go = useNavigate();
  const collect = useUI((s) => s.collect);
  const few = ids.length <= 6;
  const q = useGet<CompareData>(["graph", "compare", ids], few ? `/graph/compare?ids=${ids.join(",")}` : null, { keep: true });
  const d = q.data;
  const files = d?.items.map((i) => i.file_id).filter((x): x is number => x !== null) ?? [];
  const Chips = ({ list }: { list: CompareCard[] }) => <div className="flex flex-wrap gap-1.5">{list.map((c) => <button key={c.id} className="chip" title={TYPES[c.type]?.one} onClick={() => onPick(c.id)}><Dot type={c.type} size={8} /><span className="max-w-[210px] truncate">{c.name}</span></button>)}</div>;
  return (
    <div className="flex h-full flex-col">
      <header className="border-b border-line px-3.5 pt-3 pb-2.5"><div className="flex items-center justify-between"><h2 className="text-[15px] font-semibold">{count(ids.length, "item")} selected</h2><IconButton label="Clear selection" className="-mr-1.5" onClick={onClose}><X size={16} /></IconButton></div>
        <div className="mt-2 flex flex-wrap gap-1.5">{ids.length === 2 && <button className="btn btn-primary" onClick={onPath}><Route size={14} />Find the path between them</button>}{files.length > 0 && <button className="btn" onClick={() => collect(files)}><FolderPlus size={14} />Add {count(files.length, "file")} to collection</button>}{files.length >= 2 && files.length <= 6 && <button className="btn" onClick={() => go(`/ask?files=${files.join(",")}&compare=1`)}><Scale size={14} />Compare texts</button>}</div></header>
      <div className="min-h-0 flex-1 overflow-y-auto px-3.5 py-2.5">
        {!few ? <p className="muted">Select up to six items to compare them.</p> : q.error ? <Failed error={q.error} retry={q.refetch} /> : !d ? <Rows n={4} /> : <>
          <ul className="mb-3">{d.items.map((i) => <li key={i.id} className="row-hover -mx-2 flex items-center gap-2 rounded-lg px-2 py-1"><Dot type={i.type} /><button className="min-w-0 flex-1 truncate text-left font-medium" onClick={() => onPick(i.id)}>{i.name}</button><span className="faint tnum text-xs">{count(i.connections, "connection")}</span><button aria-label={`Unselect ${i.name}`} className="grid h-5 w-5 place-items-center rounded-md text-ink-3 hover:bg-ink/10" onClick={() => onDrop(i.id)}><X size={12} /></button></li>)}</ul>
          {d.direct.length > 0 && <section className="mb-3"><h3 className="h2 mb-1">Linked directly</h3><ul className="muted text-[12.5px]">{d.direct.map((x) => <li key={`${x.a}-${x.b}`}>{d.items.find((i) => i.id === x.a)?.name} and {d.items.find((i) => i.id === x.b)?.name}: {EDGES[x.type]?.toLowerCase()}</li>)}</ul></section>}
          <section className="mb-3"><h3 className="h2 mb-1.5">{d.items.length > 2 ? "Connected to all of them" : "Connected to both"}</h3>{d.shared.length ? <Chips list={d.shared} /> : <p className="muted text-[12.5px]">Nothing in your files connects to every one of them.</p>}</section>
          {d.partly.length > 0 && <section className="mb-3"><h3 className="h2 mb-1.5">Connected to some of them</h3><Chips list={d.partly} /></section>}
          {d.items.map((i) => (d.unique[i.id]?.length ?? 0) > 0 && <section key={i.id} className="mb-3"><h3 className="h2 mb-1.5">Only {i.name}</h3><Chips list={d.unique[i.id].slice(0, 16)} />{d.unique[i.id].length > 16 && <p className="faint mt-1 text-xs">and {d.unique[i.id].length - 16} more</p>}</section>)}
        </>}
      </div>
    </div>
  );
}

type End = { id: number; name: string; type: string } | null;
/** Two items, and the chain of real relationships between them. */
export function PathPanel({ a, b, setEnds, onTrail, onPick, onClose }: { a: End; b: End; setEnds: (a: End, b: End) => void; onTrail: (d: PathData | null, i: number) => void; onPick: (id: number) => void; onClose: () => void }) {
  const q = useGet<PathData>(["graph", "path", a?.id, b?.id], a && b ? `/graph/path?a=${a.id}&b=${b.id}` : null);
  const [i, setI] = useState(0);
  const open = useUI((s) => s.openPreview);
  useEffect(() => { setI(0); }, [a?.id, b?.id]);
  useEffect(() => { onTrail(q.data?.paths.length ? q.data : null, i); }, [q.data, i]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onTrail(null, 0), []); // eslint-disable-line react-hooks/exhaustive-deps
  const names = new Map(q.data?.nodes.map((n) => [n.id, n]));
  const path = q.data?.paths[i];
  const Row = ({ label, v, set }: { label: string; v: End; set: (e: End) => void }) => <div className="flex items-center gap-2"><span className="faint w-9 text-xs">{label}</span>{v ? <span className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg border border-line bg-surface px-2.5 text-[13px] font-medium"><Dot type={v.type} /><span className="min-w-0 flex-1 truncate">{v.name}</span><button aria-label={`Choose another start or end instead of ${v.name}`} onClick={() => set(null)}><X size={13} /></button></span> : <Finder className="flex-1" label={`${label} item`} placeholder="Topic, person or file" onPick={set} />}</div>;
  return (
    <div className="flex h-full flex-col">
      <header className="border-b border-line px-3.5 pt-3 pb-3"><div className="mb-2 flex items-center justify-between"><h2 className="text-[15px] font-semibold">How are two things connected?</h2><IconButton label="Close path finder" className="-mr-1.5" onClick={onClose}><X size={16} /></IconButton></div>
        <div className="flex items-center gap-1.5"><div className="flex min-w-0 flex-1 flex-col gap-1.5"><Row label="From" v={a} set={(e) => setEnds(e, b)} /><Row label="To" v={b} set={(e) => setEnds(a, e)} /></div><IconButton label="Swap" disabled={!a && !b} onClick={() => setEnds(b, a)}><ArrowDownUp size={15} /></IconButton></div></header>
      <div className="min-h-0 flex-1 overflow-y-auto px-3.5 py-2.5">
        {!a || !b ? <p className="muted text-[13px]">Choose two items here, or click them in the graph. MindSearch follows the relationships it found in your files and shows the passage behind every step.</p>
          : q.isLoading ? <p className="muted flex items-center gap-2"><Spinner />Following connections</p> : q.error ? <Failed error={q.error} retry={q.refetch} />
            : !path ? <Empty icon={Route} title="Not connected">{q.data?.reason}.</Empty> : <>
              {q.data!.paths.length > 1 && <div className="mb-2 flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="Paths">{q.data!.paths.map((p, k) => <button key={k} role="radio" aria-checked={k === i} className={`chip ${k === i ? "chip-on" : ""}`} onClick={() => setI(k)}>{k ? "Another way" : "Shortest"}, {count(p.steps.length, "step")}</button>)}</div>}
              <ol key={i} aria-label="Path">{path.nodes.map((id, k) => { const n = names.get(id), s = path.steps[k]; return (
                <motion.li key={id} initial={{ opacity: 0, x: 8 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.2, delay: k * 0.04, ease: EASE }}>
                  <button className="row-hover -mx-2 flex w-[calc(100%+16px)] items-center gap-2 rounded-lg px-2 py-1 text-left font-semibold" onClick={() => onPick(id)}><Dot type={n?.type ?? ""} size={12} /><span className="min-w-0 flex-1 truncate">{n?.name}</span><span className="faint text-xs font-normal">{TYPES[n?.type ?? ""]?.one}</span></button>
                  {s && <div className="my-0.5 ml-[5px] border-l-2 border-cyan/50 py-1 pl-4"><p className="flex items-center gap-1.5 text-[12.5px] font-medium text-cyan"><GitCommitHorizontal size={13} />{EDGES[s.type]}{s.score !== null && <span className="faint tnum font-normal">similarity {s.score.toFixed(2)}</span>}</p>{s.evidence && <p className="muted mt-0.5 line-clamp-3 text-[12.5px]">{s.chunk_id ? `“${s.evidence}”` : s.evidence}</p>}
                    <button className="link inline-flex items-center gap-1 text-xs" onClick={() => open({ fileId: s.source_file_id, passage: s.chunk_id ? { chunk_id: s.chunk_id, page: s.page, line: s.line } : undefined })}>{s.source_name}{where({ page: s.page, line: s.page ? null : s.line }) && `, ${where({ page: s.page, line: s.page ? null : s.line })}`}<ArrowUpRight size={12} /></button></div>}
                </motion.li>); })}</ol></>}
      </div>
    </div>
  );
}
