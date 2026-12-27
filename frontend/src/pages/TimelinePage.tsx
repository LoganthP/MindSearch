import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronLeft, ChevronRight, CirclePlus, Download, Eye, FilePen, FolderInput, History, ScanLine, Search, Trash2, TriangleAlert, X, type LucideIcon } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { CategoryIcon, EASE, Empty, Failed, Menu, MenuItem, MenuLabel, Rows, Segmented } from "@/components/ui";
import { api } from "@/lib/api";
import { CATEGORIES, CATEGORY, count, time } from "@/lib/format";
import { useDebounced, useGet, useSettings, useSize } from "@/lib/hooks";
import { scopeOf, useUI } from "@/lib/store";
import { searchLink } from "./SearchPage";
import type { Category, Folder, TimelineEvent, TimelineGroup } from "@/lib/types";

type Unit = "day" | "week" | "month" | "year";
interface Bounds { first: string | null; last: string | null; app_since: string | null; today: string; missing_created: number; files: number }
interface Heat { days: Record<string, { total: number; kinds: Record<string, number>; categories: Record<string, number> }>; timezone: string }
const FILE = { file_modified: "Modified", file_created: "Created" };
const APP = { indexed: "Indexed", modified: "Change noticed", renamed: "Moved or renamed", removed: "Removed", failed: "Could not be read", opened: "Opened", previewed: "Previewed", search: "Searched" };
export const EVENT: Record<string, { label: string; icon: LucideIcon }> = {
  file_modified: { label: "Modified", icon: FilePen }, file_created: { label: "Created", icon: CirclePlus }, indexed: { label: "Indexed by MindSearch", icon: ScanLine }, modified: { label: "MindSearch noticed a change", icon: History }, renamed: { label: "Moved or renamed", icon: FolderInput },
  removed: { label: "Left the library", icon: Trash2 }, failed: { label: "Could not be read", icon: TriangleAlert }, opened: { label: "Opened from MindSearch", icon: Download }, previewed: { label: "Previewed", icon: Eye }, search: { label: "You searched for", icon: Search },
};
const D = (s: string) => new Date(`${s}T12:00:00`);
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const add = (s: string, n: number) => { const d = D(s); d.setDate(d.getDate() + n); return iso(d); };
const monday = (s: string) => add(s, -((D(s).getDay() + 6) % 7));
const say = (s: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(undefined, o).format(D(s));

function windowOf(unit: Unit, at: string): [string, string] {
  if (unit === "day") return [at, at];
  if (unit === "week") return [monday(at), add(monday(at), 6)];
  const d = D(at);
  if (unit === "month") return [iso(new Date(d.getFullYear(), d.getMonth(), 1, 12)), iso(new Date(d.getFullYear(), d.getMonth() + 1, 0, 12))];
  return [`${d.getFullYear()}-01-01`, `${d.getFullYear()}-12-31`];
}
const step = (unit: Unit, at: string, n: number) => { const d = D(at); if (unit === "day") return add(at, n); if (unit === "week") return add(at, 7 * n); if (unit === "month") return iso(new Date(d.getFullYear(), d.getMonth() + n, 1, 12)); return iso(new Date(d.getFullYear() + n, 0, 1, 12)); };
function title(unit: Unit, [a, b]: [string, string]) {
  if (unit === "day") return say(a, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  if (unit === "week") return `${say(a, { day: "numeric", month: "short" })} to ${say(b, { day: "numeric", month: "short", year: "numeric" })}`;
  return unit === "month" ? say(a, { month: "long", year: "numeric" }) : a.slice(0, 4);
}

export default function TimelinePage() {
  const { data: b } = useGet<Bounds>(["timeline", "bounds"], "/timeline/bounds");
  const settings = useSettings();
  const [unit, setUnit] = useState<Unit>("month");
  const [at, setAt] = useState<string | null>(null);
  const [custom, setCustom] = useState<[string, string] | null>(null);
  const [cats, setCats] = useState<string[]>([]);
  const [kinds, setKinds] = useState<string[]>([]);
  const [scope, setScope] = useState<{ key: "folder_id" | "collection_id" | "project_id"; id: number; name: string } | null>(null);
  const [text, setText] = useState("");
  const dtext = useDebounced(text.trim(), 250);
  const { data: folders } = useGet<Folder[]>(["folders"], "/folders");
  const { data: collections } = useGet<{ id: number; name: string }[]>(["collections"], "/collections");
  const { data: projects } = useGet<{ id: number; name: string; files: number }[]>(["entities", "project"], "/graph/entities?type=project");
  useEffect(() => { if (b && !at) setAt(b.last && b.last < b.today ? b.last : b.today); }, [b, at]);
  const span = custom ?? (at ? windowOf(unit, at) : null);
  const focus = useUI((s) => s.focus);
  const filter = { categories: cats, kinds, text: dtext, ...scopeOf(focus), ...(scope ? { [scope.key]: scope.id } : {}) };
  const list = useQuery({ queryKey: ["timeline", "groups", span, unit, filter], enabled: !!span, placeholderData: (p: { groups: TimelineGroup[]; truncated: boolean } | undefined) => p, queryFn: ({ signal }) => api.post<{ groups: TimelineGroup[]; truncated: boolean }>("/timeline", { start: span![0], end: span![1], unit: unit === "year" && !custom ? "month" : "day", per_group: unit === "year" ? 12 : 200, ...filter }, signal) });
  if (!b || !at || !span) return <div className="page"><Rows /></div>;
  if (!b.files) return <Empty title="No history yet">Once files are indexed, this page shows when you made and changed them, and what you did in MindSearch.</Empty>;
  const zoom = (d: number) => { const u: Unit[] = ["day", "week", "month", "year"]; setCustom(null); setUnit(u[Math.max(0, Math.min(3, u.indexOf(unit) + d))]); };
  const flip = (l: string[], v: string) => (l.includes(v) ? l.filter((x) => x !== v) : [...l, v]);
  const go = (n: number) => { setCustom(null); setAt(step(unit, at, n)); };
  return (
    <div className="page" onWheel={(e) => { if (e.ctrlKey && Math.abs(e.deltaY) > 8) zoom(e.deltaY > 0 ? 1 : -1); }}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="h1 mr-3 !text-[17px]">{custom ? `${say(custom[0], { day: "numeric", month: "short", year: "numeric" })} to ${say(custom[1], { day: "numeric", month: "short", year: "numeric" })}` : title(unit, span)}</h2>
        <button className="btn btn-icon" aria-label="Earlier" onClick={() => go(-1)}><ChevronLeft size={16} /></button><button className="btn btn-icon" aria-label="Later" disabled={span[1] >= b.today && !custom} onClick={() => go(1)}><ChevronRight size={16} /></button><button className="btn" onClick={() => { setCustom(null); setAt(b.today); }}>Today</button>
        <span className="ml-auto"><Segmented label="Zoom" value={unit} onChange={(u) => { setCustom(null); setUnit(u); }} options={(["day", "week", "month", "year"] as Unit[]).map((u) => ({ value: u, label: u[0].toUpperCase() + u.slice(1) }))} /></span>
      </div>
      <Heatmap year={Number(at.slice(0, 4))} today={b.today} filter={filter} selected={span} onPick={(d) => { setCustom(null); setUnit("day"); setAt(d); }} onRange={(a, z) => { setCustom([a, z]); setAt(a); }} onYear={(y) => { setCustom(null); setAt(`${y}-${y === Number(b.today.slice(0, 4)) ? b.today.slice(5) : "12-31"}`); if (unit !== "year") setUnit("year"); }} />
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <Menu label="File types" trigger={({ props }) => <button className={`chip ${cats.length ? "chip-on" : ""}`} {...props}>{cats.length ? cats.map((c) => CATEGORY[c as Category].many).join(", ") : "All file types"}<ChevronDown size={12} /></button>}>{CATEGORIES.map((c) => <MenuItem key={c} keep checked={cats.includes(c)} onSelect={() => setCats(flip(cats, c))}>{CATEGORY[c].many}</MenuItem>)}</Menu>
        <Menu label="Events" width={240} trigger={({ props }) => <button className={`chip ${kinds.length ? "chip-on" : ""}`} {...props}>{kinds.length ? kinds.map((k) => ({ ...FILE, ...APP })[k as "indexed"]).join(", ") : "All events"}<ChevronDown size={12} /></button>}>
          <MenuLabel>From your computer’s file dates</MenuLabel>{Object.entries(FILE).map(([k, l]) => <MenuItem key={k} keep checked={kinds.includes(k)} onSelect={() => setKinds(flip(kinds, k))}>{l}</MenuItem>)}<MenuLabel>What happened in MindSearch</MenuLabel>{Object.entries(APP).map(([k, l]) => <MenuItem key={k} keep checked={kinds.includes(k)} onSelect={() => setKinds(flip(kinds, k))}>{l}</MenuItem>)}
        </Menu>
        <Menu label="Where" width={260} trigger={({ props }) => <button className={`chip ${scope ? "chip-on" : ""}`} {...props}>{scope?.name ?? focus?.name ?? "Everywhere"}<ChevronDown size={12} /></button>}>
          <MenuItem checked={!scope} onSelect={() => setScope(null)}>Everywhere</MenuItem>{!!projects?.length && <MenuLabel>Projects</MenuLabel>}{projects?.map((p) => <MenuItem key={p.id} onSelect={() => setScope({ key: "project_id", id: p.id, name: p.name })}>{p.name}</MenuItem>)}
          {!!collections?.length && <MenuLabel>Collections</MenuLabel>}{collections?.map((p) => <MenuItem key={p.id} onSelect={() => setScope({ key: "collection_id", id: p.id, name: p.name })}>{p.name}</MenuItem>)}{(folders?.length ?? 0) > 1 && <MenuLabel>Folders</MenuLabel>}{(folders?.length ?? 0) > 1 && folders!.map((p) => <MenuItem key={p.id} onSelect={() => setScope({ key: "folder_id", id: p.id, name: p.label })}>{p.label}</MenuItem>)}
        </Menu>
        <span className="relative"><Search size={13} className="absolute top-1/2 left-2.5 -translate-y-1/2 text-ink-3" /><input className="field !h-7 w-52 !rounded-full !pl-8" aria-label="Filter by name" placeholder="Name or search text" value={text} onChange={(e) => setText(e.target.value)} />{text && <button aria-label="Clear" className="absolute top-1/2 right-2 -translate-y-1/2" onClick={() => setText("")}><X size={12} /></button>}</span>
        <span className="faint ml-auto text-xs">{settings?.timezone} time{b.missing_created === b.files ? ". This system does not record creation dates." : ""}</span>
      </div>
      <div className={`panel mt-2.5 px-3.5 pt-3 transition-opacity ${list.isPlaceholderData ? "opacity-55" : ""}`}>
        {list.error ? <Failed error={list.error} retry={list.refetch} /> : !list.data ? <Rows /> : !list.data.groups.length ? <Empty title="Nothing recorded in this period" action={b.last && <button className="btn" onClick={() => { setCustom(null); setAt(b.last!); }}>Go to the latest change</button>}>MindSearch only shows dates it can read or has recorded itself.</Empty>
          : <div className="relative">{list.data.groups.map((g) => <Group key={g.key} g={g} month={unit === "year" && !custom} single={list.data!.groups.length === 1} onOpenMonth={() => { setCustom(null); setUnit("month"); setAt(g.key); }} />)}</div>}
        {list.data?.truncated && <p className="faint mt-3 text-xs">There is more than fits here. Choose a shorter period or a filter.</p>}
      </div>
    </div>
  );
}

function Heatmap({ year, today, filter, selected, onPick, onRange, onYear }: { year: number; today: string; filter: object; selected: [string, string]; onPick: (d: string) => void; onRange: (a: string, b: string) => void; onYear: (y: number) => void }) {
  const { data } = useQuery({ queryKey: ["timeline", "heat", year, filter], placeholderData: (p: Heat | undefined) => p, queryFn: ({ signal }) => api.post<Heat>("/timeline/heatmap", { start: `${year}-01-01`, end: `${year}-12-31`, ...filter }, signal) });
  const [drag, setDrag] = useState<[string, string] | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [scroller, { width }, node] = useSize<HTMLDivElement>();
  const cell = Math.max(16, Math.min(24, Math.floor((width - 2) / 53)));
  const weeks = useMemo(() => { const out: string[][] = []; let d = monday(`${year}-01-01`); while (d <= `${year}-12-31`) { out.push(Array.from({ length: 7 }, (_, i) => add(d, i))); d = add(d, 7); } return out; }, [year]);
  const max = Math.max(1, ...Object.values(data?.days ?? {}).map((d) => d.total));
  // Square-root steps, so one busy day does not wash out the quiet ones.
  const level = (n: number) => (n ? Math.max(1, Math.ceil(4 * Math.sqrt(n / max))) : 0);
  const range = drag ? ([...drag].sort() as [string, string]) : selected;
  const total = Object.values(data?.days ?? {}).reduce((a, d) => a + d.total, 0);
  useEffect(() => { const w = weeks.findIndex((x) => x.includes(selected[1] > `${year}-12-31` ? `${year}-12-31` : selected[1])); if (node.current && w > 0) node.current.scrollLeft = Math.max(0, w * cell - node.current.clientWidth + 120); }, [selected[1], weeks, cell]); // eslint-disable-line react-hooks/exhaustive-deps
  const h = hover ? data?.days[hover] : null;
  return (
    <section aria-label={`Activity in ${year}`} className="panel mt-2.5 px-3 pt-2 pb-2.5">
      <div className="mb-2 flex items-center gap-1 text-[13px]"><button className="btn btn-quiet btn-icon !h-6 !w-6" aria-label="Previous year" onClick={() => onYear(year - 1)}><ChevronLeft size={14} /></button><span className="tnum font-semibold">{year}</span><button className="btn btn-quiet btn-icon !h-6 !w-6" aria-label="Next year" disabled={year >= Number(today.slice(0, 4))} onClick={() => onYear(year + 1)}><ChevronRight size={14} /></button>
        <span className="muted ml-2" aria-live="polite">{hover ? `${say(hover, { weekday: "short", day: "numeric", month: "long" })}: ${h ? [...Object.entries(h.kinds)].map(([k, n]) => `${n} ${({ ...FILE, ...APP })[k as "indexed"].toLowerCase()}`).join(", ") : "nothing recorded"}` : `${count(total, "event")}. Drag across days to choose a period.`}</span></div>
      <div ref={scroller} className="overflow-x-auto pb-1"><div className="inline-block min-w-full">
        <div className="faint flex h-4 text-[11px]" aria-hidden>{weeks.map((w, i) => { const f = w.find((d) => d.endsWith("-01") && d.startsWith(String(year))); return <span key={i} className="shrink-0 whitespace-nowrap" style={{ width: cell }}>{f ? say(f, { month: "short" }) : ""}</span>; })}</div>
        <div role="grid" aria-label="Days" className="flex select-none" onPointerLeave={() => { setHover(null); setDrag(null); }} onPointerUp={() => { if (drag) { const [a, z] = [...drag].sort(); a === z ? onPick(a) : onRange(a, z); setDrag(null); } }}>
          {weeks.map((w, i) => <div key={i} role="row" className="flex shrink-0 flex-col">{w.map((d) => {
            const n = data?.days[d]?.total ?? 0, out = !d.startsWith(String(year)) || d > today, on = !out && d >= range[0] && d <= range[1];
            return <button key={d} role="gridcell" disabled={out} tabIndex={d === selected[0] ? 0 : -1} aria-label={`${say(d, { day: "numeric", month: "long" })}, ${count(n, "event")}`} data-day={d} aria-selected={on} style={{ width: cell, height: Math.min(cell, 19) }} className={`grid place-items-center outline-offset-0 ${out ? "invisible" : ""}`} onPointerDown={(e) => { setDrag([d, d]); e.currentTarget.releasePointerCapture?.(e.pointerId); }} onPointerEnter={() => { setHover(d); if (drag) setDrag([drag[0], d]); }}
              onKeyDown={(e) => { const m: Record<string, number> = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 }; if (m[e.key]) { e.preventDefault(); e.stopPropagation(); (node.current?.querySelector(`[data-day="${add(d, m[e.key])}"]`) as HTMLElement)?.focus(); } if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick(d); } }}>
              <span className={`rounded-[3.5px] transition-[background-color] duration-200 ${on ? "ring-[1.5px] ring-ink" : ""}`} style={{ width: cell - 4, height: Math.min(cell, 19) - 4, background: n ? `color-mix(in oklab, var(--cyan) ${[0, 28, 50, 74, 100][level(n)]}%, var(--sunken))` : "var(--sunken)", boxShadow: n ? undefined : "inset 0 0 0 1px var(--line)" }} /></button>; })}</div>)}
        </div></div></div>
      <div className="faint mt-1.5 flex items-center gap-1.5 text-[11px]">Fewer{[0, 28, 50, 74, 100].map((p) => <span key={p} className="h-[11px] w-[11px] rounded-[3px]" style={{ background: p ? `color-mix(in oklab, var(--cyan) ${p}%, var(--sunken))` : "var(--sunken)", boxShadow: p ? undefined : "inset 0 0 0 1px var(--line)" }} />)}More, up to {max} a day</div>
    </section>
  );
}

function Group({ g, month, single, onOpenMonth }: { g: TimelineGroup; month: boolean; single: boolean; onOpenMonth: () => void }) {
  const [open, setOpen] = useState(single || g.total <= 12);
  const shown = open ? g.events : g.events.slice(0, 6);
  const cats = Object.entries(g.categories).sort((a, b) => b[1] - a[1]) as [Category, number][];
  const sum = cats.reduce((a, [, n]) => a + n, 0);
  return (
    <section className="relative pb-4 pl-5">
      <span className="absolute top-2 left-0 h-2.5 w-2.5 rounded-full bg-cyan" /><span className="absolute top-5 bottom-0 left-[4.5px] w-px bg-line" />
      <div className="mb-1 flex flex-wrap items-center gap-3"><h2 className="text-[15px] font-semibold">{month ? <button className="hover:underline" onClick={onOpenMonth}>{say(g.key, { month: "long" })}</button> : say(g.key, { weekday: "long", day: "numeric", month: "long" })}</h2><span className="faint tnum text-xs">{count(g.total, "event")}</span>
        {sum > 3 && <span className="flex h-1.5 w-32 gap-[2px] overflow-hidden rounded-full" title={cats.map(([c, n]) => `${CATEGORY[c]?.many ?? c}: ${n}`).join(", ")}>{cats.map(([c, n]) => <span key={c} style={{ flex: n, background: `var(--c-${c})` }} />)}</span>}</div>
      <ul className={shown.length > 8 ? "gap-x-6 xl:grid xl:grid-cols-2" : ""}><AnimatePresence initial={false}>{shown.map((e, i) => <motion.li key={`${e.kind}-${e.at}-${e.file_id}-${i}`} initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.18, ease: EASE }} className="overflow-hidden"><EventRow e={e} month={month} /></motion.li>)}</AnimatePresence></ul>
      {month && g.total > g.events.length ? <button className="link mt-1 text-[13px]" onClick={onOpenMonth}>All {g.total} events in {say(g.key, { month: "long" })}</button> : g.events.length > 6 && !single && g.total > 12 && <button className="link mt-1 text-[13px]" onClick={() => setOpen(!open)}>{open ? "Show fewer" : `Show ${g.events.length - 6} more`}</button>}
    </section>
  );
}

export function EventRow({ e, month }: { e: TimelineEvent; month?: boolean }) {
  const open = useUI((s) => s.openPreview);
  const go = useNavigate();
  const k = EVENT[e.kind] ?? EVENT.indexed;
  const can = e.kind === "search" || !!e.file_id;
  return (
    <button disabled={!can} data-file={e.file_id && e.kind !== "removed" ? e.file_id : undefined} onClick={() => (e.kind === "search" ? go(searchLink({ query: e.name, mode: "all", filters: {} })) : open({ fileId: e.file_id! }))} className="row-hover -ml-2 flex w-[calc(100%+8px)] items-center gap-2.5 rounded-lg px-2 py-[5px] text-left disabled:cursor-default">
      <span className={`faint tnum shrink-0 text-xs ${month ? "w-24" : "w-11"}`}>{month ? new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" }).format(new Date(e.at * 1000)) + ", " : ""}{time(e.at)}</span>
      <k.icon size={15} className={`shrink-0 ${e.kind === "failed" ? "text-bad" : "text-ink-3"}`} />
      {e.category && <CategoryIcon category={e.category} size={15} />}
      <span className="min-w-0 truncate font-medium">{e.kind === "search" ? `“${e.name}”` : e.name ?? "A removed file"}</span>
      <span className="faint truncate text-xs">{e.kind === "search" ? count(e.result_count ?? 0, "result") : k.label}{e.detail?.reason ? `: ${e.detail.reason}` : ""}</span>
    </button>
  );
}
