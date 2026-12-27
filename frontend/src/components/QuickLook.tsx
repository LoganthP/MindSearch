import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Maximize2, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef } from "react";
import { api } from "@/lib/api";
import { bytes, count, date, parent } from "@/lib/format";
import { useGet } from "@/lib/hooks";
import { isTyping } from "@/lib/shortcuts";
import { useUI } from "@/lib/store";
import type { FileInfo, Preview } from "@/lib/types";
import { Viewer } from "@/viewers";
import { CategoryIcon, EASE, Empty, IconButton, Rows } from "./ui";

/** Space bar on any file, anywhere: a fast look without leaving the page.
 *  Works on whatever is focused, selected or under the pointer. */
export function QuickLook() {
  const { quick, setQuick, openPreview } = useUI();
  const over = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const move = (e: PointerEvent) => { over.current = (e.target as Element | null)?.closest?.("[data-file]") ?? (e.target as Element | null)?.closest?.("[role=option],li,button,article")?.querySelector<HTMLElement>("[data-file]") ?? null; };
    const key = (e: KeyboardEvent) => {
      const q = useUI.getState().quick;
      if (q) {
        const i = q.siblings.indexOf(q.fileId), go = (d: number) => { const id = q.siblings[i + d]; if (id) setQuick({ ...q, fileId: id }); };
        if (e.key === "Escape" || e.key === " ") setQuick(null);
        else if (e.key === "ArrowRight" || e.key === "ArrowDown") go(1); else if (e.key === "ArrowLeft" || e.key === "ArrowUp") go(-1);
        else if (e.key === "Enter") { setQuick(null); openPreview({ fileId: q.fileId, siblings: q.siblings }); }
        else return;
        e.preventDefault(); e.stopPropagation(); return;
      }
      if (e.key !== " " || isTyping(e) || e.ctrlKey || e.metaKey || e.altKey || document.querySelector("[role=dialog],[role=menu]")) return;
      const of = (el: Element | null | undefined) => (el?.matches("[data-file]") ? el : el?.querySelector("[data-file]")) as HTMLElement | null | undefined;
      const active = document.activeElement;
      const at = (active !== document.body && of(active?.closest("[data-file],[role=option],li"))) || (over.current?.isConnected ? over.current : null) || of(document.querySelector("[role=option][aria-selected=true]"));
      if (!at) return;
      e.preventDefault(); e.stopPropagation();
      const all = [...(document.getElementById("main")?.querySelectorAll<HTMLElement>("[data-file]") ?? [])].map((x) => Number(x.dataset.file));
      setQuick({ fileId: Number(at.dataset.file), siblings: [...new Set(all)] });
    };
    document.addEventListener("pointermove", move, { passive: true });
    document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("pointermove", move); document.removeEventListener("keydown", key, true); };
  }, [setQuick, openPreview]);
  return <AnimatePresence>{quick && <motion.div key="quick" className="fixed inset-0 z-[65] grid place-items-center bg-black/55 p-5 max-sm:p-2" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.14 }} onPointerDown={(e) => e.target === e.currentTarget && setQuick(null)}><Card key={quick.fileId} id={quick.fileId} siblings={quick.siblings} /></motion.div>}</AnimatePresence>;
}

function Card({ id, siblings }: { id: number; siblings: number[] }) {
  const { setQuick, openPreview } = useUI();
  const { data: f } = useGet<FileInfo>(["file", id], `/files/${id}`);
  const { data, error } = useQuery({ queryKey: ["preview", id], queryFn: () => api.get<Preview>(`/files/${id}/preview`), retry: false, staleTime: 30_000 });
  const i = siblings.indexOf(id);
  return (
    <motion.section role="dialog" aria-modal aria-label="Quick look" initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.18, ease: EASE }} className="flex h-[min(860px,90vh)] w-[min(1060px,96vw)] flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-pop">
      <header className="flex items-center gap-2 border-b border-line py-2 pr-2 pl-4">{f && <CategoryIcon category={f.category} size={17} />}<div className="min-w-0 flex-1"><h2 className="truncate text-[14.5px] font-semibold">{f?.name ?? " "}</h2><p className="faint truncate text-xs">{f ? [[f.folder, parent(f.rel_path)].filter(Boolean).join(" / "), bytes(f.size), date(f.modified), f.content?.pages ? count(f.content.pages, f.category === "presentation" ? "slide" : f.category === "spreadsheet" ? "sheet" : "page") : null, f.image && `${f.image.width} × ${f.image.height}`].filter(Boolean).join(",  ") : " "}</p></div>
        <IconButton label="Previous file" disabled={i <= 0} onClick={() => setQuick({ fileId: siblings[i - 1], siblings })}><ChevronLeft size={17} /></IconButton><span className="faint tnum text-xs">{i + 1} of {siblings.length}</span><IconButton label="Next file" disabled={i >= siblings.length - 1} onClick={() => setQuick({ fileId: siblings[i + 1], siblings })}><ChevronRight size={17} /></IconButton>
        <button className="btn" onClick={() => { setQuick(null); openPreview({ fileId: id, siblings }); }}><Maximize2 size={14} />Open with details</button><IconButton label="Close quick look" onClick={() => setQuick(null)}><X size={17} /></IconButton></header>
      <div className="min-h-0 flex-1 overflow-hidden">{error ? <Empty title="No preview">{(error as Error).message}</Empty> : !f || !data ? <div className="p-6"><Rows n={7} h={18} /></div> : <Viewer file={f} data={data} target={{ fileId: id }} find="" findIndex={0} onFindCount={() => {}} />}</div>
    </motion.section>
  );
}
