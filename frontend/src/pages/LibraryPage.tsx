import { useState } from "react";
import { FolderClosed, File, ArrowUp } from "lucide-react";
import { Storage, AddFiles } from "@/components/Storage";
import { useAddFolder } from "@/components/Setup";
import { PageActions } from "@/components/Shell";
import { ago, bytes, count } from "@/lib/format";
import { useGet } from "@/lib/hooks";
import { useUI } from "@/lib/store";
import type { Folder } from "@/lib/types";

interface Entry { id: number | null; label: string; n: number; bytes: number; category: string; status: string; modified: number; indexed: number | null }

export default function LibraryPage() {
  const {start,dialog} = useAddFolder();
  const {data: roots=[]} = useGet<Folder[]>(["folders"],"/folders");
  const [selected,select] = useState<number>();
  const [prefix,set] = useState("");
  const [offset,page] = useState(0);
  const root = roots.find(f=>f.id===selected) ?? roots[0];
  const open = useUI(s=>s.openPreview);
  const {data,error} = useGet<{entries:Entry[];more:boolean}>(["folders","tree",root?.id,prefix,offset],root ? `/library/${root.id}?prefix=${encodeURIComponent(prefix)}&offset=${offset}` : null);
  const visit = (path:string) => {set(path);page(0);};
  return <div className="page space-y-3">
    <PageActions><AddFiles/><button className="btn" onClick={start}>Add folder</button></PageActions>
    <Storage/>{dialog}
    {!!root && <section className="panel p-3">
      <div className="flex items-center gap-3 flex-wrap">
        <select className="btn max-w-[320px]" value={root.id} aria-label="Location" onChange={e=>{select(Number(e.target.value));visit("");}}>
          {roots.map(r=><option key={r.id} value={r.id}>{r.label} / {r.kind === "drive" ? "Automatic" : r.kind === "pages" ? "Web" : "Manual"}{!r.available && " / Offline"}</option>)}
        </select>
        <span className="muted">{count(root.files,"file")} &middot; {bytes(root.size)}</span>
        <button className="btn" disabled={!prefix} onClick={()=>visit(prefix.slice(0,-1).split("/").slice(0,-1).map(x=>x+"/").join(""))}><ArrowUp size={15}/>Up</button>
      </div>
      <p className="my-3 break-all font-mono text-xs text-cyan">{root.path} / {prefix}</p>
      {error && <p role="alert">{error.message}</p>}
      {data?.entries.map(e=><button key={e.label} className="row-hover flex w-full items-center gap-3 border-t border-line p-2 text-left" onClick={()=>e.id ? open({fileId:e.id}) : visit(prefix+e.label)}>
        {e.id ? <File size={16}/> : <FolderClosed size={16} className="text-violet"/>}
        <span className="flex-1 truncate">{e.label}</span>
        <span className="muted text-xs">{e.id ? e.category+" / "+e.status : count(e.n,"file")} &middot; {bytes(e.bytes)}</span>
        <span className="faint text-xs max-md:hidden">Modified {ago(e.modified)}{e.indexed && " / indexed "+ago(e.indexed)}</span>
      </button>)}
      {data && !data.entries.length && <p className="muted">No indexed entries here yet.</p>}
      {(offset>0 || data?.more) && <div className="flex gap-2 mt-3"><button className="btn" disabled={!offset} onClick={()=>page(offset-100)}>Previous</button><button className="btn" disabled={!data?.more} onClick={()=>page(offset+100)}>Next</button></div>}
    </section>}
  </div>;
}
