import { useQueryClient } from "@tanstack/react-query";
import { Bell, BookOpenText, Copy, FileCheck2, FolderInput, FolderPlus, Globe, MoreHorizontal, Pause, Play, Plus, RefreshCw, Search, Trash2, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "@/lib/api";
import { ago, count, date } from "@/lib/format";
import { useGet } from "@/lib/hooks";
import { problem, toast, useUI } from "@/lib/store";
import { address, published, usePages, useWebStatus, webLink, type WebAlert, type WebCategory, type WebItem } from "@/lib/web";
import { related, SiteIcon } from "./Web";
import { Confirm, EASE, Empty, Failed, IconButton, Menu, MenuItem, MenuLine, Rows } from "./ui";

/** Web pages the user kept, in general or in one collection. */
export function KeptPages({ collection }: { collection?: { id: number; name: string } }) {
  const q = useGet<WebItem[]>(["web-items", ...(collection ? [collection.id] : [])], `/web/items${collection ? `?collection_id=${collection.id}` : ""}`);
  const [find, setFind] = useState("");
  const [gone, setGone] = useState<WebItem | null>(null);
  const pages = usePages();
  const open = useUI((s) => s.openPreview);
  const go = useNavigate();
  if (q.error) return <Failed error={q.error} retry={q.refetch} />;
  if (!q.data) return <Rows n={3} />;
  if (!q.data.length) return collection ? null : <Empty icon={Globe} title="No saved pages" action={<button className="btn" onClick={() => { useUI.getState().setScope("web"); go("/"); }}><Search size={14} />Search the web</button>}>Save a page from the results of a web search. Its address and description are kept here. If you want its text to be searchable, you can put a copy in your library.</Empty>;
  const list = q.data.filter((i) => `${i.title} ${i.site} ${i.query ?? ""} ${i.collections.map((c) => c.name).join(" ")}`.toLowerCase().includes(find.trim().toLowerCase()));
  const release = async (i: WebItem) => { try { await api.post(`/collections/${collection!.id}/pages/remove`, { item_ids: [i.id] }); pages.refresh(); toast("Page taken out of the collection. It is still among your saved pages."); } catch (e) { problem(e); } };
  return (
    <section aria-label="Web pages" className="panel min-w-0">
      <div className="flex flex-wrap items-center gap-2 px-3 py-2"><Globe size={15} className="text-out" /><h2 className="h2">{count(q.data.length, "web page")}</h2>{q.data.length > 5 && <input className="field ml-auto !h-7 w-48" aria-label="Filter pages" placeholder="Title, website or collection" value={find} onChange={(e) => setFind(e.target.value)} />}</div>
      <ul className="border-t border-line"><AnimatePresence initial={false}>{list.map((i) => (
        <motion.li key={i.id} layout="position" exit={{ opacity: 0 }} transition={{ duration: 0.16 }} className="row-hover flex items-start gap-3 border-b border-line px-3 py-2 last:border-0">
          <span className="mt-0.5"><SiteIcon site={i.site} /></span>
          <div className="min-w-0 flex-1"><button className="block max-w-full truncate text-left text-[14px] font-semibold hover:underline" onClick={() => pages.read(i, list)}>{i.title}</button>
            <p className="faint truncate text-xs">{[address(i.url), published(i.published)].filter(Boolean).join(", ")}</p>{i.snippet && <p className="muted mt-0.5 line-clamp-2 max-w-[90ch] text-[13px]">{i.snippet}</p>}
            <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs"><span className="faint">Saved {ago(i.saved_at)}{i.query && ` from “${i.query}”`}</span>{i.file_id && <button className="chip !h-5 text-[11.5px]" onClick={() => open({ fileId: i.file_id! })}><FileCheck2 size={12} className="text-good" />Text in library</button>}{!collection && i.collections.map((c) => <button key={c.id} className="chip !h-5 text-[11.5px]" onClick={() => go(`/collections/${c.id}`)}>{c.name}</button>)}</p></div>
          <span className="flex shrink-0"><IconButton label="Read here" onClick={() => pages.read(i, list)}><BookOpenText size={15} /></IconButton><a className="btn btn-quiet max-sm:hidden" {...pages.link(i)}>Open website</a>
            <Menu align="right" width={250} label={`Actions for ${i.title}`} trigger={({ props }) => <IconButton label="More actions" {...props}><MoreHorizontal size={16} /></IconButton>}>
              <MenuItem icon={Copy} onSelect={() => pages.copy(i.url)}>Copy address</MenuItem><MenuItem icon={FolderPlus} onSelect={() => pages.collect([i])}>Add to collection</MenuItem>
              <MenuItem icon={FolderInput} onSelect={() => pages.keepText(i)}>{i.file_id ? "Fetch its text again" : "Put its text in my library"}</MenuItem><MenuItem icon={Globe} onSelect={() => go(related(i))}>Find related pages</MenuItem><MenuLine />
              {collection && <MenuItem icon={X} onSelect={() => release(i)}>Take out of this collection</MenuItem>}<MenuItem icon={Trash2} danger onSelect={() => (i.file_id || i.collections.length ? setGone(i) : pages.drop(i.id))}>Remove from saved pages</MenuItem></Menu></span>
        </motion.li>))}</AnimatePresence>{!list.length && <li className="muted px-3 py-3">No page matches.</li>}</ul>
      <Confirm open={!!gone} onClose={() => setGone(null)} title="Remove this page?" body={<>{gone?.collections.length ? `It also leaves ${count(gone.collections.length, "collection")}. ` : ""}{gone?.file_id ? "The copy of its text that MindSearch made is deleted from the library. " : ""}The website is not affected.</>} action="Remove page" onConfirm={() => { pages.drop(gone!.id); setGone(null); }} />
    </section>
  );
}

const EVERY: [number, string][] = [[1, "Every hour"], [6, "Every 6 hours"], [24, "Once a day"], [72, "Every 3 days"], [168, "Once a week"]];
/** Topics that are looked up again and again. None exists until the user makes one. */
export function Topics() {
  const status=useWebStatus();
  const qc = useQueryClient();
  const q = useGet<WebAlert[]>(["alerts"], "/web/alerts");
  const pages = usePages();
  const go = useNavigate();
  const [name, setName] = useState(""), [kind, setKind] = useState<WebCategory>("general"), [every, setEvery] = useState(24), [busy, setBusy] = useState<number | null>(null), [open, setOpen] = useState<number | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["alerts"] });
  const add = async () => { if (name.trim().length < 2) return; setBusy(0); try { await api.post("/web/alerts", { query: name, category: kind, every_hours: every }); setName(""); refresh(); toast("Topic added. What is there now is known; only new pages will be reported."); } catch (e) { problem(e); } finally { setBusy(null); } };
  const act = async (a: WebAlert, f: () => Promise<unknown>) => { setBusy(a.id); try { await f(); refresh(); } catch (e) { problem(e); } finally { setBusy(null); } };
  return (
    <div className="flex flex-col gap-2.5">
      <section className="panel p-3.5"><h2 className="text-[15px] font-semibold">Watch a topic</h2><p className="muted mt-0.5 max-w-[80ch] text-[13px]">MindSearch searches the web for it at the times you choose, while it is running, and shows what was not there before. The topic’s words are sent to your search service each time.</p>
        <form className="mt-3 flex flex-wrap gap-1.5" onSubmit={(e) => { e.preventDefault(); add(); }}><input className="field min-w-[220px] flex-1" aria-label="Topic to watch" placeholder="For example, SQLite releases" maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
          <select className="field" aria-label="Look in" value={kind} onChange={(e) => setKind(e.target.value as WebCategory)}>{status?.categories.filter(c=>c.providers.length && ["news","general","academic","code","technology"].includes(c.id)).map(c=><option key={c.id} value={c.id}>{c.label}</option>)}</select>
          <select className="field" aria-label="How often" value={every} onChange={(e) => setEvery(Number(e.target.value))}>{EVERY.map(([h, l]) => <option key={h} value={h}>{l}</option>)}</select><button className="btn btn-primary" disabled={name.trim().length < 2 || busy === 0}><Plus size={14} />Watch</button></form></section>
      {q.error ? <Failed error={q.error} retry={q.refetch} /> : !q.data ? <Rows n={2} /> : !q.data.length ? <Empty icon={Bell} title="You are not watching anything">Nothing is searched in the background until you add a topic.</Empty> : q.data.map((a) => { const wide = open === a.id; const fresh = a.hits.filter((h) => !h.seen); return (
        <section key={a.id} className="panel"><div className="flex flex-wrap items-center gap-2 px-3 py-2"><Bell size={15} className={a.enabled ? "text-out" : "text-ink-3"} /><div className="min-w-0 flex-1 max-sm:basis-[calc(100%-30px)]"><h3 className="truncate text-[14.5px] font-semibold">{a.query}{a.fresh > 0 && <span className="ml-2 rounded-full bg-out-soft px-2 py-0.5 text-xs font-medium text-out">{a.fresh} new</span>}</h3><p className="faint text-xs">{[EVERY.find((x) => x[0] === a.every_hours)?.[1] ?? `Every ${a.every_hours} hours`, a.options.category === "general" ? "all pages" : a.options.category, a.last_run_at ? `last looked ${ago(a.last_run_at)}` : "not looked yet", !a.enabled && "paused"].filter(Boolean).join(", ")}</p>{a.last_error && <p className="text-xs text-warn">{a.last_error}</p>}</div>
          <button className="btn !h-7" disabled={busy === a.id} onClick={() => act(a, async () => { const r = await api.post<{ new: number }>(`/web/alerts/${a.id}/run`); toast(r.new ? `${count(r.new, "new page")}` : "Nothing new"); })}><RefreshCw size={13} className={busy === a.id ? "animate-spin" : ""} />Look now</button>
          <button className="btn btn-quiet !h-7" aria-expanded={wide} onClick={() => { setOpen(wide ? null : a.id); if (!wide && a.fresh) act(a, () => api.patch(`/web/alerts/${a.id}`, { seen: true })); }}>{wide ? "Close" : `Show ${count(a.total, "page")}`}</button>
          <IconButton label={a.enabled ? "Pause" : "Go on"} onClick={() => act(a, () => api.patch(`/web/alerts/${a.id}`, { enabled: !a.enabled }))}>{a.enabled ? <Pause size={15} /> : <Play size={15} />}</IconButton><IconButton label="Stop watching" onClick={() => act(a, () => api.del(`/web/alerts/${a.id}`))}><Trash2 size={15} /></IconButton></div>
          <AnimatePresence initial={false}>{(wide || fresh.length > 0) && <motion.ul initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.2, ease: EASE }} className="overflow-hidden border-t border-line">{(wide ? a.hits : fresh.slice(0, 4)).map((h) => <li key={h.url} className="row-hover flex items-center gap-2.5 px-3 py-1.5"><SiteIcon site={h.site} /><button className="min-w-0 flex-1 text-left" onClick={() => pages.read(h, a.hits)}><span className="block truncate font-medium">{h.title}</span><span className="faint block truncate text-xs">{[h.site, published(h.published), `found ${date(h.found_at)}`].filter(Boolean).join(", ")}</span></button><IconButton label="Save page" onClick={() => pages.save(h)}><FolderPlus size={15} /></IconButton></li>)}{wide && <li className="px-3 py-2"><button className="link text-[13px]" onClick={() => go(webLink(a.query, { category: a.options.category }))}>Search for it now</button></li>}</motion.ul>}</AnimatePresence></section>); })}
    </div>
  );
}
