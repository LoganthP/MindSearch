import { useQuery, useQueryClient } from "@tanstack/react-query";
import { HardDrive, FilePlus2 } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { ago, bytes, count } from "@/lib/format";
import { useIndex } from "@/lib/hooks";
import { problem, toast } from "@/lib/store";

type Device = {
  uid: string; mount: string; name: string; medium: string; total: number; free: number;
  online: number; excluded: number; folder: number | null; files: number; last_scan_at: number | null;
};
type Scope = { enabled: boolean; devices: Device[]; blocked: string[] };

async function add(paths: string[]) {
  for (const path of paths) {
    try { await api.post("/import", { path }); } catch (e) { problem(e); return; }
  }
  if (paths.length) toast("Added to the indexing queue");
}

export function NativeDrop() {
  useEffect(() => {
    const events = (window.__TAURI__ as any)?.event;
    if (!events) return;
    const listener: Promise<() => void> = events.listen("tauri://drag-drop", ({ payload }: { payload: { paths: string[] } }) => {
      if (window.confirm(`Index these locations in place?\n${payload.paths.join("\n")}`)) void add(payload.paths);
    });
    return () => { void listener.then(stop => stop()); };
  }, []);
  return null;
}

export function AddFiles() {
  if (!window.__TAURI__) return null;
  return <button className="btn" onClick={() => window.__TAURI__!.core.invoke("pick_folders", { files: true }).then(add).catch(problem)}><FilePlus2 size={15}/>Add Files</button>;
}

export function Storage() {
  const native = window.__TAURI__?.core;
  const qc = useQueryClient();
  const index = useIndex();
  const [busy, setBusy] = useState(false);
  const [startup, setStartup] = useState<boolean>();
  useEffect(() => { native?.invoke("plugin:autostart|is_enabled").then(setStartup).catch(problem); }, [native]);
  const {data, error} = useQuery({ queryKey: ["storage"], queryFn: () => api.get<Scope>("/storage"), refetchInterval: 6000, enabled: !!native });
  if (!native) return null;
  if (!data) return <p className="muted col-span-12">{error ? error.message : "Checking connected storage..."}</p>;
  async function change(body: Partial<Device> & {enabled?: boolean} | {remove:number}) {
    setBusy(true);
    try {
      if ("remove" in body) await api.del(`/folders/${body.remove}`);
      else await api.post("/storage", body);
      for (const key of ["storage","folders","stats","index"]) void qc.invalidateQueries({queryKey:[key]});
    } catch (e) { problem(e); } finally { setBusy(false); }
  }
  return <section className="panel col-span-12 p-4">
    <div className="flex items-center gap-2"><HardDrive className="text-cyan" size={18}/><h2 className="h2">Connected storage</h2></div>
    <p className="muted my-2 text-[13px]">Review drives below before enabling discovery. Future local drives are included. Text and previews stay in your index when a drive goes offline.</p>
    <label className="flex gap-2 items-center font-medium"><input type="checkbox" disabled={busy} checked={data.enabled} onChange={e => change({enabled:e.target.checked})}/>Automatically index all accessible drives and connected storage.</label>
    {data.devices.map(d => <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-line pt-3" key={d.uid}>
      <div className="min-w-0 flex-1"><div className="flex flex-wrap gap-2 items-center"><strong className="truncate">{d.name}</strong><span className={`chip ${d.excluded ? "!border-warn/40 text-warn" : ""}`}>{!d.online ? "Offline" : d.excluded ? (data.enabled ? "Excluded (overrides auto)" : "Excluded") : !data.enabled ? "Auto-indexing off" : index?.folder?.id === d.folder ? index.state : "Online"}</span></div>
        <p className="muted text-xs mt-1">{d.mount} &middot; {d.medium} &middot; {bytes(d.free)} free of {bytes(d.total)} &middot; {count(d.files,"file")}{d.last_scan_at ? ` · checked ${ago(d.last_scan_at)}` : ""}{d.excluded && data.enabled ? " · Click Include to let automatic discovery scan this drive." : ""}</p></div>
      <button className="btn" disabled={busy} onClick={() => change({uid:d.uid, excluded: d.excluded ? 0 : 1})}>{d.excluded ? "Include" : "Exclude"}</button>
      {!!d.folder && <button className="btn" disabled={busy} onClick={() => {if (confirm("Remove indexed content for this drive? Original files stay on disk.")) void change({remove:d.folder!});}}>Remove from index</button>}
    </div>)}
    <details className="mt-3 text-xs text-ink-3"><summary className="cursor-pointer">Scope and privacy</summary><p className="my-2">Local fixed and removable volumes only. Hidden items, links, cloud placeholders, common credential filenames and these directories are skipped. Use Indexing to customize folder exclusions.</p>{data.blocked.join(", ")}</details>
    {startup !== undefined && <label className="flex items-center gap-2 mt-3 text-xs"><input type="checkbox" checked={startup} onChange={() => native.invoke(`plugin:autostart|${startup ? "disable":"enable"}`).then(() => setStartup(!startup)).catch(problem)}/>Open MindSearch at login</label>}
  </section>;
}
