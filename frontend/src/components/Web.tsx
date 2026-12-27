import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDownWideNarrow, ArrowUpRight, Ban, Bell, BookOpenText, Bookmark, BookmarkCheck, CalendarDays, ChevronDown, CircleStop, Copy, FolderInput, FolderPlus, Globe, Languages, MapPin, MessageCircleQuestion, MoreHorizontal, Play, Scale, ScanSearch, Server, ShieldCheck, X, type LucideIcon } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { api, ApiError } from "@/lib/api";
import { ago, count } from "@/lib/format";
import { useSettings } from "@/lib/hooks";
import { problem, toast, useUI } from "@/lib/store";
import { literalSpans } from "@/lib/text";
import { address, cleanWeb, PAGE_NOTES, published, usePages, useSavedPages, useWebStatus, webLink, type PageRef, type Scope, type WebAnswer, type WebCategory, type WebHit, type WebOptions, type WebPage } from "@/lib/web";
import { Dialog, EASE, Empty, IconButton, Marked, Menu, MenuItem, MenuLabel, MenuLine, Rows, Segmented, Spinner } from "./ui";

const CATEGORIES: { value: WebCategory; label: string }[] = [
  { value: "general", label: "All" }, { value: "news", label: "News" }, { value: "images", label: "Images" }, { value: "videos", label: "Videos" }, { value: "academic", label: "Academic" }, { value: "documentation", label: "Documentation" }, { value: "code", label: "Code" }, { value: "products", label: "Products" }, { value: "technology", label: "Technology" }];
const TIMES = { day: "Past 24 hours", week: "Past week", month: "Past month", year: "Past year" } as const;
const LANGUAGES = ["en", "hi", "ta", "te", "kn", "ml", "mr", "bn", "gu", "pa", "ur", "de", "es", "fr", "it", "pt", "nl", "pl", "ru", "uk", "tr", "ar", "id", "vi", "th", "ja", "ko", "zh"];
const REGIONS = ["IN", "US", "GB", "CA", "AU", "NZ", "IE", "SG", "MY", "LK", "BD", "NP", "AE", "ZA", "NG", "DE", "FR", "ES", "IT", "NL", "SE", "CH", "PL", "BR", "MX", "JP", "KR", "TW", "HK", "ID"];
const names = (type: "language" | "region") => { try { return new Intl.DisplayNames(undefined, { type }); } catch { return null; } };
export const languageName = (c: string) => names("language")?.of(c) ?? c;
export const regionName = (c: string) => names("region")?.of(c) ?? c;
export const LANGUAGE_CODES = LANGUAGES, REGION_CODES = REGIONS;

/** The small picture of a website, fetched through MindSearch, not by the browser. */
export function SiteIcon({ site, size = 16 }: { site: string; size?: number }) {
  const on = useSettings()?.web_icons;
  const [bad, setBad] = useState(false);
  return on && !bad ? <img src={`/api/web/icon/${encodeURIComponent(site)}`} alt="" width={size} height={size} loading="lazy" className="shrink-0 rounded-[4px]" onError={() => setBad(true)} /> : <Globe size={size} className="shrink-0 text-out" />;
}
/** The dates of code and packages say when they last changed, not when they appeared. */
const dated = (h: Pick<WebHit, "published" | "category"> & { site: string }) => { const d = published(h.published); return d && (h.category === "code" || ["github.com", "gitlab.com", "npmjs.com", "pypi.org", "hub.docker.com"].includes(h.site) ? `updated ${d}` : d); };

// -- one result -------------------------------------------------------------------------------------
function Actions({ h, all, q, onSite, onHide, compare }: { h: WebHit; all: WebHit[]; q: string; onSite: (s: string) => void; onHide: (s: string) => void; compare?: ReactNode }) {
  const pages = usePages();
  const go = useNavigate();
  const saved = useSavedPages()?.find((i) => i.id === h.saved_id || i.url === h.url);
  return (
    <span className="flex flex-wrap items-center gap-0.5">
      <button className="btn btn-quiet !h-7 !px-2 text-xs" onClick={() => pages.read(h, all, q)}><BookOpenText size={14} />{h.category === "images" || h.category === "videos" ? "Look closer" : "Read here"}</button>
      <button className="btn btn-quiet !h-7 !px-2 text-xs" aria-pressed={!!saved} onClick={() => (saved ? pages.drop(saved.id) : pages.save({ ...h }))}>{saved ? <><BookmarkCheck size={14} />Saved</> : <><Bookmark size={14} />Save</>}</button>
      <button className="btn btn-quiet !h-7 !px-2 text-xs max-sm:hidden" onClick={() => pages.collect([h])}><FolderPlus size={14} />Collect</button>
      {compare}
      <Menu width={250} align="right" label={`Actions for ${h.title}`} trigger={({ props }) => <IconButton label="More actions" className="!h-7 !w-7" {...props}><MoreHorizontal size={15} /></IconButton>}>
        <MenuItem icon={Copy} onSelect={() => pages.copy(h.url)}>Copy address</MenuItem>
        <MenuItem icon={FolderPlus} onSelect={() => pages.collect([h])}>Add to collection</MenuItem>
        <MenuItem icon={FolderInput} onSelect={() => pages.keepText(h)}>Put its text in my library</MenuItem>
        <MenuLine />
        <MenuItem icon={ScanSearch} onSelect={() => onSite(h.site)}>Search only {h.site}</MenuItem>
        <MenuItem icon={Ban} onSelect={() => onHide(h.site)}>Leave out {h.site}</MenuItem>
        <MenuItem icon={Globe} onSelect={() => go(related(h))}>Find related pages</MenuItem>
      </Menu>
    </span>
  );
}
/** Related pages are found by searching for what this one is called. */
export const related = (h: { title: string; site: string; category?: WebCategory }) => webLink(h.title.replace(/\s*(\.\.\.|…)/g, " ").split(/\s[-|–—·]\s/)[0].trim().slice(0, 160) || h.title.slice(0, 160), { category: h.category === "images" ? "images" : h.category === "videos" ? "videos" : "general" });

function Card({ h, all, q, onSite, onHide, compare }: { h: WebHit; all: WebHit[]; q: string; onSite: (s: string) => void; onHide: (s: string) => void; compare?: ReactNode }) {
  const pages = usePages();
  const [pic, setPic] = useState(!!h.image);
  const line = [dated(h), h.author, h.length].filter(Boolean).join(", ");
  return (
    <article className="group row-hover -mx-2.5 flex gap-4 rounded-xl px-2.5 py-3">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 text-[12.5px]"><SiteIcon site={h.site} /><span className="font-medium">{h.site}</span><span className="faint min-w-0 truncate">{address(h.url).split(" › ").slice(1).join(" › ")}</span></div>
        <h3 className="mt-1 text-[16px] leading-snug font-semibold [text-wrap:pretty]"><a {...pages.link(h)} className="text-ink decoration-out decoration-2 underline-offset-4 group-hover:underline">{h.title}<ArrowUpRight size={14} className="ml-1 inline text-ink-3" aria-label="opens the website" /></a></h3>
        {line && <p className="faint mt-0.5 text-[12.5px]">{line}</p>}
        {h.snippet && <p className="mt-1 line-clamp-3 max-w-[78ch] text-[13.5px] text-ink-2"><Marked text={h.snippet} spans={literalSpans(h.snippet, q)} /></p>}
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-ink-3">{h.facts.map((f) => <span key={f} className="font-medium text-ink-2">{f}</span>)}{h.why.map((w) => <span key={w}>{w}</span>)}</div>
        <div className="mt-1 -ml-2"><Actions {...{ h, all, q, onSite, onHide, compare }} /></div>
      </div>
      {pic && <button className="relative mt-1 h-[92px] w-[148px] shrink-0 overflow-hidden rounded-lg bg-sunken max-sm:h-16 max-sm:w-20" aria-label={`Look closer at ${h.title}`} onClick={() => pages.read(h, all, q)}><img src={`/api/web/image/${h.image}`} alt="" loading="lazy" className="h-full w-full object-cover" onError={() => setPic(false)} />{h.category === "videos" && <><span className="absolute inset-0 grid place-items-center"><span className="grid h-8 w-8 place-items-center rounded-full bg-black/60 text-white"><Play size={15} /></span></span>{h.length && <span className="absolute right-1 bottom-1 rounded bg-black/75 px-1 text-[11px] text-white">{h.length}</span>}</>}</button>}
    </article>
  );
}

function Pictures({ list, q }: { list: WebHit[]; q: string }) {
  const pages = usePages();
  return <ul className="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-2.5 pt-1">{list.map((h) => <Picture key={h.id + h.url} h={h} onOpen={() => pages.read(h, list, q)} />)}</ul>;
}
function Picture({ h, onOpen }: { h: WebHit; onOpen: () => void }) {
  const [bad, setBad] = useState(!h.image);
  return <li className="min-w-0"><button className="group block w-full text-left" onClick={onOpen}><span className="grid h-[148px] place-items-center overflow-hidden rounded-lg bg-sunken ring-1 ring-line transition-shadow group-hover:ring-out">{bad ? <span className="faint px-3 text-center text-xs">This picture could not be fetched</span> : <img src={`/api/web/image/${h.image}`} alt={h.title} loading="lazy" className="h-full w-full object-cover" onError={() => setBad(true)} />}</span><span className="mt-1 block truncate text-[12.5px] font-medium">{h.title}</span><span className="faint flex items-center gap-1.5 text-[11.5px]"><SiteIcon site={h.site} size={12} /><span className="truncate">{h.site}</span>{h.size && <span className="ml-auto shrink-0">{h.size}</span>}</span></button></li>;
}

// -- choices ----------------------------------------------------------------------------------------
function Pick({ icon: I, label, on, onClear, width = 220, children, name }: { icon: LucideIcon; label: string; on: boolean; onClear?: () => void; width?: number; children: ReactNode; name: string }) {
  return <span className={`inline-flex items-center rounded-full border transition-colors ${on ? "border-transparent bg-out-soft" : "border-line hover:border-line-strong"}`}><Menu label={name} width={width} trigger={({ props }) => <button className="flex h-7 items-center gap-1.5 rounded-full pr-2 pl-2.5 text-[12.5px] text-ink-2 hover:text-ink" {...props}><I size={13} /><span className="max-w-[170px] truncate">{label}</span><ChevronDown size={12} /></button>}>{children}</Menu>{on && onClear && <button className="mr-1 grid h-5 w-5 place-items-center rounded-full hover:bg-ink/10" aria-label={`Clear ${name}`} onClick={onClear}><X size={11} /></button>}</span>;
}
function Sites({ label, value, onChange }: { label: string; value: string[]; onChange: (v: string[]) => void }) {
  const [t, setT] = useState("");
  const add = () => { const s = t.trim().replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0].toLowerCase(); if (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(s)) { onChange([...new Set([...value, s])].slice(0, 12)); setT(""); } else if (t.trim()) problem("Type a website such as wikipedia.org"); };
  return <div className="px-2 pb-2"><form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); add(); }}><input className="field min-w-0 flex-1" aria-label={label} placeholder="wikipedia.org" value={t} onChange={(e) => setT(e.target.value)} /><button className="btn">Add</button></form>{value.length > 0 && <div className="mt-1.5 flex flex-wrap gap-1">{value.map((s) => <button key={s} className="chip !h-6" aria-label={`Remove ${s}`} onClick={() => onChange(value.filter((x) => x !== s))}>{s}<X size={11} /></button>)}</div>}</div>;
}

export function WebFilters({ o, set, answer }: { o: WebOptions; set: (p: WebOptions) => void; answer?: WebAnswer }) {
  const st = useWebStatus();
  const s = useSettings();
  const provider = st?.providers.find((p) => p.id === (o.provider ?? answer?.provider ?? st.using));
  const lang = o.language ?? s?.web_language ?? "", region = o.region ?? s?.web_region ?? "", safe = o.safe ?? s?.web_safe ?? 1;
  const when = o.time ? TIMES[o.time] : o.start || o.end ? [o.start && `from ${published(o.start)}`, o.end && `to ${published(o.end)}`].filter(Boolean).join(" ") : "Any time";
  const n = (o.sites?.length ?? 0) + (o.without?.length ?? 0);
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Web filters">
      <Pick icon={CalendarDays} name="time" label={when} width={270} on={!!(o.time || o.start || o.end)} onClear={() => set({ time: undefined, start: undefined, end: undefined })}>
        <MenuItem checked={!o.time && !o.start && !o.end} onSelect={() => set({ time: undefined, start: undefined, end: undefined })}>Any time</MenuItem>
        {(Object.keys(TIMES) as (keyof typeof TIMES)[]).map((k) => <MenuItem key={k} checked={o.time === k} onSelect={() => set({ time: k, start: undefined, end: undefined })}>{TIMES[k]}</MenuItem>)}
        <MenuLine /><div className="grid grid-cols-2 gap-2 p-2 text-xs"><label className="faint">From<input type="date" className="field mt-1 w-full" value={o.start ?? ""} max={o.end} onChange={(e) => set({ start: e.target.value || undefined, time: undefined })} /></label><label className="faint">To<input type="date" className="field mt-1 w-full" value={o.end ?? ""} min={o.start} onChange={(e) => set({ end: e.target.value || undefined, time: undefined })} /></label></div>
      </Pick>
      <Pick icon={Globe} name="websites" label={n ? [o.sites?.length && (o.sites.length === 1 ? o.sites[0] : `${o.sites.length} websites`), o.without?.length && `without ${o.without.length === 1 ? o.without[0] : o.without.length}`].filter(Boolean).join(", ") : "All websites"} width={290} on={n > 0} onClear={() => set({ sites: undefined, without: undefined })}>
        <MenuLabel>Only these websites</MenuLabel><Sites label="Only this website" value={o.sites ?? []} onChange={(sites) => set({ sites })} /><MenuLine /><MenuLabel>Leave these out</MenuLabel><Sites label="Leave out this website" value={o.without ?? []} onChange={(without) => set({ without })} />
      </Pick>
      <Pick icon={Languages} name="language" label={lang ? languageName(lang) : "Any language"} on={o.language !== undefined} onClear={() => set({ language: undefined })}><MenuItem checked={!lang} onSelect={() => set({ language: "" })}>Any language</MenuItem>{LANGUAGES.map((c) => <MenuItem key={c} checked={lang === c} onSelect={() => set({ language: c })}>{languageName(c)}</MenuItem>)}</Pick>
      <Pick icon={MapPin} name="region" label={region ? regionName(region) : "Any region"} on={o.region !== undefined} onClear={() => set({ region: undefined })}><MenuItem checked={!region} onSelect={() => set({ region: "" })}>Any region</MenuItem>{REGIONS.map((c) => <MenuItem key={c} checked={region === c} onSelect={() => set({ region: c })}>{regionName(c)}</MenuItem>)}</Pick>
      <Pick icon={ShieldCheck} name="safe search" label={`Safe search ${["off", "moderate", "strict"][safe]}`} on={o.safe !== undefined} onClear={() => set({ safe: undefined })}>{["Off", "Moderate", "Strict"].map((l, k) => <MenuItem key={l} checked={safe === k} onSelect={() => set({ safe: k })}>{l}</MenuItem>)}</Pick>
      <Pick icon={Server} name="search service" label={provider?.name ?? "Search service"} width={300} on={!!o.provider} onClear={() => set({ provider: undefined })}><MenuItem checked={!o.provider} onSelect={() => set({ provider: undefined })}>Best available</MenuItem>{st?.providers.filter(p=>p.ready && p.categories.includes(o.category ?? "general")).map((p) => <MenuItem key={p.id} checked={o.provider === p.id} disabled={!p.ready} hint={p.ready ? undefined : p.needs_key && !p.has_key ? "needs a key" : "not available"} onSelect={() => set({ provider: p.id })}>{p.name}</MenuItem>)}</Pick>
      <Menu align="right" width={190} label="Sort web results" trigger={({ props }) => <button className="btn btn-quiet !h-7" {...props}><ArrowDownWideNarrow size={14} />{o.sort === "date" ? "Newest first" : "Most relevant"}<ChevronDown size={12} /></button>}><MenuItem checked={o.sort !== "date"} onSelect={() => set({ sort: "relevance" })}>Most relevant</MenuItem><MenuItem checked={o.sort === "date"} onSelect={() => set({ sort: "date" })}>Newest first</MenuItem></Menu>
    </div>
  );
}

// -- the list ---------------------------------------------------------------------------------------
export function WebResults({ q, o, set, scope, track, side }: { q: string; o: WebOptions; set: (o: WebOptions) => void; scope: Exclude<Scope, "local">; track: string; side?: boolean }) {
  const qc = useQueryClient();
  const go = useNavigate();
  const pages = usePages();
  const status = useWebStatus();
  const [stopped, setStopped] = useState(false);
  const [picked, setPicked] = useState<WebHit[]>([]);
  const [comparing, setComparing] = useState(false);
  const key = ["web", q, o, scope];
  const res = useInfiniteQuery({
    queryKey: key, initialPageParam: 1, staleTime: 600_000, gcTime: 1_800_000, retry: false, enabled: !!q && status?.enabled !== false,
    queryFn: ({ pageParam, signal }) => api.post<WebAnswer>("/web/search", { query: q, ...o, page: pageParam, scope, track }, signal),
    getNextPageParam: (l) => (l.more && l.page < 10 ? l.page + 1 : undefined),
  });
  useEffect(() => { setStopped(false); setPicked([]); }, [JSON.stringify(key)]); // eslint-disable-line react-hooks/exhaustive-deps
  const first = res.data?.pages[0], last = res.data?.pages[res.data.pages.length - 1];
  const list = useMemo(() => { const seen = new Set<string>(); return (res.data?.pages ?? []).flatMap((p) => p.results).filter((h) => !seen.has(h.url) && seen.add(h.url)); }, [res.data]);
  const patch = (p: WebOptions) => set(cleanWeb({ ...o, ...p }));
  const stop = () => { setStopped(true); qc.cancelQueries({ queryKey: key }); };
  const again = () => { setStopped(false); res.refetch(); };
  const watch = async () => { try { await api.post("/web/alerts", { query: q, category: o.category === "images" || o.category === "videos" ? "general" : o.category ?? "general", every_hours: 24, sites: o.sites ?? [] }); qc.invalidateQueries({ queryKey: ["alerts"] }); toast("MindSearch will look for new pages once a day", { label: "Topics", run: () => go("/collections?view=topics") }); } catch (e) { problem(e); } };
  const onSite = (s: string) => patch({ sites: [s] }), onHide = (s: string) => patch({ without: [...new Set([...(o.without ?? []), s])] });
  const err = res.error as ApiError | null, pic = o.category === "images";
  const toggle = (h: WebHit) => setPicked((p) => (p.some((x) => x.url === h.url) ? p.filter((x) => x.url !== h.url) : [...p, h]));

  if (status && !status.enabled) return <Empty icon={Globe} title="Searching the web is switched off" action={<button className="btn" onClick={() => go("/settings/web")}>Open settings</button>}>Your own files are searched as before. Nothing leaves this computer.</Empty>;
  return (
    <section aria-label="Results from the web" className={`min-w-0 ${pic ? "" : "max-w-[1060px]"}`}>
      <div className="mt-2 flex flex-col items-start gap-2">
        <Segmented<WebCategory> label="Kind of web results" value={o.category ?? "general"} onChange={(category) => patch({ category })} options={CATEGORIES.filter(c => !status ? c.value==="general" : status.categories.some(k => k.id===c.value && k.providers.some(id=>!o.provider||o.provider===id)))} />
        <WebFilters o={o} set={patch} answer={first} />
      </div>
      <div className="mt-2 flex min-h-7 flex-wrap items-center gap-x-3 gap-y-1 text-[13px]" aria-live="polite">
        {res.isFetching && !res.isFetchingNextPage && !stopped ? <><span className="muted flex items-center gap-2"><Spinner size={14} />Asking {status?.providers.find((p) => p.id === (o.provider ?? status.using))?.name ?? "the web"}</span><button className="btn !h-7 !px-2.5 text-xs" onClick={stop}><CircleStop size={13} />Stop</button></>
          : first && <span className="muted"><span className="font-medium text-ink">{count(list.length, "page")}</span> from {first.provider_name}<span className="faint">{first.cached ? <>, cached {ago(first.at)} <button type="button" className="link ml-1" onClick={async () => { try { const fresh = await api.post<WebAnswer>("/web/search", { query: q, ...o, page: 1, scope, track, fresh: true }); qc.setQueryData(key, { pages: [fresh], pageParams: [1] }); } catch (e) { problem(e); } }}>Refresh</button></> : <> in {first.took_ms < 1000 ? `${Math.round(first.took_ms)} ms` : `${(first.took_ms / 1000).toFixed(1)} s`}</>}{first.merged > 0 && `, ${count(first.merged, "duplicate")} merged`}</span></span>}
        {first && !res.isFetching && <span className="ml-auto flex items-center gap-1"><button className="btn btn-quiet !h-7 !px-2 text-xs" onClick={() => go(`/ask?on=web&q=${encodeURIComponent(q)}`)}><MessageCircleQuestion size={14} />Ask the web</button><button className="btn btn-quiet !h-7 !px-2 text-xs" onClick={watch}><Bell size={14} />Watch topic</button></span>}
      </div>
      {!!first?.failed.length && <p className="muted mt-2 text-xs">Unavailable sources &middot; {first.failed.map((f: { name: string; label?: string; reason: string }) => `${f.label || f.name} (${f.reason})`).join(", ")}</p>}
      {first?.notes.map((n) => <p key={n} className="mt-1.5 rounded-lg bg-out-soft px-3 py-2 text-[13px]">{n}</p>)}
      {stopped && !first ? <Empty icon={CircleStop} title="Search stopped" action={<button className="btn" onClick={again}>Search again</button>}>The request to the search service was cancelled.</Empty>
        : err ? <WebProblem error={err} retry={again} o={o} set={patch} />
          : !first ? <div className="mt-3"><Rows n={5} h={104} /></div>
            : !list.length ? <Empty icon={Globe} title="No pages found" action={Object.keys(cleanWeb({ ...o, category: undefined })).length > 0 && <button className="btn" onClick={() => set(cleanWeb({ category: o.category }))}>Remove filters</button>}>{first.provider_name} answered, but had nothing that fits. Try other words or fewer filters.</Empty>
              : <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2 }} className={pic ? "mt-1" : "mt-1 divide-y divide-line"}>
                {pic ? <Pictures list={list} q={q} /> : list.map((h) => <Card key={h.url} h={h} all={list} q={q} onSite={onSite} onHide={onHide} compare={h.category !== "videos" && <label className="btn btn-quiet !h-7 cursor-pointer !px-2 text-xs max-sm:hidden"><input type="checkbox" className="accent-(--out)" checked={picked.some((x) => x.url === h.url)} onChange={() => toggle(h)} aria-label={`Select ${h.title}`} />Select</label>} />)}
              </motion.div>}
      {first && list.length > 0 && <div className="flex flex-wrap items-center gap-3 py-4">{res.hasNextPage ? <button className="btn" disabled={res.isFetchingNextPage} onClick={() => res.fetchNextPage()}>{res.isFetchingNextPage ? <><Spinner size={14} />Fetching</> : "More results"}</button> : <span className="faint text-[13px]">That is all {first.provider_name} has for this.</span>}{res.isFetchingNextPage && <button className="btn btn-quiet" onClick={() => qc.cancelQueries({ queryKey: key })}>Stop</button>}
        {!!last?.failed.length && <Menu width={300} label="Engines that did not answer" trigger={({ props }) => <button className="faint text-xs underline decoration-dotted underline-offset-4" {...props}>{count(last.failed.length, "engine")} did not answer</button>}>{last.failed.map((f) => <div key={f.name} className="px-2.5 py-1.5 text-[12.5px]"><span className="font-medium">{f.name}</span> <span className="faint">{f.reason}</span></div>)}</Menu>}</div>}
      {!!first?.related.length && <div className="mb-6"><h3 className="h2 mb-1.5">Related searches</h3><div className="flex flex-wrap gap-1.5">{first.related.map((r) => <button key={r} className="chip" onClick={() => go(webLink(r, o, scope))}>{r}</button>)}</div></div>}
      <AnimatePresence>{picked.length > 0 && <motion.div initial={{ y: 60, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 60, opacity: 0 }} transition={{ duration: 0.2, ease: EASE }} className={`glass fixed left-1/2 z-30 flex -translate-x-1/2 items-center gap-1.5 rounded-2xl border border-line py-1.5 pr-1.5 pl-4 shadow-pop ${side ? "bottom-16" : "bottom-5"}`}>
        <span className="mr-2 text-[13px] font-medium whitespace-nowrap">{count(picked.length, "page")} selected</span><button className="btn" disabled={picked.length < 2 || picked.length > 4} title="Choose two to four pages" onClick={() => setComparing(true)}><Scale size={14} />Compare</button><button className="btn" onClick={() => pages.collect(picked)}><FolderPlus size={14} />Add to collection</button><IconButton label="Clear selection" onClick={() => setPicked([])}><X size={15} /></IconButton>
      </motion.div>}</AnimatePresence>
      <CompareSites open={comparing} pages={picked} onClose={() => setComparing(false)} />
    </section>
  );
}

function WebProblem({ error, retry, o, set }: { error: ApiError; retry: () => void; o: WebOptions; set: (o: WebOptions) => void }) {
  const go = useNavigate();
  const setup = ["missing_key", "bad_key", "not_set_up", "off"].includes(error.kind ?? "");
  const title = { engines_failed: "The search engines did not answer", timeout: "The search service took too long", rate_limited: "The search service asks for a pause", missing_key: "This search service needs a key", bad_key: "The key was not accepted", unreachable: "The search service could not be reached", unsupported: "This service cannot do that" }[error.kind ?? ""] ?? "The web search did not work";
  return <Empty icon={Globe} title={title} action={<><button className="btn" onClick={retry}>Try again</button>{o.provider && <button className="btn" onClick={() => set({ provider: undefined })}>Use the best available service</button>}{setup && <button className="btn" onClick={() => go("/settings/web")}>Open settings</button>}</>}>{error.message}{error.retryAfter ? ` Try again in ${count(error.retryAfter, "second")}.` : ""}</Empty>;
}

// -- reading and comparing ----------------------------------------------------------------------------
/** The text of a page, as text. Nothing on it can run, and it is not kept. */
export function Reader() {
  const reader = useUI((s) => s.reader);
  return <AnimatePresence>{reader && <motion.aside key="reader" aria-label="Web page" initial={{ x: 40, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 40, opacity: 0, transition: { duration: 0.13 } }} transition={{ duration: 0.22, ease: EASE }} className="fixed top-0 right-0 bottom-0 z-40 flex w-[min(720px,54vw)] flex-col border-l border-line bg-surface shadow-pop max-lg:w-[min(720px,92vw)] max-sm:left-0 max-sm:w-auto"><Sheet key={reader.page.url} reader={reader} /></motion.aside>}</AnimatePresence>;
}
function Sheet({ reader }: { reader: { page: PageRef; siblings?: PageRef[]; query?: string } }) {
  const setReader = useUI((s) => s.setReader);
  const p = reader.page, list = reader.siblings ?? [], at = list.findIndex((x) => x.url === p.url), q = reader.query ?? "";
  const pages = usePages();
  const go = useNavigate();
  const [full, setFull] = useState(p.category !== "images" && p.category !== "videos");
  const [big, setBig] = useState<"full" | "small" | "none">(p.full_image ? "full" : p.image ? "small" : "none");
  const saved = useSavedPages()?.find((i) => i.url === p.url || i.id === p.saved_id);
  const [page, setPage] = useState<WebPage | null>(null), [error, setError] = useState<ApiError | null>(null);
  const load = () => { const c = new AbortController(); setError(null); api.post<WebPage>("/web/page", { url: p.url }, c.signal).then(setPage).catch((e) => e.name !== "AbortError" && setError(e)); return c; };
  useEffect(() => { if (!full) return; const c = load(); return () => c.abort(); }, [full, p.url]); // eslint-disable-line react-hooks/exhaustive-deps
  const step = (d: number) => { const n = list[at + d]; if (n) setReader({ ...reader, page: n }); };
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if ((e.target as HTMLElement).matches("input,textarea,select") || document.querySelector("[role=dialog],[role=menu]")) return; if (e.key === "Escape") setReader(null); else if (e.key === "ArrowRight" && at >= 0) step(1); else if (e.key === "ArrowLeft" && at >= 0) step(-1); else return; e.preventDefault(); e.stopPropagation(); };
    window.addEventListener("keydown", key, true); return () => window.removeEventListener("keydown", key, true);
  });
  const meta = [page?.author ?? p.author, published(page?.published ?? p.published), page && `${count(page.words, "word")}`].filter(Boolean).join(", ");
  const body = useRef<HTMLDivElement>(null);
  return (
    <>
      <header className="border-b border-line px-4 pt-3 pb-2.5">
        <div className="flex items-start gap-2"><div className="min-w-0 flex-1"><p className="flex items-center gap-2 text-[12.5px]"><SiteIcon site={p.site} /><span className="font-medium">{p.site}</span><span className="rounded bg-out-soft px-1.5 text-[11.5px] font-medium text-out">From the web</span></p><h2 className="mt-1 text-[16px] leading-snug font-semibold">{page?.title ?? p.title}</h2>{meta && <p className="faint text-xs">{meta}</p>}</div>
          {list.length > 1 && at >= 0 && <span className="faint mt-1 text-xs whitespace-nowrap">{at + 1} of {list.length}</span>}<IconButton label="Close page" className="-mt-1 -mr-1.5" onClick={() => setReader(null)}><X size={17} /></IconButton></div>
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          <a className="btn btn-primary" {...pages.link(p)}>Open website<ArrowUpRight size={14} /></a>
          <button className="btn" aria-pressed={!!saved} onClick={() => (saved ? pages.drop(saved.id) : pages.save(p))}>{saved ? <BookmarkCheck size={14} /> : <Bookmark size={14} />}{saved ? "Saved" : "Save"}</button>
          <button className="btn" onClick={() => pages.collect([p])}><FolderPlus size={14} />Collect</button>
          <Menu width={260} label="More for this page" trigger={({ props }) => <IconButton label="More actions" {...props}><MoreHorizontal size={16} /></IconButton>}>
            <MenuItem icon={Copy} onSelect={() => pages.copy(p.url)}>Copy address</MenuItem>
            <MenuItem icon={FolderInput} onSelect={() => pages.keepText(p)}>Put its text in my library</MenuItem>
            <MenuItem icon={Globe} onSelect={() => { setReader(null); go(related({ title: p.title, site: p.site, category: p.category })); }}>Find related pages</MenuItem>
            <MenuItem icon={ScanSearch} onSelect={() => { setReader(null); go(webLink(q || p.title, { sites: [p.site] })); }}>Search only {p.site}</MenuItem>
            <MenuItem icon={MessageCircleQuestion} onSelect={() => { setReader(null); go(`/ask?on=web&q=${encodeURIComponent(p.title)}`); }}>Ask the web about this</MenuItem>
          </Menu>
        </div>
      </header>
      <div ref={body} className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        {!full && <div>
          {big !== "none" && <img src={`/api/web/image/${big === "full" ? p.full_image : p.image}`} alt={p.title} className="max-h-[56vh] w-full rounded-lg bg-sunken object-contain" onError={() => setBig(big === "full" && p.image ? "small" : "none")} />}
          {p.snippet && <p className="mt-3 max-w-[70ch] text-[14.5px] leading-relaxed">{p.snippet}</p>}
          <p className="faint mt-3 text-[13px]">{p.category === "videos" ? "Videos play on their own website." : "Shown through MindSearch, so the website does not see your browser."}{p.size && ` The original is ${p.size} pixels.`}</p>
          <button className="btn mt-3" onClick={() => setFull(true)}><BookOpenText size={14} />Read the page it is on</button></div>}
        {full && error && <Empty icon={Globe} title="This page cannot be shown here" action={<><a className="btn btn-primary" {...pages.link(p)}>Open website</a><button className="btn" onClick={load}>Try again</button></>}>{error.message}</Empty>}
        {full && !error && !page && <Rows n={6} h={64} />}
        {full && page && <>
          {page.notes.map((n) => <p key={n} className="mb-3 rounded-lg bg-out-soft px-3 py-2 text-[13px]">{PAGE_NOTES[n] ?? n}</p>)}
          <div className="prose-doc">{page.blocks.map((b, i) => <Block key={i} b={b} q={q} />)}</div>
          {!page.blocks.length && <p className="muted">There is no text to show. The website itself may have more.</p>}
          <p className="faint mt-6 border-t border-line pt-3 text-xs">Text of {address(page.url)}, fetched {ago(page.fetched_at)}. It is shown without scripts, and it is not kept unless you save it.</p></>}
      </div>
    </>
  );
}
function Block({ b, q }: { b: WebPage["blocks"][number]; q: string }) {
  const t = <Marked text={b.text} spans={q ? literalSpans(b.text, q) : []} />;
  if (b.kind === "heading") return (b.level ?? 2) <= 1 ? <h2>{t}</h2> : <h3>{t}</h3>;
  if (b.kind === "code") return <pre className="my-3 overflow-x-auto rounded-lg bg-sunken p-3 font-mono text-[12.5px]">{b.text}</pre>;
  if (b.kind === "item") return <p className="!my-1 pl-4 -indent-3">• {t}</p>;
  if (b.kind === "quote") return <blockquote className="my-3 border-l-[3px] border-line-strong pl-3 text-ink-2">{t}</blockquote>;
  return <p className="my-3 first:mt-0">{t}</p>;
}

type SiteCompare = { pages: { url: string; title: string; site: string; published: string | null; statements: number; clipped: boolean }[]; agree: { similarity: number; figures_differ: boolean; said: { url: string; site: string; text: string }[] }[]; only: Record<string, string[]>; failed?: { url: string; reason: string }[] };
/** What several websites say about the same thing, in their own sentences. */
function CompareSites({ open, pages, onClose }: { open: boolean; pages: PageRef[]; onClose: () => void }) {
  const [d, setD] = useState<SiteCompare | null>(null), [error, setError] = useState<Error | null>(null);
  useEffect(() => { if (!open) return; const c = new AbortController(); setD(null); setError(null); api.post<SiteCompare>("/web/compare", { urls: pages.map((p) => p.url) }, c.signal).then(setD).catch((e) => e.name !== "AbortError" && setError(e)); return () => c.abort(); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Dialog open={open} onClose={onClose} title={`Compare ${count(pages.length, "website")}`} width={860}>
      {error ? <p className="muted">{error.message}</p> : !d ? <><p className="muted mb-3 flex items-center gap-2"><Spinner />Reading the pages</p><Rows n={4} /></> : <>
        <ul className="mb-4 flex flex-wrap gap-x-5 gap-y-2">{d.pages.map((p) => <li key={p.url} className="flex min-w-0 items-center gap-2"><SiteIcon site={p.site} /><span className="font-medium">{p.site}</span><span className="faint text-xs">{[published(p.published), count(p.statements, "statement")].filter(Boolean).join(", ")}</span></li>)}</ul>
        {d.failed?.map((f) => <p key={f.url} className="mb-2 rounded-lg bg-out-soft px-3 py-2 text-[13px]">{address(f.url)}: {f.reason}</p>)}
        <h3 className="h2 mb-1.5">What more than one of them says</h3>
        {d.agree.length ? <ul className="flex flex-col divide-y divide-line">{d.agree.map((a, i) => <li key={i} className="py-2.5">{a.figures_differ && <span className="mb-1 inline-block rounded bg-out-soft px-1.5 text-xs font-medium text-out">Their figures differ</span>}{a.said.map((s) => <p key={s.url + s.text} className="mt-1 text-[13.5px]"><span className="mr-2 text-xs font-medium text-ink-3">{s.site}</span>{s.text}</p>)}</li>)}</ul> : <p className="muted text-[13px]">No two of them make the same statement in similar words.</p>}
        <div className="mt-5 grid gap-5 sm:grid-cols-2">{d.pages.map((p) => <section key={p.url}><h3 className="h2 mb-1">Only on {p.site}</h3>{d.only[p.url]?.length ? <ul className="flex flex-col gap-1.5 text-[13px] text-ink-2">{d.only[p.url].slice(0, 6).map((t) => <li key={t}>{t}</li>)}</ul> : <p className="faint text-[13px]">Nothing that the others do not also cover.</p>}</section>)}</div>
        <p className="faint mt-5 text-xs">Sentences were matched by meaning on this computer. They are quoted as the websites wrote them, and MindSearch does not judge who is right.</p></>}
    </Dialog>
  );
}

