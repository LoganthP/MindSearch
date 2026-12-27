import { useQueryClient } from "@tanstack/react-query";
import { Check, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { count } from "@/lib/format";
import { useGet } from "@/lib/hooks";
import { problem, toast, useUI } from "@/lib/store";
import type { CollectionItem } from "@/lib/types";
import { usePages } from "@/lib/web";
import { Dialog } from "./ui";

export function AddToCollection() {
  const { collecting, collect, clearPicked, collectingPages: pages, collectPages } = useUI();
  const { body, refresh } = usePages();
  const open = !!collecting || !!pages;
  const close = () => { collect(null); collectPages(null); };
  const what = pages ? count(pages.length, "web page") : count(collecting?.length ?? 0, "file");
  const keep = async (id: number) => { let n = 0; for (const p of pages!) { await api.post("/web/items", { ...body(p), collection_id: id }); n++; } refresh(); return n; };
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [done, setDone] = useState<number[]>([]);
  const { data } = useGet<CollectionItem[]>(["collections"], open ? "/collections" : null);
  useEffect(() => { if (open) { setName(""); setDone([]); } }, [open, collecting, pages]);
  const finish = () => { qc.invalidateQueries({ queryKey: ["collections"] }); qc.invalidateQueries({ queryKey: ["collection"] }); qc.invalidateQueries({ queryKey: ["file"] }); };
  const add = async (id: number, label: string) => {
    if (pages) { try { await keep(id); setDone([...done, id]); toast(`Added to ${label}`); finish(); } catch (e) { problem(e); } return; }
    try { const r = await api.post<{ added: number }>(`/collections/${id}/files`, { file_ids: collecting }); setDone([...done, id]); toast(r.added ? `Added to ${label}` : `Already in ${label}`); finish(); clearPicked(); } catch (e) { problem(e); }
  };
  const create = async () => {
    if (!name.trim()) return;
    try { const c = await api.post<{ id: number }>("/collections", { name, file_ids: collecting ?? [] }); if (pages) await keep(c.id); toast(`Created ${name.trim()}`); finish(); clearPicked(); close(); } catch (e) { problem(e); }
  };
  return (
    <Dialog open={open} onClose={close} title={`Add ${what} to a collection`} width={420}>
      <form className="mb-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); create(); }}>
        <input className="field flex-1" data-autofocus aria-label="New collection name" placeholder="New collection name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} /><button className="btn btn-primary" disabled={!name.trim()}><Plus size={14} />Create</button>
      </form>
      <ul className="flex flex-col">{data?.map((c) => <li key={c.id}><button className="row-hover flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left" onClick={() => add(c.id, c.name)}><span className="flex-1 truncate font-medium">{c.name}</span>{done.includes(c.id) ? <Check size={15} className="text-good" /> : <span className="faint text-xs">{count(c.files, "file")}</span>}</button></li>)}</ul>
      {data && !data.length && <p className="faint text-[13px]">You have no collections yet. Name one above to start.</p>}
      <p className="faint mt-3 text-xs">{pages ? "Collections hold files and web pages together. For a page, its address and description are kept, not its content." : "Files stay where they are on disk. A file can be in several collections."}</p>
    </Dialog>
  );
}
