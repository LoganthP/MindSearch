import { useQueryClient } from "@tanstack/react-query";
import { FolderPlus, Library } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { DRAG } from "@/lib/drag";
import { count } from "@/lib/format";
import { useGet } from "@/lib/hooks";
import { useUI } from "@/lib/store";
import type { CollectionItem } from "@/lib/types";
import { api } from "@/lib/api";
import { problem, toast } from "@/lib/store";
import { EASE, FileThumb } from "./ui";

/** While files are being dragged, collections come to meet them. */
export function DropDock() {
  const { dragging, collect } = useUI();
  const { data } = useGet<CollectionItem[]>(["collections"], "/collections");
  const qc = useQueryClient();
  const [over, setOver] = useState<number | null>(null);
  const zone = (key: number, drop: (ids: number[]) => void) => ({ onDragOver: (e: React.DragEvent) => { if (e.dataTransfer.types.includes(DRAG)) { e.preventDefault(); setOver(key); } }, onDragLeave: () => setOver(null), onDrop: (e: React.DragEvent) => { e.preventDefault(); setOver(null); const ids = JSON.parse(e.dataTransfer.getData(DRAG) || "[]"); useUI.setState({ dragging: 0 }); if (ids.length) drop(ids); } });
  const add = async (c: CollectionItem, ids: number[]) => { try { const r = await api.post<{ added: number }>(`/collections/${c.id}/files`, { file_ids: ids }); toast(r.added ? `Added ${count(r.added, "file")} to ${c.name}` : `Already in ${c.name}`); ["collections", "collection", "file"].forEach((k) => qc.invalidateQueries({ queryKey: [k] })); } catch (e) { problem(e); } };
  const cls = (k: number) => `flex w-[150px] shrink-0 items-center gap-2 rounded-xl border p-2 transition-colors ${over === k ? "border-cyan bg-cyan-soft" : "border-line bg-surface"}`;
  return (
    <AnimatePresence>{dragging > 0 && <motion.div aria-label="Drop on a collection" initial={{ y: 80, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 80, opacity: 0 }} transition={{ duration: 0.2, ease: EASE }} className="glass fixed inset-x-0 bottom-3 z-50 mx-auto flex w-max max-w-[92vw] items-center gap-2 overflow-x-auto rounded-2xl border border-line p-2 shadow-pop">
      <div className={cls(0)} {...zone(0, (ids) => collect(ids))}><span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-sunken"><FolderPlus size={16} className="text-cyan" /></span><span className="text-[12.5px] leading-tight font-medium">New collection</span></div>
      {data?.slice(0, 7).map((c) => <div key={c.id} className={cls(c.id)} {...zone(c.id, (ids) => add(c, ids))}>{c.covers[0] ? <FileThumb file={c.covers[0]} className="h-9 w-9 shrink-0 rounded-lg" /> : <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-sunken"><Library size={15} /></span>}<span className="min-w-0"><span className="block truncate text-[12.5px] font-medium">{c.name}</span><span className="faint text-[11px]">{count(c.files, "file")}</span></span></div>)}
    </motion.div>}</AnimatePresence>
  );
}
