import { ChevronLeft, ChevronRight, Pause, Play, X } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { EASE, IconButton } from "@/components/ui";
import { count } from "@/lib/format";
import { useGet } from "@/lib/hooks";
import { isStill } from "@/lib/store";
import type { NodeDetail } from "@/lib/types";
import { TYPES, type ViewHandle } from "./meta";
import type { G } from "./model";

const STAY = 8000;

/** Shows the graph to somebody: item after item, large and without controls.
 *  Uses the chosen items or path, otherwise the best connected ones. */
export function Presenter({ g, view, ids, onSelect, onEnd }: { g: G; view: React.RefObject<ViewHandle | null>; ids: number[]; onSelect: (id: number | null) => void; onEnd: () => void }) {
  const steps = useMemo(() => {
    if (ids.length) return ids;
    const all = g.nodes().filter((n) => g.getNodeAttribute(n, "kind") !== "image").sort((a, b) => g.degree(b) - g.degree(a)), out: string[] = [];
    // Not all from one corner: neighbours of a chosen item have to wait.
    for (const n of all) if (out.length < 8 && !out.some((o) => g.areNeighbors(o, n))) out.push(n);
    return out.map(Number);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [i, setI] = useState(-1); // -1 is the whole graph
  const [run, setRun] = useState(true);
  const cb = useRef({ onSelect, onEnd });
  cb.current = { onSelect, onEnd };
  const id = i >= 0 ? steps[i] : null;
  const { data } = useGet<NodeDetail>(["graph-node", id], id ? `/graph/node/${id}` : null);
  const go = (n: number) => setI(Math.max(-1, Math.min(steps.length - 1, n)));
  useEffect(() => { cb.current.onSelect(id); if (id === null) view.current?.fit(); else view.current?.focus(id); }, [id, view]);
  useEffect(() => { if (!run) return; const t = setTimeout(() => (i + 1 < steps.length ? setI(i + 1) : setRun(false)), i < 0 ? 4500 : STAY); return () => clearTimeout(t); }, [i, run, steps.length]);
  useEffect(() => { // a slow turn, only while playing and only if movement is wanted
    if (!run || isStill()) return;
    let raf = 0, last = 0;
    const began = performance.now();
    const f = (t: number) => { if (t - began > 700 && last) view.current?.orbit?.(Math.min(t - last, 60) * 0.00009, 0); last = t; raf = requestAnimationFrame(f); };
    raf = requestAnimationFrame(f);
    return () => cancelAnimationFrame(raf);
  }, [i, run, view]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") cb.current.onEnd(); else if (e.key === "ArrowRight") go(i + 1); else if (e.key === "ArrowLeft") go(i - 1); else if (e.key === " ") setRun((r) => !r); else return;
      e.preventDefault(); e.stopPropagation();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  });
  useEffect(() => { document.documentElement.dataset.presenting = ""; document.documentElement.requestFullscreen?.().catch(() => {}); return () => { delete document.documentElement.dataset.presenting; if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); }; }, []);
  const n = data && data.id === id ? data : null, quote = n?.links.find((l) => l.chunk_id && l.evidence);
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.25 }} role="dialog" aria-label="Presentation" data-presenter className="pointer-events-none absolute inset-0 z-30 flex flex-col justify-end bg-gradient-to-t from-bg/90 via-transparent to-transparent p-8 max-md:p-4">
      <motion.div key={i} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25, delay: 0.15, ease: EASE }} className="max-w-[760px]" aria-live="polite">
        {id === null ? <><h2 className="text-[34px] leading-tight font-semibold tracking-[-0.02em]">{count(g.order, "item")}, {count(g.size, "connection")}</h2><p className="muted mt-1 text-[16px]">Everything here comes from your own files.</p></>
          : <><h2 className="text-[34px] leading-tight font-semibold tracking-[-0.02em]">{g.hasNode(String(id)) ? g.getNodeAttribute(String(id), "label") : n?.name}</h2>
            {n && <p className="muted mt-1 text-[16px]">{n.file_id ? count(n.links.length, "connection") : `${TYPES[n.type].one} in ${count(n.file_count, "file")}`}</p>}
            {quote && <blockquote className="mt-3 line-clamp-3 border-l-[3px] border-cyan pl-4 text-[17px] leading-snug">“{quote.evidence}”<footer className="faint mt-1 text-[13px]">{quote.source_name}</footer></blockquote>}</>}
      </motion.div>
      <div className="pointer-events-auto mt-5 flex items-center gap-1.5">
        <IconButton label="Back" disabled={i < 0} onClick={() => go(i - 1)}><ChevronLeft size={18} /></IconButton>
        <IconButton label={run ? "Pause" : "Play"} onClick={() => { if (!run && i === steps.length - 1) setI(-1); setRun(!run); }}>{run ? <Pause size={17} /> : <Play size={17} />}</IconButton>
        <IconButton label="Next" disabled={i >= steps.length - 1} onClick={() => go(i + 1)}><ChevronRight size={18} /></IconButton>
        <span className="mx-2 flex gap-1" aria-label={`Step ${i + 2} of ${steps.length + 1}`}>{[-1, ...steps.keys()].map((k) => <button key={k} aria-label={`Go to step ${k + 2}`} onClick={() => go(k)} className={`h-1.5 rounded-full transition-all duration-200 ${k === i ? "w-6 bg-cyan" : "w-1.5 bg-ink-3/60 hover:bg-ink-2"}`} />)}</span>
        <button className="btn btn-quiet ml-auto" onClick={onEnd}><X size={14} />End presentation</button>
      </div>
    </motion.div>
  );
}
