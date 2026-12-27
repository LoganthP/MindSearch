import { AddFiles, Storage } from "@/components/Storage";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { WebResults } from "@/components/Web";
import { cleanWeb, freshKey, useWebStatus, webLink, type Scope, type WebOptions } from "@/lib/web";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDownWideNarrow, Bookmark, Download, Eye, History, Library, Shapes, ChevronDown, Clock, FileText, FolderPlus, Globe, Grid2x2, HardDrive, Layers, Hash, Images, List, MessageCircleQuestion, Rows3, Scale, Search, Waypoints, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { FirstLaunchTour, shouldShowFirstLaunch } from "@/components/FirstLaunchTour";
import { ExportDialog, type ExportRequest } from "@/components/ExportDialog";
import { Logo } from "@/components/Shell";
import { useFileActions } from "@/components/actions";
import { EvidenceList, EvidenceTags } from "@/components/Evidence";
import { FilterBar } from "@/components/FilterBar";
import { ResultCard, ResultRow } from "@/components/ResultItem";
import { ModelConsent, useAddFolder } from "@/components/Setup";
import { Strip } from "@/components/Strip";
import { CategoryIcon, EASE, Empty, Failed, FileThumb, IconButton, Menu, MenuItem, Panel, Rows, Segmented, Spinner } from "@/components/ui";
import { Feed } from "@/components/Feed";
import { Dot } from "@/graph/Finder";
import { api, thumb } from "@/lib/api";
import { ago, bytes, CATEGORY, count, parent } from "@/lib/format";
import { useCrumb, useDebounced, useGet, useIndex, useScoped, useSettings, useSize, useStats } from "@/lib/hooks";
import { isTyping } from "@/lib/shortcuts";
import { focusFrom, problem, toast, useUI, withinOf } from "@/lib/store";
import { literalSpans } from "@/lib/text";
import type { Category, CollectionItem, FileCard, Filters, HistoryItem, Mode, Result, SearchResponse, Sort, Suggestion } from "@/lib/types";
import { Marked } from "@/components/ui";

const parseFilters = <T extends object = Filters>(s: string | null): T => { try { return (s ? JSON.parse(s) : {}) as T; } catch { return {} as T; } };
export const cleanFilters = (f: Filters): Filters => Object.fromEntries(Object.entries(f).filter(([, v]) => v !== null && v !== undefined && v !== false && !(Array.isArray(v) && !v.length)));

/** The address bar holds the whole search, so Back and bookmarks work. */
function useSearchState() {
  const [sp, setSp] = useSearchParams();
  const q = sp.get("q") ?? "";
  const mode = (sp.get("in") ?? "all") as Mode;
  const sort = (sp.get("sort") ?? "relevance") as Sort;
  const raw = sp.get("f");
  const filters = useMemo(() => parseFilters(raw), [raw]);
  const ignore = sp.get("no") ?? "";
  const on = sp.get("on");
  const rawWeb = sp.get("w");
  const web = useMemo(() => parseFilters<WebOptions>(rawWeb), [rawWeb]);
  const active = !!q || Object.keys(filters).length > 0;
  // Until something is searched for, the place to look is the one chosen last.
  const chosen = useUI((s) => s.scope), usual = useSettings()?.search_scope as Scope | undefined;
  const scope: Scope = on === "web" || on === "both" ? on : active ? "local" : chosen ?? usual ?? "local";
  const set = (p: Partial<{ q: string; mode: Mode; sort: Sort; filters: Filters; ignore: string; scope: Scope; web: WebOptions }>, replace = false) => {
    const n = new URLSearchParams(sp);
    const put = (k: string, v: string, none: string) => (v === none ? n.delete(k) : n.set(k, v));
    if (p.q !== undefined) { put("q", p.q.trim(), ""); if (p.q.trim() !== q) n.delete("no"); }
    if (p.mode) put("in", p.mode, "all");
    if (p.sort) put("sort", p.sort, "relevance");
    if (p.filters) put("f", JSON.stringify(cleanFilters(p.filters)), "{}");
    if (p.ignore !== undefined) put("no", p.ignore, "");
    if (p.web) put("w", JSON.stringify(cleanWeb(p.web)), "{}");
    const at = p.scope ?? scope;
    put("on", n.get("q") ? at : "local", "local"); // the web needs words to look for
    if (at === "local") n.delete("w");
    setSp(n, { replace });
  };
  return { q, mode, sort, filters, ignore, scope, web, set, active };
}

export function SearchPage() {
  const st = useSearchState();
  const stats = useStats();
  const focus = useUI((s) => s.focus);
  const body = { query: st.q, mode: st.mode, sort: st.sort, filters: { ...st.filters, ...withinOf(focus) }, ignore: st.ignore ? st.ignore.split(",") : [], limit: 200 };
  // Both halves of a search in files and web carry one key, so that the history shows one search.
  const track = useMemo(freshKey, [st.q, st.scope]); // eslint-disable-line react-hooks/exhaustive-deps
  const local = st.active && st.scope !== "web", web = st.active && st.scope !== "local" && !!st.q;
  // The signal cancels a search that is no longer wanted.
  const res = useQuery({ queryKey: ["search", body], queryFn: ({ signal }) => api.post<SearchResponse>("/search", { ...body, track, scope: st.scope === "both" ? "both" : "local" }, signal), enabled: local, placeholderData: (p) => p });
  const data = local ? res.data : undefined;
  const open = useUI((s) => s.openPreview);
  const [draft, setDraft] = useState(st.q);
  useEffect(() => setDraft(st.q), [st.q]);
  // While typing on the home screen the strip already shows where matches are.
  const live = useDebounced(draft.trim(), 260);
  const peek = useQuery({ queryKey: ["search-peek", live, focus?.id, focus?.kind], queryFn: ({ signal }) => api.post<SearchResponse>("/search", { query: live, limit: 5, record: false, filters: withinOf(focus) }, signal), enabled: !st.active && st.scope !== "web" && live.length > 2 });
  const matched = st.active ? data?.matched : live.length > 2 ? peek.data?.matched : null;
  const loc = useLocation(), setLast = useUI((s) => s.setLast), setScope = useUI((s) => s.setScope);
  useEffect(() => { setLast({ search: loc.search }); }, [loc.search, setLast]);
  const pick = (scope: Scope) => { setScope(scope); if (st.active) st.set({ scope }); };
  const home = !st.active;
  useCrumb(st.q ? `“${st.q}”` : st.active ? "Filtered files" : null);
  if (stats && !stats.folders && !web) return <Welcome />;
  const field = <SearchField value={draft} setValue={setDraft} busy={res.isFetching && st.active} big={home} scope={st.scope} onScope={pick} onSubmit={(q) => st.set({ q, scope: st.scope })} onClear={() => { setDraft(""); if (st.active) st.set({ q: "", filters: {}, mode: "all", sort: "relevance", ignore: "", web: {} }); }} />;
  return home ? (
    <div className="page">
      <Home field={field} strip={<Strip matched={matched ?? null} height={62} onPick={(id) => open({ fileId: id, query: live })} />} scope={st.scope} onSearch={(q) => { setDraft(q); st.set({ q, scope: st.scope }); }} onFilter={(filters) => st.set({ filters, scope: "local" })} typed={live} peek={live.length > 2 && st.scope !== "web" ? peek.data : undefined} />
    </div>
  ) : (
    <div className="page !pt-0">
      <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2, ease: EASE }} className="sticky top-0 z-20 -mx-3.5 flex items-center gap-4 border-b border-line bg-bg/92 px-3.5 py-2 backdrop-blur-md max-sm:-mx-2.5 max-sm:px-2.5">
        <div className="w-[min(640px,100%)] shrink-0 max-lg:w-full max-lg:shrink">{field}</div><div className="min-w-0 flex-1 max-lg:hidden">{local && <Strip matched={matched ?? null} height={34} searching={res.isFetching} onPick={(id) => open({ fileId: id, query: st.q })} />}</div>
      </motion.div>
      {st.scope === "both" && web ? (
        <div className="grid items-start gap-x-5 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <section aria-label="Results from your files" className="mt-3 min-w-0"><SourceHead icon={HardDrive} tone="cyan" title="Your files" note="Searched on this computer" /><LocalSide data={data} q={st.q} loading={res.isLoading} error={res.error} retry={res.refetch} onAll={() => st.set({ scope: "local" })} /></section>
          <div className="mt-3 min-w-0 xl:border-l xl:border-line xl:pl-5"><SourceHead icon={Globe} tone="out" title="The web" note="Only your words were sent" /><WebResults q={st.q} o={st.web} set={(w) => st.set({ web: w })} scope="both" track={track} side /></div>
        </div>
      ) : web ? <WebResults q={st.q} o={st.web} set={(w) => st.set({ web: w })} scope="web" track={track} />
        : <Results st={st} data={data} error={res.error} loading={res.isLoading} stale={res.isPlaceholderData} retry={res.refetch} />}
    </div>
  );
}

const SCOPES: { value: Scope; label: string; icon: typeof Globe }[] = [{ value: "local", label: "My files", icon: HardDrive }, { value: "web", label: "The web", icon: Globe }, { value: "both", label: "Both", icon: Layers }];
const ASK: Record<Scope, string> = { local: "Describe it in your own words, or type a name", web: "Search the public web", both: "Search your files and the web together" };

function SourceHead({ icon: I, tone, title, note }: { icon: typeof Globe; tone: "cyan" | "out"; title: string; note: string }) {
  return <header className={`flex items-center gap-2 border-b-2 pb-1.5 ${tone === "out" ? "border-out" : "border-cyan"}`}><I size={16} className={tone === "out" ? "text-out" : "text-cyan"} /><h2 className="text-[15px] font-semibold">{title}</h2><span className="faint ml-auto text-xs">{note}</span></header>;
}
/** The files half of a combined search: the best ones, with their passage. */
function LocalSide({ data, q, loading, error, retry, onAll }: { data?: SearchResponse; q: string; loading: boolean; error: unknown; retry: () => void; onAll: () => void }) {
  const open = useUI((s) => s.openPreview);
  if (error) return <Failed error={error} retry={retry} />;
  if (loading || !data) return <div className="mt-3"><Rows n={5} h={74} /></div>;
  if (!data.total) return <p className="muted py-6 text-[13.5px]">None of your files match. The results from the web are not affected.</p>;
  const ids = data.results.map((r) => r.file_id);
  return <>
    <p className="muted mt-2 text-[13px]"><span className="font-medium text-ink">{count(data.total, "file")}</span> <span className="faint">in {Math.round(data.took_ms)} ms</span></p>
    <ul className="mt-1">{data.results.slice(0, 8).map((r) => { const p = r.passages[0]; return <li key={r.file_id}><button data-file={r.file_id} className="row-hover -mx-2 flex w-[calc(100%+16px)] gap-3 rounded-xl px-2 py-2 text-left" onClick={() => open({ fileId: r.file_id, query: q, siblings: ids, passage: p && { chunk_id: p.chunk_id, page: p.page, line: p.line } })}><FileThumb rich file={r} className="h-[62px] w-[74px] shrink-0 rounded-lg ring-1 ring-line" /><span className="min-w-0 flex-1"><span className="flex items-center gap-1.5"><CategoryIcon category={r.category} size={14} /><span className="truncate text-[14px] font-semibold">{r.name}</span></span>{p ? <span className="mt-0.5 line-clamp-2 text-[13px] text-ink-2"><Marked text={p.text} spans={p.highlights} /></span> : <span className="faint block truncate text-xs">{parent(r.rel_path)}</span>}<span className="mt-0.5 block"><EvidenceTags why={r.why} /></span></span></button></li>; })}</ul>
    <button className="btn mt-2 mb-6" onClick={onAll}>{data.total > 8 ? `Show all ${count(data.total, "file")}` : "Show only my files"}</button>
  </>;
}

function SearchField({ value, setValue, busy, big, scope, onScope, onSubmit, onClear }: { scope: Scope; onScope: (s: Scope) => void; value: string; setValue: (v: string) => void; busy: boolean; big: boolean; onSubmit: (q: string) => void; onClear: () => void }) {
  const [focus, setFocus] = useState(false);
  const [i, setI] = useState(-1);
  // Focus alone does not cover the page with suggestions; typing, clicking or an arrow key does.
  const [asked, setAsked] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const open = useUI((s) => s.openPreview);
  const dq = useDebounced(value, 90);
  const { data: hints } = useGet<Suggestion[]>(["suggest", dq], focus && scope !== "web" ? `/search/suggest?q=${encodeURIComponent(dq)}` : null, { keep: true });
  const wq = useDebounced(value, 220);
  const { data: outside } = useGet<{ past: string[]; web: string[] }>(["web-suggest", wq], focus && scope !== "local" ? `/web/suggest?q=${encodeURIComponent(wq)}` : null, { keep: true });
  const list = useMemo(() => {
    if (!focus || !asked) return [];
    const seen = new Set<string>(), web: Suggestion[] = scope === "local" ? [] : [...(outside?.past ?? []).map((text) => ({ kind: "recent" as const, text })), ...(outside?.web ?? []).map((text) => ({ kind: "web" as const, text }))];
    const files = scope === "web" ? [] : hints ?? [];
    return (scope === "both" ? [...files.slice(0, 5), ...web] : [...files, ...web]).filter((s) => { const k = s.kind + s.text.toLowerCase(), t = s.text.toLowerCase(); if (s.kind !== "file" && seen.has(t)) return false; seen.add(t); return !seen.has(k) && seen.add(k); }).slice(0, 10);
  }, [focus, asked, hints, outside, scope]);
  const web = useWebStatus(scope !== "local");
  useEffect(() => setI(-1), [dq]);
  const go = (s?: Suggestion) => {
    if (s?.kind === "file") open({ fileId: s.file_id! });
    else { const q = s ? s.text : value; setValue(q); onSubmit(q); }
    input.current?.blur();
  };
  const Icon = { recent: Clock, topic: Hash, file: FileText, web: Globe };
  return (
    <div className="relative z-20">
      <form role="search" onSubmit={(e) => { e.preventDefault(); go(i >= 0 ? list[i] : undefined); }}
        className={`flex items-center gap-2.5 rounded-xl border bg-surface pr-1.5 pl-3.5 transition-[border-color,box-shadow] duration-200 ${focus ? (scope === "web" ? "border-out shadow-[0_0_0_4px_color-mix(in_oklab,var(--out),transparent_84%)]" : "border-cyan shadow-[0_0_0_4px_color-mix(in_oklab,var(--cyan),transparent_84%)]") : big ? "border-line-strong shadow-pop" : "border-line-strong"}`}>
        <span className="grid w-5 place-items-center">{busy ? <Spinner size={18} /> : <Search size={19} className={`transition-colors ${focus ? "text-cyan" : "text-ink-3"}`} />}</span>
        <input ref={input} data-search autoFocus={big} value={value} onChange={(e) => { setValue(e.target.value); setAsked(true); }} onFocus={() => setFocus(true)} onClick={() => setAsked(true)} onBlur={() => setTimeout(() => { setFocus(false); setAsked(false); }, 120)} maxLength={1000} spellCheck={false} autoComplete="off"
          role="combobox" aria-expanded={list.length > 0} aria-controls="suggestions" aria-activedescendant={i >= 0 ? `sg-${i}` : undefined} aria-label={scope === "web" ? "Search the web" : scope === "both" ? "Search your files and the web" : "Search your files"} placeholder={ASK[scope]} className={`min-w-0 flex-1 bg-transparent outline-none placeholder:text-ink-3 ${big ? "h-12 text-[16.5px]" : "h-[38px] text-[15px]"}`}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" && !asked && !value) { setAsked(true); e.preventDefault(); e.stopPropagation(); }
            else if (e.key === "ArrowDown" && list.length) { setI((i + 1) % list.length); e.preventDefault(); e.stopPropagation(); }
            else if (e.key === "ArrowUp" && list.length) { setI(i <= 0 ? list.length - 1 : i - 1); e.preventDefault(); e.stopPropagation(); }
            else if (e.key === "Escape") { if (value) onClear(); else input.current?.blur(); e.stopPropagation(); }
          }} />
        {value && <IconButton label="Clear search" onClick={() => { onClear(); input.current?.focus(); }}><X size={16} /></IconButton>}
        {!big && <Menu align="right" width={250} label="Where to search" trigger={({ props }) => { const S = SCOPES.find((x) => x.value === scope)!; return <button type="button" className={`btn btn-quiet !h-8 !px-2 ${scope === "web" ? "!text-out" : ""}`} aria-label={`Searching in: ${S.label}`} {...props}><S.icon size={15} /><span className="max-sm:hidden">{S.label}</span><ChevronDown size={12} /></button>; }}>{SCOPES.map((s) => <MenuItem key={s.value} icon={s.icon} checked={s.value === scope} onSelect={() => { onScope(s.value); }}>{s.label}</MenuItem>)}</Menu>}
        <button className="btn btn-primary !h-8 max-sm:hidden" disabled={!value.trim()}>Search</button>
      </form>
      {big && <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1"><Segmented<Scope> label="Where to search" value={scope} onChange={onScope} options={SCOPES} />
        <span className="muted text-[12.5px]">{scope === "local" ? "Stays on this computer" : web && !web.enabled ? "Searching the web is switched off in Settings" : `Your words go to ${web?.providers.find((p) => p.id === web.using)?.name ?? "a search service"}${scope === "both" ? ", your files do not" : ""}`}</span></div>}
      <AnimatePresence>
        {list.length > 0 && (
          <motion.ul id="suggestions" role="listbox" aria-label="Suggestions" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.08 } }} transition={{ duration: 0.16, ease: EASE }} className="glass absolute inset-x-0 top-[calc(100%+6px)] overflow-hidden rounded-xl border border-line p-1 shadow-pop">
            {list.map((s, n) => { const I = Icon[s.kind]; return (
              <li key={s.kind + s.text + n} id={`sg-${n}`} role="option" aria-selected={n === i} onPointerDown={(e) => { e.preventDefault(); go(s); }} onPointerMove={() => setI(n)} className={`flex h-8 cursor-pointer items-center gap-2.5 rounded-lg px-2.5 text-[13.5px] ${n === i ? "bg-ink/8" : ""}`}>
                {s.kind === "file" ? <CategoryIcon category={s.category!} /> : <I size={15} className="text-ink-3" />}<span className="flex-1 truncate"><Marked text={s.text} spans={literalSpans(s.text, dq)} /></span><span className="faint text-xs">{s.kind === "recent" ? "Recent" : s.kind === "web" ? "From the web" : s.kind === "file" ? "File" : `${s.detail}, ${count(s.files ?? 0, "file")}`}</span></li>); })}
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  );
}

type SavedSearch = { id: number; name: string; query: string; mode: string; filters: Filters; scope?: Scope; web?: WebOptions };
export const searchLink = (h: { query: string; mode: string; filters: Filters; scope?: Scope; web?: WebOptions }) => { const { within: _w, ...f } = h.filters; return `/?${new URLSearchParams({ ...(h.query ? { q: h.query } : {}), ...(h.mode !== "all" ? { in: h.mode } : {}), ...(Object.keys(f).length ? { f: JSON.stringify(f) } : {}), ...(h.scope && h.scope !== "local" ? { on: h.scope, ...(h.web && Object.keys(cleanWeb(h.web)).length ? { w: JSON.stringify(cleanWeb(h.web)) } : {}) } : {}) })}`; };

function Home({ field, strip, onSearch, onFilter, typed, peek, scope }: { scope: Scope; field: ReactNode; strip: ReactNode; onSearch: (q: string) => void; onFilter: (f: Filters) => void; typed: string; peek?: SearchResponse }) {
  const stats = useStats();
  const index = useIndex();
  const { openPreview: open, focus } = useUI();
  const { data: recent } = useGet<FileCard[]>(["recent", "indexed"], "/files/recent?limit=12");
  const { data: opened } = useGet<FileCard[]>(["recent", "opened", 6], "/files/recent?limit=6&by=opened");
  const { data: past } = useGet<HistoryItem[]>(["history", "seen", 30], "/discover/history?limit=30");
  // The same search made twice is listed once, as it was last.
  const history = useMemo(() => { const seen = new Set<string>(); return past?.filter((h) => { const k = h.query.toLowerCase() + JSON.stringify([h.filters, h.scope, h.web]); return !seen.has(k) && seen.add(k); }).slice(0, 6); }, [past]);
  const { data: saved } = useGet<SavedSearch[]>(["saved"], "/search/saved");
  const { data: ideas } = useScoped<{ id: number; name: string; type: string; files: number }[]>(["entities", "ideas"], "/graph/entities?type=topic,technology,project&limit=14");
  const { data: cols } = useGet<CollectionItem[]>(["collections"], "/collections");
  const go = useNavigate();
  if (!stats) return <Rows n={3} />;
  const total = stats.status.indexed ?? 0, cats = (Object.entries(stats.categories) as [Category, number][]).sort((a, b) => b[1] - a[1]);
  const asks = (ideas ?? []).filter((t) => t.type !== "project").slice(0, 4).map((t) => (t.type === "topic" ? `my notes about ${t.name.toLowerCase()}` : `files that mention ${t.name}`));
  const live = !!peek && !!typed;
  return (
    <div className="grid grid-cols-12 gap-2.5">
      <section className="panel relative z-10 col-span-12 px-4 pt-4 pb-3">
        <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-x-4"><h1 className="text-[22px] leading-tight font-semibold tracking-[-0.015em]">{scope === "web" ? "What do you want to find out?" : "What are you trying to remember?"}</h1>
          <p className="muted text-[12.5px]" aria-live="polite">{live ? `${count(peek.total, "file")} so far. Press Enter to see ${peek.total === 1 ? "it" : "them"}.` : index?.state === "working" ? `Indexing now. ${count(total, "file")} searchable so far.` : `${count(total, "file")} remembered, ${bytes(stats.size)}`}</p></div>
        {field}
        {scope !== "web" && <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {cats.map(([c, n]) => <button key={c} className="chip" onClick={() => onFilter({ categories: [c] })}><CategoryIcon category={c} size={14} />{CATEGORY[c].many}<span className="faint tnum">{n}</span></button>)}
          {asks.length > 0 && <span className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] max-xl:hidden"><span className="faint">Try</span>{asks.slice(0, 3).map((q) => <button key={q} className="link" onClick={() => onSearch(q)}>{q}</button>)}</span>}
        </div>}
        {scope !== "web" && <div className="mt-2">{strip}</div>}
        <AnimatePresence initial={false}>{live && peek.total > 0 && <motion.ul key="peek" aria-label="Best matches so far" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.2, ease: EASE }} className="grid gap-2 overflow-hidden pt-1 sm:grid-cols-2 lg:grid-cols-5">{peek.results.map((r) => <li key={r.file_id} className="min-w-0"><button className="row-hover flex w-full items-center gap-2 rounded-lg p-1 text-left" onClick={() => open({ fileId: r.file_id, query: typed, passage: r.passages[0] })}><FileThumb file={r} className="h-9 w-9 shrink-0 rounded-md" /><span className="min-w-0"><span className="block truncate font-medium">{r.name}</span><span className="faint block truncate text-xs">{r.passages[0]?.text ?? parent(r.rel_path)}</span></span></button></li>)}</motion.ul>}</AnimatePresence>
      </section>
      {stats.waiting_for_text_model > 0 && !stats.abilities.meaning && <div className="col-span-12"><ModelConsent /></div>}

      <div className="col-span-8 flex min-w-0 flex-col gap-2.5 max-lg:col-span-12">
      <Panel title="Recently indexed" icon={Clock} tone="cyan" action={<button className="btn btn-quiet !h-7 !px-2 text-xs" onClick={() => go("/activity?show=indexed")}>See all</button>}>
        <ul className="grid grid-cols-6 gap-2 max-xl:grid-cols-4 max-sm:grid-cols-3">{recent?.slice(0, 12).map((f, i) => <motion.li key={f.file_id} className={`min-w-0 ${i >= 8 ? "max-xl:hidden" : ""}`} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2, delay: i * 0.018, ease: EASE }}><button className="group block w-full text-left" onClick={() => open({ fileId: f.file_id, siblings: recent.map((x) => x.file_id) })}><FileThumb rich file={f} className="h-[92px] w-full rounded-lg ring-1 ring-line transition-shadow group-hover:ring-line-strong" /><span className="mt-1 block truncate text-[12.5px] font-medium">{f.name}</span><span className="faint block truncate text-[11.5px]">{parent(f.rel_path) || "Top folder"}</span></button></motion.li>)}</ul>
      </Panel>
        <Feed limit={6} compact />
      </div>
      <div className="col-span-4 flex min-w-0 flex-col gap-2.5 max-lg:col-span-12">
      <Panel title="Search history" icon={History} action={history?.length ? <button className="btn btn-quiet !h-7 !px-2 text-xs" onClick={() => go("/activity?show=search")}>See all</button> : undefined}>
        {history?.length ? <ul>{history.map((h) => <li key={h.id}><button className="row-hover -mx-1.5 flex w-[calc(100%+12px)] items-center gap-2.5 rounded-lg px-1.5 py-[5px] text-left" onClick={() => { useUI.getState().setFocus(focusFrom(h.filters.within)); go(searchLink(h)); }}><span className="flex w-[62px] shrink-0">{h.files.slice(0, 3).map((f, i) => <FileThumb key={f.file_id} file={f} className={`h-7 w-7 rounded-md ring-2 ring-surface ${i ? "-ml-2.5" : ""}`} />)}{!h.files.length && <span className={`grid h-7 w-7 place-items-center rounded-md ${h.scope && h.scope !== "local" ? "bg-out-soft" : "bg-sunken"}`}>{h.scope && h.scope !== "local" ? <Globe size={13} className="text-out" /> : <Search size={13} className="text-ink-3" />}</span>}</span><span className="min-w-0 flex-1"><span className="block truncate font-medium">{h.name || h.query}</span><span className="faint block text-[11.5px]">{h.scope === "web" ? "The web, " : h.scope === "both" ? "Files and web, " : ""}{count(h.scope === "web" ? h.web_count ?? 0 : h.result_count, h.scope === "web" ? "page" : "result")}, {ago(h.at)}</span></span></button></li>)}</ul>
          : <><p className="muted mb-1.5 text-[12.5px]">What you look for is kept here, on this computer. Some ideas from your files:</p><ul>{asks.map((q) => <li key={q}><button className="row-hover -mx-1.5 flex w-[calc(100%+12px)] items-center gap-2 rounded-lg px-1.5 py-1.5 text-left" onClick={() => onSearch(q)}><Search size={13} className="text-ink-3" />{q}</button></li>)}</ul></>}
        {!!saved?.length && <div className="mt-2 flex flex-wrap gap-1.5 border-t border-line pt-2">{saved.slice(0, 5).map((s) => <button key={s.id} className="chip" title="Saved search" onClick={() => go(searchLink(s))}><Bookmark size={12} className="text-violet" /><span className="max-w-[150px] truncate">{s.name}</span></button>)}</div>}
      </Panel>
        <Panel title={focus ? `In ${focus.name}` : "Jump into"} icon={Shapes} tone="violet" action={<button className="btn btn-quiet !h-7 !px-2 text-xs" onClick={() => go("/explore")}>Explore</button>}><div className="flex flex-wrap gap-1.5">{ideas?.map((e) => <button key={e.id} className="chip" onClick={() => go(`/graph?node=${e.id}`)}><Dot type={e.type} size={8} /><span className="max-w-[170px] truncate">{e.name}</span><span className="faint tnum">{e.files}</span></button>)}</div></Panel>
        <Panel title="Collections" icon={Library} action={<button className="btn btn-quiet !h-7 !px-2 text-xs" onClick={() => go("/collections")}>{cols?.length ? "See all" : "Start one"}</button>}>
          {cols?.length ? <ul className="grid grid-cols-2 gap-1.5">{cols.slice(0, 4).map((c) => <li key={c.id} className="min-w-0"><button className="row-hover flex w-full items-center gap-2 rounded-lg p-1 text-left" onClick={() => go(`/collections/${c.id}`)}>{c.covers[0] ? <FileThumb file={c.covers[0]} className="h-9 w-9 shrink-0 rounded-md" /> : <span className="grid h-9 w-9 shrink-0 place-items-center rounded-md bg-sunken"><Library size={15} className="text-ink-3" /></span>}<span className="min-w-0"><span className="block truncate font-medium">{c.name}</span><span className="faint text-[11.5px]">{[count(c.files, "file"), c.pages ? count(c.pages, "web page") : ""].filter(Boolean).join(", ")}</span></span></button></li>)}</ul> : <p className="muted text-[12.5px]">Group files that belong together. Your folders stay as they are.</p>}
        </Panel>
        {!!opened?.length && <Panel title="Looked at lately" icon={Eye}><ul>{opened.slice(0, 5).map((f) => <li key={f.file_id}><button data-file={f.file_id} className="row-hover -mx-1.5 flex w-[calc(100%+12px)] items-center gap-2 rounded-lg px-1.5 py-1 text-left" onClick={() => open({ fileId: f.file_id })}><CategoryIcon category={f.category} size={14} /><span className="min-w-0 flex-1 truncate">{f.name}</span></button></li>)}</ul></Panel>}
      </div>
    </div>
  );
}

function Welcome() {
  const online=useSettings()?.web_enabled;
  const { start, dialog } = useAddFolder();
  const go = useNavigate();
  const [words, setWords] = useState("");
  const [tour, setTour] = useState(() => Boolean(window.__TAURI__) && shouldShowFirstLaunch());
  return (
    <div className="mx-auto flex max-w-[740px] flex-col gap-5 px-5 pt-[5vh] pb-10">
      <div className="flex flex-wrap items-start gap-4">
        <div className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl border border-line bg-surface shadow-lift"><Logo size={38} /></div>
        <div className="min-w-0 flex-1">
          <h1 className="text-[28px] leading-tight font-bold tracking-[-0.025em]">Welcome to MindSearch</h1>
          <p className="muted mt-1.5 text-[14.5px]">Find anything you have saved — by describing it. Your documents, images and code stay private on this computer.</p>
        </div>
        <button className="btn shrink-0" onClick={() => setTour(true)}>Quick tour</button>
      </div>
      <div className="grid gap-2.5 sm:grid-cols-3">
        <div className="panel p-3.5"><HardDrive size={16} className="text-cyan" /><h2 className="mt-2 text-[13px] font-semibold">Private local search</h2><p className="faint mt-1 text-[12px]">Instant full-text and semantic indexing across PDFs, Office files, images, code and archives.</p></div>
        <div className="panel p-3.5"><MessageCircleQuestion size={16} className="text-blue" /><h2 className="mt-2 text-[13px] font-semibold">Cited AI answers</h2><p className="faint mt-1 text-[12px]">Ask questions across your files, public open web sources, or both together with verifiable citations.</p></div>
        <div className="panel p-3.5"><Waypoints size={16} className="text-violet" /><h2 className="mt-2 text-[13px] font-semibold">Knowledge graph</h2><p className="faint mt-1 text-[12px]">Explore connected topics, projects, timelines and visual clusters in 2D and 3D.</p></div>
      </div>
      {online && <section className="panel p-5"><h2 className="h2">Search public sources</h2><p className="muted mt-1 mb-3 text-[13.5px]">Search Wikipedia, Microsoft Learn, MDN and Crossref. Only the submitted query goes to these services.</p><form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (words.trim()) go(webLink(words.trim())); }}><input className="field min-w-0 flex-1" aria-label="Search the web" value={words} onChange={(e) => setWords(e.target.value)} maxLength={400} /><button className="btn" disabled={!words.trim()}><Globe size={14} />Search</button></form></section>}
      <Storage/><section className="panel p-5"><h2 className="h2">{window.__TAURI__ ? "Add individual files or folders" : "Choose your first folder"}</h2><p className="muted mt-1 mb-4 text-[13.5px]">Documents or a project folder is a good start. You can add more, pause or remove folders at any time.</p><AddFiles/> <button className="btn" onClick={start}><FolderPlus size={15} />Add a folder</button></section>
      <ModelConsent />
      {dialog}
      <FirstLaunchTour open={tour} onClose={() => setTour(false)} />
    </div>
  );
}

const SORTS: { value: Sort; label: string }[] = [{ value: "relevance", label: "Best match" }, { value: "modified", label: "Last modified" }, { value: "created", label: "Created" }, { value: "size", label: "Largest" }, { value: "name", label: "Name" }];
type View = "list" | "grid" | "gallery";

function Results({ st, data, error, loading, stale, retry }: { st: ReturnType<typeof useSearchState>; data?: SearchResponse; error: unknown; loading: boolean; stale: boolean; retry: () => void }) {
  const [pref, setPref] = useState<View | null>(null);
  const [grouped, setGrouped] = useState(false);
  const [i, setI] = useState(0);
  const [exportReq, setExportReq] = useState<ExportRequest | null>(null);
  const { openPreview, preview, picked, togglePicked, clearPicked, collect } = useUI();
  const a = useFileActions();
  const go = useNavigate();
  const qc = useQueryClient();
  const onlyImages = !!data?.total && data.results.every((r) => r.category === "image");
  const view: View = pref ?? (onlyImages ? "gallery" : "list");
  const results = useMemo(() => {
    const r = data?.results ?? [];
    if (!grouped) return r;
    const order = [...new Set(r.map((x) => x.category))];
    return order.flatMap((c) => r.filter((x) => x.category === c));
  }, [data, grouped]);
  useEffect(() => { setI(0); }, [st.q, st.mode, st.sort, st.filters]);
  const ids = useMemo(() => results.map((r) => r.file_id), [results]);
  const show = (r: Result, p = r.passages[0]) => openPreview({ fileId: r.file_id, query: st.q, siblings: ids, passage: p && { chunk_id: p.chunk_id, page: p.page ?? r.image?.embedded_page ?? null, line: p.line }, tab: "preview" });
  const at = useRef(i);
  at.current = i;
  useEffect(() => { if (preview) { const n = ids.indexOf(preview.fileId); if (n >= 0) setI(n); } }, [preview, ids]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (isTyping(e) && !(e.target as HTMLElement).matches("[data-search]")) return;
      if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector("[role=dialog],[role=menu]") || !results.length) return;
      const typing = isTyping(e);
      const move = (n: number) => { const k = Math.max(0, Math.min(results.length - 1, n)); setI(k); if (useUI.getState().preview) show(results[k]); e.preventDefault(); };
      if (e.key === "ArrowDown") move(typing ? 0 : at.current + 1);
      else if (e.key === "ArrowUp") move(at.current - 1);
      else if (typing) return;
      else if (e.key === "Enter" && !(e.target as HTMLElement).closest("button,a,[role=tab]")) { a.open(results[at.current].file_id); e.preventDefault(); }
            if (typing && (e.key === "ArrowDown")) (e.target as HTMLElement).blur();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }); // always sees the current list
  const save = async () => {
    try { await api.post("/search/saved", { name: st.q || "Filtered files", query: st.q, mode: st.mode, filters: st.filters, scope: st.scope, web: st.web }); qc.invalidateQueries({ queryKey: ["saved"] }); toast("Search saved. You will find it on the start page and in Collections."); } catch (e) { problem(e); }
  };
  if (error) return <Failed error={error} retry={retry} />;
  return (
    <div className="pb-20">
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <Segmented label="Search in" value={st.mode} onChange={(mode) => st.set({ mode })} options={[{ value: "all", label: "Everything" }, { value: "documents", label: "Documents" }, { value: "images", label: "Images" }]} />
        <FilterBar filters={st.filters} onChange={(filters) => st.set({ filters })} />
        <span className="ml-auto flex items-center gap-1">
          <Menu align="right" width={190} label="Sort" trigger={({ props }) => <button className="btn btn-quiet" {...props}><ArrowDownWideNarrow size={15} />{SORTS.find((s) => s.value === st.sort)?.label}<ChevronDown size={13} /></button>}>{SORTS.map((s) => <MenuItem key={s.value} checked={s.value === st.sort} onSelect={() => st.set({ sort: s.value })}>{s.label}</MenuItem>)}</Menu>
          <IconButton label={grouped ? "Stop grouping by type" : "Group by type"} aria-pressed={grouped} className={grouped ? "!text-cyan" : ""} onClick={() => setGrouped(!grouped)}><Rows3 size={16} /></IconButton>
          <Segmented small label="View" value={view} onChange={setPref} options={[{ value: "list", label: "List", icon: List }, { value: "grid", label: "Grid", icon: Grid2x2 }, { value: "gallery", label: "Gallery", icon: Images }]} />
          <IconButton label="Export search results" disabled={!results.length} onClick={() => setExportReq({
            title: "Export search results",
            defaultName: st.q ? `mindsearch-${st.q.slice(0, 40)}` : "mindsearch-results",
            kind: "rows",
            formats: ["csv", "xlsx", "json", "md", "pdf"],
            params: {
              title: st.q ? `Search results: ${st.q}` : "Search results",
              columns: ["file_id", "name", "category", "ext", "size", "modified", "path", "excerpt"],
              rows: results.map((r) => ({
                file_id: r.file_id, name: r.name, category: r.category, ext: r.ext, size: r.size,
                modified: new Date(r.modified * 1000).toLocaleString(), path: r.path,
                excerpt: r.passages[0]?.text?.slice(0, 300) ?? "",
              })),
            },
          })}><Download size={16} /></IconButton>
          <IconButton label="Save this search" onClick={save}><Bookmark size={16} /></IconButton>
        </span>
      </div>
      <div className="mt-1.5 flex min-h-7 flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px]" aria-live="polite">
        {data && <span className="muted"><span className="tnum font-medium text-ink">{count(data.total, "result")}</span>{st.q && data.understood.text && data.understood.text.toLowerCase() !== st.q.toLowerCase() && <> for <span className="text-ink">{data.understood.text}</span></>} <span className="faint tnum">in {data.took_ms < 1000 ? `${Math.round(data.took_ms)} ms` : `${(data.took_ms / 1000).toFixed(1)} s`}</span></span>}
        {data?.understood.chips.map((c) => <span key={c.kind + c.label} className="chip chip-on">{c.label}{c.removable && <button aria-label={`Ignore “${c.label}”`} title="Search without this" onClick={() => st.set({ ignore: [st.ignore, c.kind].filter(Boolean).join(",") })}><X size={12} /></button>}</span>)}
        {st.ignore && <button className="link text-xs" onClick={() => st.set({ ignore: "" })}>Use detected filters again</button>}
      </div>
      {data?.notes.map((n) => <p key={n} className="mt-2 rounded-lg bg-violet-soft px-3 py-2 text-[13px]">{n} <button className="font-medium underline underline-offset-2" onClick={() => go("/settings/models")}>Open models</button></p>)}
      {loading && !data ? <div className="mt-4"><Rows n={6} h={96} /></div> : data && !data.total ? <Nothing st={st} /> : data && (
        <div className={`mt-2 transition-opacity duration-150 ${stale ? "opacity-55" : ""}`}>
          {view === "list" ? <div className="flex items-start gap-3"><div className="min-w-0 flex-1"><ListView results={results} i={i} picked={picked} grouped={grouped} onPick={togglePicked} onOpen={(n, p) => { setI(n); show(results[n], p); }} animateKey={`${st.q}|${st.mode}`} /></div>{results[i] && <Beside r={results[i]} q={st.q} onOpen={(p) => show(results[i], p)} />}</div>
            : view === "grid" ? <GridView results={results} i={i} picked={picked} onPick={togglePicked} onOpen={(n) => { setI(n); show(results[n]); }} />
              : <Gallery results={results} i={i} onOpen={(n) => { setI(n); show(results[n]); }} />}
        </div>
      )}

      <AnimatePresence>
        {picked.length > 0 && (
          <motion.div initial={{ y: 60, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 60, opacity: 0 }} transition={{ duration: 0.2, ease: EASE }} className="glass fixed bottom-5 left-1/2 z-30 flex -translate-x-1/2 items-center gap-1.5 rounded-2xl border border-line py-1.5 pr-1.5 pl-4 shadow-pop">
            <span className="tnum mr-2 text-[13px] font-medium whitespace-nowrap">{count(picked.length, "file")} selected</span>
            <button className="btn" onClick={() => collect(picked)}><FolderPlus size={14} />Add to collection</button>
            <button className="btn" onClick={() => go(`/ask?files=${picked.join(",")}`)}><MessageCircleQuestion size={14} />Ask about these</button>
            {picked.length >= 2 && picked.length <= 6 && <button className="btn" onClick={() => go(`/ask?files=${picked.join(",")}&compare=1`)}><Scale size={14} />Compare</button>}
            <IconButton label="Clear selection" onClick={clearPicked}><X size={15} /></IconButton>
          </motion.div>
        )}
      </AnimatePresence>
      <ExportDialog request={exportReq} onClose={() => setExportReq(null)} />
    </div>
  );
}

function Nothing({ st }: { st: ReturnType<typeof useSearchState> }) {
  const has = Object.keys(st.filters).length > 0 || st.mode !== "all";
  const index = useIndex();
  return (
    <Empty icon={Search} title="Nothing in your library matches" action={<>{has && <button className="btn" onClick={() => st.set({ filters: {}, mode: "all" })}>Remove filters</button>}<button className="btn" onClick={() => document.querySelector<HTMLInputElement>("[data-search]")?.select()}>Change the words</button>{!!st.q && <button className="btn" onClick={() => st.set({ scope: "web" })}><Globe size={14} />Search the web instead</button>}</>}>
      {index?.waiting ? `${count(index.waiting, "file")} still waiting to be indexed, so the answer may appear shortly.` : "MindSearch shows nothing rather than a weak guess. Try describing what the file is about, or a word you remember from it."}
    </Empty>
  );
}

/** Scrolls inside the page container, and only draws rows near the viewport. */
function useScroller() {
  const ref = useRef<HTMLDivElement>(null);
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [top, setTop] = useState(0);
  useEffect(() => {
    const s = ref.current?.closest<HTMLElement>(".overflow-y-auto") ?? null;
    setEl(s);
    if (s && ref.current) setTop(ref.current.getBoundingClientRect().top - s.getBoundingClientRect().top + s.scrollTop);
  }, []);
  return { ref, el, top };
}

function ListView({ results, i, picked, grouped, onPick, onOpen, animateKey }: { results: Result[]; i: number; picked: number[]; grouped: boolean; onPick: (id: number) => void; onOpen: (n: number, p?: Result["passages"][0]) => void; animateKey: string }) {
  const { ref, el, top } = useScroller();
  const v = useVirtualizer({ count: results.length, getScrollElement: () => el, estimateSize: () => 100, overscan: 6, scrollMargin: top, getItemKey: (n) => results[n].file_id });
  useEffect(() => { if (el) v.scrollToIndex(i, { align: "auto" }); }, [i]); // eslint-disable-line react-hooks/exhaustive-deps
  // Only the first screen of a new search staggers in.
  const fresh = useRef("");
  const stagger = fresh.current !== animateKey;
  useEffect(() => { const t = setTimeout(() => { fresh.current = animateKey; }, 500); return () => clearTimeout(t); }, [animateKey]);
  return (
    <div ref={ref} role="listbox" aria-label="Results" className="relative" style={{ height: v.getTotalSize() }}>
      {v.getVirtualItems().map((it) => {
        const r = results[it.index];
        const head = grouped && (it.index === 0 || results[it.index - 1].category !== r.category);
        return (
          <div key={it.key} ref={v.measureElement} data-index={it.index} className="absolute inset-x-0 pb-0.5" style={{ transform: `translateY(${it.start - top}px)` }}>
            {head && <h2 className="h2 px-3 pt-4 pb-1">{CATEGORY[r.category].many}</h2>}
            <motion.div initial={stagger && it.index < 9 ? { opacity: 0, y: 8 } : false} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.22, delay: Math.min(it.index, 8) * 0.025, ease: EASE }}>
              <ResultRow r={r} active={it.index === i} picked={picked.includes(r.file_id)} onPick={() => onPick(r.file_id)} onOpen={(p) => onOpen(it.index, p)} />
            </motion.div>
          </div>
        );
      })}
    </div>
  );
}

function GridView({ results, i, picked, onPick, onOpen }: { results: Result[]; i: number; picked: number[]; onPick: (id: number) => void; onOpen: (n: number) => void }) {
  return <div role="listbox" aria-label="Results" className="mt-2 grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-2.5">{results.map((r, n) => <ResultCard key={r.file_id} r={r} active={n === i} picked={picked.includes(r.file_id)} onPick={() => onPick(r.file_id)} onOpen={() => onOpen(n)} />)}</div>;
}

/** Justified rows: every picture keeps its shape. */
export function Gallery({ results, i, onOpen, target = 210, badge }: { results: Result[]; i: number; onOpen: (n: number) => void; target?: number; badge?: (r: Result) => React.ReactNode }) {
  const [ref, { width }] = useSize<HTMLDivElement>();
  const rows = useMemo(() => {
    const out: { items: { r: Result; n: number; w: number }[]; h: number }[] = [];
    let row: { r: Result; n: number; a: number }[] = [], sum = 0;
    const gap = 8;
    const flush = (last: boolean) => { const h = Math.min(last ? target : 1e9, (width - gap * (row.length - 1)) / sum); out.push({ h, items: row.map((x) => ({ r: x.r, n: x.n, w: x.a * h })) }); row = []; sum = 0; };
    results.forEach((r, n) => { const a = r.image && !r.image.embedded ? Math.min(3, Math.max(0.5, r.image.width / r.image.height)) : 0.78; row.push({ r, n, a }); sum += a; if (sum * target + gap * (row.length - 1) >= width) flush(false); });
    if (row.length) flush(true);
    return out;
  }, [results, width, target]);
  return (
    <div ref={ref} role="listbox" aria-label="Pictures" className="mt-2 flex flex-col gap-2">
      {width > 0 && rows.map((row, k) => (
        <div key={k} className="flex gap-2" style={{ height: row.h }}>
          {row.items.map(({ r, n, w }) => (
            <button key={r.file_id} role="option" aria-selected={n === i} aria-label={r.name} onClick={() => onOpen(n)} className={`group relative overflow-hidden rounded-lg bg-sunken ${n === i ? "ring-2 ring-cyan" : ""}`} style={{ width: w }}>
              {r.has_thumbnail ? <img src={thumb(r.file_id)} alt="" loading="lazy" className="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.03]" /> : <FileThumb file={r} className="h-full w-full" />}
              <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 to-transparent px-2.5 pt-8 pb-2 text-left text-xs text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"><span className="block truncate font-medium">{r.name}</span><span className="opacity-80">{r.image && !r.image.embedded ? `${r.image.width} × ${r.image.height}` : CATEGORY[r.category].one}</span></span>
              {badge?.(r)}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

/** The selected result, already open beside the list. */
function Beside({ r, q, onOpen }: { r: Result; q: string; onOpen: (p?: Result["passages"][0]) => void }) {
  const a = useFileActions();
  const go = useNavigate();
  const open = useUI((s) => s.openPreview);
  const { data: rel } = useGet<{ file_id: number; similarity: number; shared: { name: string }[]; file: FileCard }[]>(["related", r.file_id, 4], `/files/${r.file_id}/related?limit=4`, { keep: true });
  return (
    <aside aria-label="Selected result" className="sticky top-[62px] w-[344px] shrink-0 max-xl:hidden">
      <AnimatePresence mode="wait" initial={false}><motion.div key={r.file_id} initial={{ opacity: 0, x: 6 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, transition: { duration: 0.06 } }} transition={{ duration: 0.18, ease: EASE }} className="panel max-h-[calc(100vh-128px)] overflow-y-auto">
        <button className="block w-full" aria-label={`Preview ${r.name}`} onClick={() => onOpen(r.passages[0])}><FileThumb rich file={r} fit="contain" className="h-[172px] w-full rounded-t-xl border-b border-line" /></button>
        <div className="px-3 pt-2.5 pb-3">
          <h2 className="truncate text-[14.5px] font-semibold" title={r.name}>{r.name}</h2><p className="faint truncate text-xs">{[parent(r.rel_path), ago(r.modified), bytes(r.size)].filter(Boolean).join(",  ")}</p>
          <div className="mt-2 flex items-center gap-1.5"><button className="btn btn-primary" onClick={() => onOpen(r.passages[0])}>Preview</button><button className="btn" onClick={() => a.open(r.file_id)}>{a.openLabel}</button><span className="ml-auto flex"><IconButton label="Show relationships" onClick={() => go(`/graph?file=${r.file_id}`)}><Waypoints size={15} /></IconButton><IconButton label="Add to collection" onClick={() => a.collect([r.file_id])}><FolderPlus size={15} /></IconButton></span></div>
          {q && r.why.length > 0 && <section aria-label="Why this result" className="mt-3 border-t border-line pt-2.5"><h3 className="h2 mb-1.5">Why this result</h3><EvidenceList why={r.why} /></section>}
          {!!rel?.length && <section className="mt-3 border-t border-line pt-2.5"><h3 className="h2 mb-1">Related files</h3><ul>{rel.map((x) => <li key={x.file_id}><button className="row-hover -mx-1.5 flex w-[calc(100%+12px)] items-center gap-2 rounded-lg px-1.5 py-1 text-left" onClick={() => open({ fileId: x.file_id })}><FileThumb file={x.file} className="h-8 w-8 shrink-0 rounded-md" /><span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-medium">{x.file.name}</span><span className="faint block truncate text-[11.5px]">{x.shared.length ? x.shared.slice(0, 3).map((k) => k.name).join(", ") : "Close in content"}</span></span><span className="faint tnum text-xs" title="Cosine similarity">{x.similarity.toFixed(2)}</span></button></li>)}</ul></section>}
        </div>
      </motion.div></AnimatePresence>
    </aside>
  );
}
