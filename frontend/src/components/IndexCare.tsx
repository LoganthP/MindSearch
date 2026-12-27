import { useQueryClient } from "@tanstack/react-query";
import { Check, HeartPulse, MinusCircle, ShieldCheck, TriangleAlert, Wrench } from "lucide-react";
import { useState } from "react";
import { api } from "@/lib/api";
import { ago, bytes, count, dateTime } from "@/lib/format";
import { useGet } from "@/lib/hooks";
import { problem, toast } from "@/lib/store";
import { Panel, Rows, Spinner } from "./ui";

interface Report { at: number; seconds: number; ok: boolean; files: number; passages: number; deep: boolean; checks: { key: string; title: string; ok: boolean; count: number; note: string; skipped: boolean }[] }

/** Does the index still hold together? Checked against the database itself. */
export function Health({ className }: { className?: string }) {
  const qc = useQueryClient();
  const q = useGet<Report | null>(["integrity"], "/index/integrity");
  const [busy, setBusy] = useState(""), [done, setDone] = useState<string[] | null>(null);
  const run = async (what: "check" | "deep" | "repair") => {
    setBusy(what); setDone(null);
    try {
      const r = await api.post<Report & { done?: string[]; report?: Report }>(`/index/integrity/${what === "repair" ? "repair" : "check"}${what === "deep" ? "?deep=true" : ""}`);
      qc.setQueryData(["integrity"], r.report ?? r);
      if (r.done) { setDone(r.done); ["stats", "folders", "index"].forEach((k) => qc.invalidateQueries({ queryKey: [k] })); }
      else toast(r.ok ? "Everything fits together" : "Something needs repair");
    } catch (e) { problem(e); } finally { setBusy(""); }
  };
  const d = q.data, bad = d?.checks.filter((c) => !c.ok).length ?? 0;
  return (
    <Panel title="Health of the index" icon={HeartPulse} className={className} action={<span className="flex gap-1.5"><button className="btn !h-7" disabled={!!busy} onClick={() => run("check")}>{busy === "check" ? <Spinner size={13} /> : <ShieldCheck size={13} />}Check</button>{bad > 0 && <button className="btn btn-primary !h-7" disabled={!!busy} onClick={() => run("repair")}>{busy === "repair" ? <Spinner size={13} /> : <Wrench size={13} />}Repair</button>}</span>}>
      {q.data === undefined ? <Rows n={3} h={24} /> : !d ? <p className="muted">Not checked yet. MindSearch does this by itself once a day.</p> : <>
        <p className="muted text-[13px]">{bad ? `${count(bad, "check")} found something to repair. Your files, collections and history are not affected by a repair.` : `${count(d.files, "file")} and ${count(d.passages, "passage")} fit together.`} <span className="faint">Checked {ago(d.at)}.</span></p>
        <ul className="mt-2 grid gap-x-5 gap-y-1 text-[12.5px] sm:grid-cols-2">{d.checks.map((c) => <li key={c.key} className="flex items-start gap-2">{c.skipped ? <MinusCircle size={14} className="mt-0.5 shrink-0 text-ink-3" /> : c.ok ? <Check size={14} className="mt-0.5 shrink-0 text-good" /> : <TriangleAlert size={14} className="mt-0.5 shrink-0 text-bad" />}<span className={c.ok ? "text-ink-2" : "font-medium"}>{c.title}{!c.ok && c.count > 0 && `: ${count(c.count, "problem")}`}{c.note && <span className="faint"> ({c.note})</span>}</span></li>)}</ul>
        {done && <div className="mt-2.5 rounded-lg bg-cyan-soft/60 px-3 py-2 text-[13px]"><p className="font-medium">{done.length ? "Repaired" : "There was nothing to repair"}</p>{done.length > 0 && <ul className="muted list-disc pl-5">{done.map((x) => <li key={x}>{x}</li>)}</ul>}</div>}
        <button className="link mt-2 text-xs" disabled={!!busy} onClick={() => run("deep")}>{busy === "deep" ? "Reading every page of the database" : "Check every page of the database (slower)"}</button></>}
    </Panel>
  );
}

const WHY: Record<string, string> = { daily: "made by itself", update: "before an update", hand: "made by you" };
/** Copies of the database: collections, history, conversations and settings. */
export function Backups({ row: Row, block: Block }: { row: React.ComponentType<any>; block: React.ComponentType<any> }) {
  const qc = useQueryClient();
  const { data } = useGet<{ folder: string; restored: string | null; copies: { name: string; size: number; at: number; why: string }[] }>(["backups"], "/backups");
  const [busy, setBusy] = useState(false);
  const make = async () => { setBusy(true); try { await api.post("/backups"); qc.invalidateQueries({ queryKey: ["backups"] }); toast("Backup made"); } catch (e) { problem(e); } finally { setBusy(false); } };
  return (
    <Block title="Backups of what you built" note="Collections, saved pages, history, conversations and settings, copied once a day. If the database is ever damaged, MindSearch continues from the newest copy.">
      {data?.restored && <p className="mx-3.5 mb-2 rounded-lg bg-out-soft px-3 py-2 text-[13px]">The database was damaged, so MindSearch started from the backup {data.restored}. The damaged file was kept beside it.</p>}
      {data?.copies.map((c) => <Row key={c.name} label={dateTime(c.at)} note={WHY[c.why] ?? c.why}><span className="muted text-[13px]">{bytes(c.size)}</span></Row>)}
      <Row label={data?.copies.length ? "Make one now" : "No backup yet"} note={data ? <>Kept in <code className="font-mono text-xs break-all">{data.folder}</code></> : undefined}><button className="btn" disabled={busy} onClick={make}>{busy ? <Spinner size={13} /> : null}Back up</button></Row>
    </Block>
  );
}
