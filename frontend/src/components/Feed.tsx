import { ArrowRight, Boxes, FileClock, GitMerge, Hash, Images, Link2, Quote, RefreshCw, Route, Sparkles, Users, type LucideIcon } from "lucide-react";
import { motion } from "motion/react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { ago, count, parent, where } from "@/lib/format";
import { useGet, useScoped } from "@/lib/hooks";
import { useUI } from "@/lib/store";
import { EDGES } from "@/graph/meta";
import type { FeedItem, GLink, NodeDetail, PathData } from "@/lib/types";
import { Dialog, EASE, Empty, Failed, FileThumb, IconButton, Panel, Rows } from "./ui";

const KIND: Record<FeedItem["kind"], { icon: LucideIcon; label: string }> = {
  continue: { icon: ArrowRight, label: "Carry on" }, bridge: { icon: GitMerge, label: "Hidden link" }, thread: { icon: Users, label: "Running thread" }, alike: { icon: Images, label: "Look-alikes" },
  topic: { icon: Hash, label: "Shared topic" }, reference: { icon: Link2, label: "Reference" }, collection: { icon: Boxes, label: "Could be a collection" }, forgotten: { icon: FileClock, label: "Worth a look" },
};

/** Connections found in your own files, each with the reason it is here. */
export function Feed({ limit = 24, compact }: { limit?: number; compact?: boolean }) {
  const q = useScoped<FeedItem[]>(["feed", limit], `/discover/feed?limit=${limit}`, { keep: true });
  const go = useNavigate();
  const { openPreview } = useUI();
  const [why, setWhy] = useState<FeedItem | null>(null);
  const act = (x: FeedItem) => (x.nodes ? { label: "See how", icon: Route, run: () => go(`/graph?path=${x.nodes!.join(",")}`) } : x.node_id ? { label: "In the graph", icon: Route, run: () => go(`/graph?node=${x.node_id}`) } : x.kind === "collection" ? { label: "Review", icon: Boxes, run: () => go("/collections") } : { label: "Relationships", icon: Route, run: () => go(`/graph?file=${x.files[0].file_id}`) });
  return (
    <Panel title="Connections in your files" icon={Sparkles} tone="violet" action={compact ? <button className="btn btn-quiet !h-7 !px-2 text-xs" onClick={() => go("/explore")}>See all</button> : <IconButton label="Look again" className="!h-7 !w-7" onClick={() => q.refetch()}><RefreshCw size={13} className={q.isFetching ? "animate-spin" : ""} /></IconButton>}>
      {q.error ? <Failed error={q.error} retry={q.refetch} /> : !q.data ? <Rows n={3} h={70} /> : !q.data.length ? <Empty title="No connections yet">They appear once a few files that have something in common are indexed.</Empty> : (
        <ul className={`grid gap-2 ${compact ? "grid-cols-3 max-xl:grid-cols-2 max-sm:grid-cols-1" : "grid-cols-[repeat(auto-fill,minmax(268px,1fr))]"}`}>{q.data.map((x, i) => { const k = KIND[x.kind], a = act(x); return (
          <motion.li key={x.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2, delay: Math.min(i, 9) * 0.025, ease: EASE }} className="flex min-w-0 flex-col rounded-lg border border-line bg-raised/50 p-2.5 transition-colors hover:border-line-strong">
            <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-violet"><k.icon size={13} />{k.label}{x.score != null && <span className="faint tnum ml-auto font-normal" title="Cosine similarity">{x.score.toFixed(2)}</span>}</div>
            <h3 className="mt-1 line-clamp-2 leading-snug font-semibold">{x.title}</h3><p className="muted mt-0.5 line-clamp-2 text-[12.5px]">{x.reason}{x.kind === "forgotten" && `, last changed ${ago(x.files[0].modified)}`}</p>
            <div className="mt-2 flex flex-1 items-end gap-1.5">{x.files.slice(0, x.files.length > 2 ? 4 : 2).map((f) => <button key={f.file_id} title={`${f.name}\n${parent(f.rel_path)}`} aria-label={`Preview ${f.name}`} onClick={() => openPreview({ fileId: f.file_id, siblings: x.files.map((y) => y.file_id) })} className="min-w-0 flex-1 text-left"><FileThumb rich={x.files.length <= 2} file={f} className={`w-full rounded-md ring-1 ring-line transition-shadow hover:ring-cyan ${x.files.length > 2 ? "h-11" : "h-[58px]"}`} /><span className="faint mt-0.5 block truncate text-[11px]">{f.name}</span></button>)}</div>
            <div className="mt-1.5 flex items-center justify-between"><button className="inline-flex items-center gap-1 text-xs text-ink-2 hover:text-ink" onClick={() => setWhy(x)}><Quote size={11} />Evidence{x.total && x.total > 4 ? <span className="faint">, {count(x.total, "file")}</span> : null}</button><button className="link inline-flex items-center gap-1 text-xs font-medium" onClick={a.run}>{a.label}<a.icon size={12} /></button></div>
          </motion.li>); })}</ul>)}
      <Dialog open={!!why} onClose={() => setWhy(null)} title={why ? `${KIND[why.kind].label}: ${why.title}` : ""} width={640} footer={why ? <button className="btn" onClick={() => { const a = act(why); setWhy(null); a.run(); }}>{act(why).label}</button> : undefined}>{why && <Evidence x={why} onOpen={() => setWhy(null)} />}</Dialog>
    </Panel>
  );
}

/** The passages a connection rests on, each one step away from its file. */
function Evidence({ x, onOpen }: { x: FeedItem; onOpen: () => void }) {
  const { openPreview } = useUI();
  const path = useGet<PathData>(["graph", "path", ...(x.nodes ?? [])], x.nodes ? `/graph/path?a=${x.nodes[0]}&b=${x.nodes[1]}` : null);
  const node = useGet<NodeDetail>(["graph-node", x.node_id], x.node_id && !x.nodes ? `/graph/node/${x.node_id}` : null);
  const names = new Map(path.data?.nodes.map((n) => [n.id, n.name]));
  const passage = (l: Pick<GLink, "evidence" | "chunk_id" | "source_file_id" | "source_name" | "page" | "line">, head: string, key: string | number) => <li key={key} className="py-2.5"><p className="text-[13px] font-medium">{head}</p>{l.evidence && <p className="muted mt-0.5 text-[13px]">{l.chunk_id ? `“${l.evidence}”` : l.evidence}</p>}<button className="link mt-0.5 text-xs" onClick={() => { onOpen(); openPreview({ fileId: l.source_file_id, passage: l.chunk_id ? { chunk_id: l.chunk_id, page: l.page, line: l.line } : undefined, tab: "preview" }); }}>{l.source_name}{where(l) && `, ${where({ page: l.page, line: l.page ? null : l.line })}`}</button></li>;
  const busy = path.isLoading || node.isLoading;
  return <>
    <p className="muted text-[13.5px]">{x.reason}.{x.score != null && ` Their similarity, measured with the models on this computer, is ${x.score.toFixed(2)} on a scale that ends at 1.`}</p>
    {busy ? <div className="mt-3"><Rows n={3} /></div> : <ul className="mt-2 divide-y divide-line">
      {path.data?.paths[0]?.steps.map((s, i) => passage(s, `${names.get(s.source) ?? ""} and ${names.get(s.target) ?? ""}: ${EDGES[s.type]?.toLowerCase() ?? ""}`, i))}
      {node.data?.links.filter((l) => l.evidence).slice(0, 8).map((l) => passage(l, l.node.name, l.edge_id))}</ul>}
    {!busy && !path.data?.paths.length && !node.data?.links.length && <p className="muted mt-3 text-[13px]">{x.kind === "alike" ? "Pictures are compared by how they look, so there is no text to quote. Compare them below." : "The files themselves are the evidence here."}</p>}
    <h3 className="h2 mt-4 mb-1.5">Files</h3><ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">{x.files.map((f) => <li key={f.file_id}><button className="block w-full text-left" onClick={() => { onOpen(); openPreview({ fileId: f.file_id, siblings: x.files.map((y) => y.file_id) }); }}><FileThumb rich file={f} fit="contain" className="h-24 w-full rounded-lg ring-1 ring-line" /><span className="mt-1 block truncate text-[12.5px] font-medium">{f.name}</span></button></li>)}</ul>
  </>;
}
