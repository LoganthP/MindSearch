import { ChevronRight, FolderClosed, Hash, Library, LayoutGrid, Monitor, Moon, PanelLeftClose, PanelLeftOpen, Pause, Scan, Search, Shapes, Sun, WifiOff, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useId, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { count } from "@/lib/format";
import { useGet, useIndex, useSaveSettings, useSettings, useStats } from "@/lib/hooks";
import { MOD } from "@/lib/shortcuts";
import { remember, remembered, useUI, type Focus } from "@/lib/store";
import type { Folder } from "@/lib/types";
import { isAt, placeOf, PLACES, SETTINGS, type Place } from "./nav";
import { EASE, IconButton, Menu, MenuItem, MenuLabel, Tip } from "./ui";

export function Logo({ size = 24 }: { size?: number }) {
  const uid = useId().replace(/:/g, "");
  return (
    <svg width={size} height={size} viewBox="0 0 128 128" fill="none" aria-hidden className="shrink-0">
      <defs>
        <linearGradient id={`${uid}-l`} x1="22" y1="98" x2="64" y2="38" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="var(--cyan)" />
          <stop offset="100%" stopColor="var(--blue)" />
        </linearGradient>
        <linearGradient id={`${uid}-r`} x1="64" y1="38" x2="106" y2="98" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="var(--blue)" />
          <stop offset="100%" stopColor="var(--violet)" />
        </linearGradient>
      </defs>
      <path d="M22 42 Q64 20 106 42" stroke={`url(#${uid}-l)`} strokeOpacity="0.38" strokeWidth="2.6" strokeLinecap="round" />
      <path d="M22 98 L64 78 L106 98" stroke="var(--blue)" strokeOpacity="0.28" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M22 98 V42 L64 80" stroke={`url(#${uid}-l)`} strokeWidth="11" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M106 98 V42 L64 80" stroke={`url(#${uid}-r)`} strokeWidth="11" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M64 23 L76 35 L64 47 L52 35 Z" fill="none" stroke={`url(#${uid}-r)`} strokeWidth="4.4" strokeLinejoin="round" />
      <circle cx="64" cy="35" r="4.6" fill="var(--cyan)" />
      <circle cx="22" cy="42" r="5.5" fill="var(--cyan)" />
      <circle cx="106" cy="42" r="5.5" fill="var(--violet)" />
      <circle cx="64" cy="80" r="5.2" fill="var(--blue)" />
    </svg>
  );
}

/** Navigation at the side: always visible, one click to every module. */
export function Rail() {
  const [chosen, setSlim] = useState(() => remembered<boolean>("ms-rail") ?? false);
  const [tight, setTight] = useState(() => matchMedia("(max-width: 1023px)").matches); // tablets keep the room for the page
  useEffect(() => { const m = matchMedia("(max-width: 1023px)"), f = () => setTight(m.matches); m.addEventListener("change", f); return () => m.removeEventListener("change", f); }, []);
  const slim = chosen || tight;
  const loc = useLocation();
  const last = useUI((s) => s.last);
  // From another page, Search and Ask lead back to where you left them.
  const back = (p: Place) => (isAt(p.to, loc.pathname) ? p.to : p.to === "/" ? `/${last.search}` : p.to === "/ask" && last.ask ? last.ask : p.to);
  const flip = () => { setSlim(!slim); remember("ms-rail", !slim); };
  const item = (p: Place) => {
    const on = isAt(p.to, loc.pathname);
    const link = (
      <NavLink to={back(p)} end={p.to === "/"} aria-label={p.label} className={`relative flex h-8 items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-medium transition-colors duration-150 ${on ? "text-ink" : "text-ink-2 hover:bg-ink/5 hover:text-ink"} ${slim ? "w-9 justify-center !px-0" : ""}`}>
        {on && <motion.span layoutId="rail-on" className="absolute inset-0 rounded-lg bg-blue-soft shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--blue),transparent_72%)]" transition={{ duration: 0.22, ease: EASE }}><span className="absolute top-2 bottom-2 left-0 w-[3px] rounded-full bg-blue" /></motion.span>}
        <p.icon size={16} strokeWidth={on ? 2.2 : 1.9} className={`relative shrink-0 ${on ? "text-blue" : ""}`} />{!slim && <span className="relative truncate">{p.label}</span>}
      </NavLink>
    );
    return <li key={p.to}>{slim ? <Tip text={p.label} side="right">{link}</Tip> : link}</li>;
  };
  return (
    <aside data-chrome className={`relative z-30 flex shrink-0 flex-col border-r border-line bg-rail/95 backdrop-blur-md transition-[width] duration-200 ease-out max-md:hidden ${slim ? "w-[53px]" : "w-[196px]"}`}>
      <NavLink to="/" aria-label="MindSearch, home" className={`flex h-11 items-center gap-2 ${slim ? "justify-center" : "px-3.5"}`}><Logo />{!slim && <span className="text-[15px] font-semibold tracking-[-0.01em]">MindSearch</span>}</NavLink>
      <nav aria-label="Main" className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-2 [scrollbar-width:none]">
        {PLACES.map((g, i) => <div key={g.group} role="group" aria-label={g.group} className={i ? "mt-2.5" : "mt-0.5"}>{slim ? i > 0 && <div className="mx-1.5 mb-2 h-px bg-line" /> : <div className="px-2.5 pb-1 text-[11.5px] font-medium text-ink-3">{g.group}</div>}<ul className="flex flex-col gap-px">{g.items.map(item)}</ul></div>)}
      </nav>
      <IndexCard slim={slim} />
      <div className={`flex gap-px border-t border-line p-2 ${slim ? "flex-col" : "items-center"}`}><ul className="flex-1">{item(SETTINGS)}</ul>{!tight && <IconButton label={slim ? "Widen the menu" : "Narrow the menu"} onClick={flip}>{slim ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}</IconButton>}</div>
    </aside>
  );
}

const Bars = () => <span className="flex h-3 w-3 items-center justify-center gap-[1.5px]" aria-hidden>{[0, 1, 2].map((i) => <motion.span key={i} className="w-[2.5px] rounded-full bg-cyan" animate={{ height: [4, 12, 4] }} transition={{ duration: 0.9, repeat: Infinity, delay: i * 0.15, ease: "easeInOut" }} />)}</span>;

/** What the indexer is doing, from its own reports. */
function IndexCard({ slim }: { slim: boolean }) {
  const s = useIndex();
  const stats = useStats();
  const go = useNavigate();
  if (!s || !stats) return null;
  const done = s.job ? s.job.processed + s.job.failed : 0, all = done + s.waiting, busy = s.state === "working";
  const title = s.state === "paused" ? "Paused" : busy ? (s.stage === "connect" ? "Linking knowledge" : all ? `Reading ${done} of ${all}` : "Checking folders") : "Up to date";
  const sub = s.state === "paused" ? `${count(s.waiting, "file")} waiting` : `${count(stats.status.indexed ?? 0, "file")} searchable`;
  const dot = s.state === "paused" ? <Pause size={12} className="text-warn" /> : busy ? <Bars /> : <span className="h-2 w-2 rounded-full bg-good" />;
  if (slim) return <div className="grid place-items-center pb-2"><Tip side="right" text={`${title}, ${sub}`}><button aria-label={`${title}, ${sub}`} onClick={() => go("/indexing")} className="grid h-8 w-9 place-items-center rounded-lg hover:bg-ink/5">{dot}</button></Tip></div>;
  return (
    <button onClick={() => go("/indexing")} aria-label={`${title}, ${sub}`} className="mx-2 mb-2 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-left transition-colors hover:border-line-strong">
      <span className="flex items-center gap-2 text-[12.5px] font-medium"><span className="grid w-3 place-items-center">{dot}</span><span className="truncate">{title}</span></span><span className="faint tnum block pl-5 text-[11.5px]">{sub}</span>
      {busy && all > 0 && <span className="mt-1 block h-[3px] overflow-hidden rounded-full bg-line"><motion.span className="block h-full origin-left bg-cyan" initial={false} animate={{ scaleX: done / all }} transition={{ duration: 0.4, ease: EASE }} /></span>}
    </button>
  );
}

/** Where you are, what you can do here, and the tools that are always at hand. */
export function ContextBar({ online }: { online: boolean }) {
  const loc = useLocation();
  const go = useNavigate();
  const crumb = useUI((s) => s.crumb);
  const setPalette = useUI((s) => s.setPalette);
  const { group, place } = placeOf(loc.pathname);
  return (
    <header data-chrome className="relative z-20 flex h-11 shrink-0 items-center gap-2 border-b border-line bg-rail/90 px-3.5 backdrop-blur-md max-sm:gap-1 max-sm:px-2.5">
      <NavLink to="/" aria-label="MindSearch, home" className="md:hidden"><Logo size={22} /></NavLink>
      <nav aria-label="Breadcrumbs" className="flex min-w-0 items-center gap-1 text-[13px]">
        <span className="faint max-lg:hidden">{group}</span><ChevronRight size={13} className="shrink-0 text-ink-3 max-lg:hidden" />
        {crumb ? <><button className="shrink-0 text-ink-2 hover:text-ink" onClick={() => go(place.to)}>{place.label}</button><ChevronRight size={13} className="shrink-0 text-ink-3" /><h1 aria-current="page" className="max-w-[30vw] truncate font-semibold max-sm:max-w-[34vw]">{crumb}</h1></> : <h1 aria-current="page" className="truncate font-semibold">{place.label}</h1>}
      </nav>
      <FocusPicker />
      <div id="page-actions" className="ml-auto flex min-w-0 items-center gap-1.5" />
      {!online && <span role="status" className="chip !border-bad/40 text-bad"><WifiOff size={13} />Reconnecting</span>}
      <button className="field flex w-[196px] shrink-0 items-center gap-2 !text-ink-3 transition-colors hover:border-line-strong max-xl:w-auto" aria-label="Quick search and commands" onClick={() => setPalette(true)}><Search size={14} /><span className="flex-1 text-left max-xl:hidden">Jump to anything</span><kbd className="rounded border border-line px-1 font-sans text-[11px] max-sm:hidden">{MOD} K</kbd></button>
      <span className="max-sm:hidden"><ThemeButton /></span>
    </header>
  );
}

function ThemeButton() {
  const s = useSettings();
  const save = useSaveSettings();
  const choices = {system: Monitor, light: Sun, dark: Moon};
  const active = s?.theme ?? "system";
  const Icon = choices[active];
  return <Menu align="right" width={172} label="Theme" trigger={({props})=>
    <button type="button" className="btn btn-quiet !px-2" aria-label={`Theme, ${active}`} title={`Theme, ${active}`} disabled={!s} {...props}>
      <Icon size={16}/>
    </button>}>
    {(["system","light","dark"] as const).map(theme=>
      <MenuItem key={theme} radio icon={choices[theme]} checked={theme===active} onSelect={()=>void save({theme})}>
        {theme[0].toUpperCase()+theme.slice(1)}
      </MenuItem>)}
  </Menu>;
}

/** Buttons that belong to the page, shown in the bar above it. */
export function PageActions({ children }: { children: ReactNode }) {
  const [at, set] = useState<HTMLElement | null>(null);
  useEffect(() => set(document.getElementById("page-actions")), []);
  return at && createPortal(children, at);
}

const FOCUS_ICON = { collection: Library, folder: FolderClosed, project: Shapes, topic: Hash };
/** Workspace focus: work in one project, collection or topic without losing the rest. */
function FocusPicker() {
  const { focus, setFocus } = useUI();
  const [q, setQ] = useState("");
  const { data: cols } = useGet<{ id: number; name: string; files: number }[]>(["collections"], "/collections");
  const { data: folders } = useGet<Folder[]>(["folders"], "/folders");
  const { data: ents } = useGet<{ id: number; name: string; type: string; files: number }[]>(["entities", "focus"], "/graph/entities?type=project,topic&limit=300");
  const all: (Focus & { files: number })[] = [
    ...(cols ?? []).map((c) => ({ kind: "collection" as const, id: c.id, name: c.name, files: c.files })), ...(ents ?? []).filter((e) => e.files > 1).map((e) => ({ kind: e.type as "project" | "topic", id: e.id, name: e.name, files: e.files })),
    ...((folders?.length ?? 0) > 1 ? folders! : []).map((f) => ({ kind: "folder" as const, id: f.id, name: f.label, files: f.files })),
  ];
  const hits = all.filter((x) => x.name.toLowerCase().includes(q.trim().toLowerCase()));
  const Icon = focus ? FOCUS_ICON[focus.kind] : Scan;
  return (
    <span className={`flex h-7 min-w-0 shrink items-center rounded-lg border transition-colors ${focus ? "border-violet/45 bg-violet-soft" : "border-transparent"}`}>
      <Menu width={280} label="Workspace focus" trigger={({ props }) => <button className="flex h-full min-w-0 items-center gap-1.5 rounded-lg px-2 text-[12.5px] text-ink-2 hover:text-ink" title="Limit every page to one part of your library" aria-label={focus ? `Focused on ${focus.name}` : "Focus on part of the library"} {...props}><Icon size={14} className={`shrink-0 ${focus ? "text-violet" : ""}`} /><span className={`truncate ${focus ? "max-w-[150px] font-medium text-ink max-sm:max-w-[72px]" : "max-sm:hidden"}`}>{focus ? focus.name : "Whole library"}</span></button>}>
        <input className="field mb-1 w-full" placeholder="Focus on a project, topic or collection" aria-label="Find something to focus on" value={q} onChange={(e) => setQ(e.target.value)} />
        <MenuItem checked={!focus} onSelect={() => setFocus(null)}>Whole library</MenuItem>
        {(["collection", "project", "topic", "folder"] as const).map((k) => { const l = hits.filter((h) => h.kind === k).slice(0, q ? 12 : 7); return l.length ? <div key={k}><MenuLabel>{{ collection: "Collections", project: "Projects and folders", topic: "Topics", folder: "Library folders" }[k]}</MenuLabel>{l.map((x) => <MenuItem key={x.id} checked={focus?.kind === k && focus.id === x.id} hint={String(x.files)} onSelect={() => { setFocus({ kind: k, id: x.id, name: x.name }); setQ(""); }}>{x.name}</MenuItem>)}</div> : null; })}
        {!hits.length && <MenuLabel>Nothing with that name</MenuLabel>}
      </Menu>
      {focus && <button className="mr-1 grid h-5 w-5 shrink-0 place-items-center rounded-md hover:bg-ink/10" aria-label="Leave focus" onClick={() => setFocus(null)}><X size={12} /></button>}
    </span>
  );
}

/** Thumb-reach navigation on phones. */
export function TabBar() {
  const loc = useLocation();
  const go = useNavigate();
  const [more, setMore] = useState(false);
  useEffect(() => setMore(false), [loc.pathname]);
  const main = [PLACES[0].items[0], PLACES[0].items[1], PLACES[1].items[0], PLACES[1].items[1]];
  const other = !main.some((p) => isAt(p.to, loc.pathname));
  return (
    <>
      <AnimatePresence>{more && <motion.div className="fixed inset-0 z-40 bg-black/45 md:hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }} onClick={() => setMore(false)}>
        <motion.div role="menu" aria-label="All pages" onClick={(e) => e.stopPropagation()} initial={{ y: "100%" }} animate={{ y: 0 }} exit={{ y: "100%" }} transition={{ duration: 0.24, ease: EASE }} className="absolute inset-x-0 bottom-0 rounded-t-2xl border-t border-line bg-surface px-3 pt-3 pb-[calc(64px+env(safe-area-inset-bottom))]">
          {[...PLACES, { group: "MindSearch", items: [SETTINGS] }].map((g) => <div key={g.group} className="mb-2"><div className="faint px-1 pb-1 text-xs">{g.group}</div><div className="grid grid-cols-3 gap-1.5">{g.items.map((p) => <button key={p.to} role="menuitem" onClick={() => { setMore(false); go(p.to); }} className={`flex flex-col items-center gap-1 rounded-xl border px-1 py-2 text-[12px] font-medium ${isAt(p.to, loc.pathname) ? "border-blue/50 bg-blue-soft" : "border-line"}`}><p.icon size={18} className={isAt(p.to, loc.pathname) ? "text-blue" : "text-ink-2"} /><span className="w-full truncate text-center">{p.short ?? p.label}</span></button>)}</div></div>)}
          <div className="flex justify-between px-1 pt-1"><ThemeButton /></div>
        </motion.div></motion.div>}</AnimatePresence>
      <nav data-chrome aria-label="Main, small screens" className="relative z-50 flex h-[52px] shrink-0 border-t border-line bg-rail pb-[env(safe-area-inset-bottom)] md:hidden">
        {main.map((p) => { const on = isAt(p.to, loc.pathname) && !more; return <NavLink key={p.to} to={p.to} end={p.to === "/"} className={`relative flex flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${on ? "text-ink" : "text-ink-2"}`}>{on && <motion.span layoutId="tab-on" className="absolute top-0 h-[2.5px] w-8 rounded-full bg-blue" transition={{ duration: 0.2, ease: EASE }} />}<p.icon size={18} className={on ? "text-blue" : ""} />{p.short ?? p.label}</NavLink>; })}
        <button aria-expanded={more} aria-label="More pages" onClick={() => setMore(!more)} className={`relative flex flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${more || other ? "text-ink" : "text-ink-2"}`}>{other && !more && <motion.span layoutId="tab-on" className="absolute top-0 h-[2.5px] w-8 rounded-full bg-blue" transition={{ duration: 0.2, ease: EASE }} />}<LayoutGrid size={18} />More</button>
      </nav>
    </>
  );
}
