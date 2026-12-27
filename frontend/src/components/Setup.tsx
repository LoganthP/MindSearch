import { useQueryClient } from "@tanstack/react-query";
import { ChevronRight, CornerLeftUp, Download, Folder as FolderIcon, FolderPlus, HardDrive, X } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { bytes } from "@/lib/format";
import { useApp, useGet } from "@/lib/hooks";
import { problem, toast } from "@/lib/store";
import type { Model } from "@/lib/types";
import { Dialog, Meter, Rows } from "./ui";

declare global { interface Window { __TAURI__?: { core: { invoke: (cmd: string, args?: unknown) => Promise<any> } } } }

/** Native folder dialog in the desktop app, a folder browser everywhere else. */
export function useAddFolder() {
  const [open, setOpen] = useState(false);
  const qc = useQueryClient();
  const add = async (path: string) => {
    await api.post("/folders", { path });
    toast("Folder added. Indexing has started.");
    ["folders", "stats", "index"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
  };
  const start = async () => {
    if (!window.__TAURI__) return setOpen(true);
    try { for (const p of (await window.__TAURI__.core.invoke("pick_folders")) as string[]) await add(p); } catch (e) { problem(e); }
  };
  return { start, dialog: <FolderPicker open={open} onClose={() => setOpen(false)} onAdd={add} /> };
}

function FolderPicker({ open, onClose, onAdd }: { open: boolean; onClose: () => void; onAdd: (p: string) => Promise<void> }) {
  const app = useApp();
  const [path, setPath] = useState("");
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { if (open) { setPath(""); setTyped(""); setError(""); } }, [open]);
  const { data, error: bad } = useGet<{ path: string | null; parent: string | null; folders: { name: string; path: string }[] }>(["browse", path], open ? `/folders/browse?path=${encodeURIComponent(path)}` : null, { keep: true });
  const chosen = typed || path;
  const submit = async () => { setBusy(true); setError(""); try { await onAdd(chosen); onClose(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } };
  return (
    <Dialog open={open} onClose={onClose} title="Add a folder" width={540} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={!chosen || busy} onClick={submit}><FolderPlus size={14} />Add this folder</button></>}>
      {app?.mode === "docker" && <p className="muted mb-3 text-[13px]">MindSearch is running in Docker, so it can only see folders you mounted into the container. To give it more folders on Windows, double-click <code className="font-mono text-xs">choose-folders.cmd</code> in the MindSearch folder. It asks which folders you want, mounts them read-only and restarts MindSearch. On other systems, see “Your own folders” in docs/INSTALL.md.</p>}
      <input className="field mb-2 w-full font-mono !text-xs" aria-label="Folder path" placeholder="Choose below, or type a full path" value={typed || path} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => e.key === "Enter" && chosen && submit()} />
      {(error || bad) && <p role="alert" className="mb-2 rounded-lg bg-bad-soft px-3 py-2 text-[13px]">{error || (bad as Error).message}</p>}
      <ul className="h-[260px] overflow-y-auto rounded-lg border border-line p-1">
        {data?.path && <li><button className="row-hover flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-ink-2" onClick={() => { setTyped(""); setPath(data.parent ?? ""); }}><CornerLeftUp size={15} />Up one level</button></li>}
        {data?.folders.map((f) => <li key={f.path}><button className="row-hover flex h-9 w-full items-center gap-2.5 rounded-md px-2.5" onClick={() => { setTyped(""); setPath(f.path); }}>{data.path ? <FolderIcon size={15} className="text-ink-3" /> : <HardDrive size={15} className="text-ink-3" />}<span className="flex-1 truncate text-left">{f.name}</span><ChevronRight size={14} className="text-ink-3" /></button></li>)}
        {data?.path && !data.folders.length && <li className="faint px-3 py-6 text-center text-[13px]">No folders inside. You can add this one.</li>}
        {!data && !bad && <Rows n={4} h={32} />}
      </ul>
      <p className="faint mt-3 text-xs">MindSearch reads files to index them. It never changes, moves or uploads them.</p>
    </Dialog>
  );
}

export const useModels = () => {
  const q = useGet<Model[]>(["models"], "/models", { stale: 1000 });
  const busy = q.data?.some((m) => m.download && ["queued", "downloading", "verifying"].includes(m.download.state));
  useEffect(() => { if (!busy) return; const t = setInterval(() => q.refetch(), 700); return () => clearInterval(t); }, [busy]); // eslint-disable-line react-hooks/exhaustive-deps
  return q.data;
};

export function ModelProgress({ m }: { m: Model }) {
  const d = m.download;
  if (!d) return null;
  if (d.state === "failed") return <p role="alert" className="text-xs text-bad">{d.error}</p>;
  if (d.state === "cancelled") return <p className="faint text-xs">Download cancelled</p>;
  return (
    <div className="flex items-center gap-3">
      <Meter value={d.done} max={d.total} label={`Downloading ${m.name}`} />
      <span className="faint tnum text-xs whitespace-nowrap">{d.state === "verifying" ? "Checking" : d.state === "queued" ? "Waiting" : `${bytes(d.done)} of ${bytes(d.total)}`}</span>
      <button aria-label={`Cancel download of ${m.name}`} className="btn btn-quiet btn-icon !h-6 !w-6" onClick={() => api.post(`/models/${m.id}/cancel`)}><X size={13} /></button>
    </div>
  );
}

/** Nothing is downloaded until the user presses the button that says so. */
export function ModelConsent({ compact }: { compact?: boolean }) {
  const models = useModels();
  const qc = useQueryClient();
  const want = models?.filter((m) => m.recommended && !m.installed) ?? [];
  if (!models || !want.length) return null;
  const busy = want.some((m) => m.download && ["queued", "downloading", "verifying"].includes(m.download.state));
  const go = async () => { try { await api.post("/models/download", { ids: want.map((m) => m.id), consent: true }); qc.invalidateQueries({ queryKey: ["models"] }); } catch (e) { problem(e); } };
  return (
    <section aria-label="Models" className={compact ? "" : "panel p-5"}>
      <h2 className="h2">Turn on search by meaning and by picture</h2>
      <p className="muted mt-1 max-w-[62ch] text-[13.5px]">These small models run on your computer. They are downloaded once, and your files are never sent anywhere. Until then, search finds words and file names.</p>
      <ul className="mt-3 flex flex-col gap-2.5">{want.map((m) => <li key={m.id}><div className="flex justify-between gap-3 text-[13px]"><span><span className="font-medium">{m.name}</span><span className="muted">, {m.purpose.split(". ")[0].replace(/\.$/, "").toLowerCase().replace(/^understands/, "understands")}</span></span><span className="faint tnum whitespace-nowrap">{bytes(m.size)}, {m.license}</span></div><ModelProgress m={m} /></li>)}</ul>
      {!busy && <button className="btn btn-primary mt-4" onClick={go}><Download size={14} />Download {bytes(want.reduce((a, m) => a + m.size, 0))} from huggingface.co</button>}
    </section>
  );
}
