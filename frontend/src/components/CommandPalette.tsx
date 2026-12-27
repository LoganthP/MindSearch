import { Bell, Bookmark, Box, CornerDownLeft, DatabaseBackup, FileSearch, Globe, HeartPulse, MessageCircleQuestion, Hash, Keyboard, Layers, Library, Monitor, Moon, Pause, Play, RefreshCw, RotateCcw, Rows3, Scan, Search, Settings, Shapes, Square, Sun, type LucideIcon } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";

import { useNavigate } from "react-router-dom";
import { api } from "@/lib/api";
import { Dot } from "@/graph/Finder";
import { TYPES } from "@/graph/meta";
import { useDebounced, useGet, useIndex, useSaveSettings, useSettings } from "@/lib/hooks";
import { JUMPS, MOD } from "@/lib/shortcuts";
import { problem, toast, useUI } from "@/lib/store";
import type { Category, FileCard, GNode, Suggestion } from "@/lib/types";
import { webLink } from "@/lib/web";
import { PLACES, SETTINGS } from "./nav";
import { CategoryIcon, Dialog, EASE } from "./ui";

type Cmd = { id: string; group: string; label: string; icon: LucideIcon; run: () => void; words?: string; keys?: string };
const WORDS: Record<string, string> = { "/": "find home", "/ask": "question chat assistant", "/visual": "image picture multimodal", "/explore": "browse discover clusters topics", "/graph": "relationships network", "/constellation": "stars map space similar", "/timeline": "calendar dates", "/indexing": "folders add", "/activity": "history log recent" };

export function CommandPalette() {
  const { palette, setPalette, openPreview, setShortcuts, focus, setFocus } = useUI();
  const settings = useSettings();
  const go = useNavigate();
  const set = useSaveSettings();
  const index = useIndex();
  const [q, setQ] = useState("");
  const [i, setI] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const dq = useDebounced(q, 120);
  const { data: hints } = useGet<Suggestion[]>(["suggest", dq], palette && dq.trim() ? `/search/suggest?q=${encodeURIComponent(dq)}` : null, { keep: true });
  useEffect(() => { if (palette) { setQ(""); setI(0); } }, [palette]);
  const { data: recent } = useGet<FileCard[]>(["recent", "opened", 6], palette ? "/files/recent?limit=6&by=opened" : null);
  const { data: cols } = useGet<{ id: number; name: string; files: number }[]>(["collections"], palette ? "/collections" : null);
  const { data: nodes } = useGet<GNode[]>(["graph-search", dq], palette && dq.trim().length > 1 ? `/graph/search?q=${encodeURIComponent(dq.trim())}` : null, { keep: true });
  const act = async (a: string, msg: string) => { try { await api.post(`/index/${a}`); toast(msg); } catch (e) { problem(e); } };
  const cmds: Cmd[] = [
    ...[...PLACES.flatMap((g) => g.items), SETTINGS].map((p) => ({ id: p.to, group: "Go to", label: p.label, icon: p.icon, run: () => go(p.to), words: WORDS[p.to] ?? "", keys: p.key && `G ${p.key}` })),
    { id: "g3", group: "Graph", label: "Knowledge graph in 3D", icon: Box, run: () => go("/graph?mode=3d"), words: "three dimensions relationships" }, { id: "g2", group: "Graph", label: "Knowledge graph in 2D", icon: Square, run: () => go("/graph?mode=2d"), words: "flat relationships" }, { id: "gt", group: "Graph", label: "Explore topics in the graph", icon: Hash, run: () => go("/graph?view=topic") }, { id: "gp", group: "Graph", label: "Explore projects in the graph", icon: Shapes, run: () => go("/graph?view=project") },
    { id: "pages", group: "Web", label: "Saved web pages", icon: Bookmark, run: () => go("/collections?view=pages"), words: "internet links bookmarks" }, { id: "topics", group: "Web", label: "Watched topics", icon: Bell, run: () => go("/collections?view=topics"), words: "alerts monitor internet" }, { id: "askweb", group: "Web", label: "Ask the web a question", icon: MessageCircleQuestion, run: () => go("/ask?on=web"), words: "internet research" },
    { id: "check", group: "Library", label: "Check the health of the index", icon: HeartPulse, run: () => go("/indexing"), words: "integrity repair" }, { id: "backup", group: "Library", label: "Back up collections and history", icon: DatabaseBackup, run: () => go("/settings/storage"), words: "copy restore database" },
    { id: "dups", group: "Library", label: "Find duplicate files", icon: Layers, run: () => go("/collections?view=tidy") }, { id: "scan", group: "Library", label: "Check folders for changes", icon: RefreshCw, run: () => act("scan", "Checking your folders"), words: "index scan" },
    index?.state === "paused" ? { id: "resume", group: "Library", label: "Resume indexing", icon: Play, run: () => act("resume", "Indexing resumed") } : { id: "pause", group: "Library", label: "Pause indexing", icon: Pause, run: () => act("pause", "Indexing paused") }, { id: "retry", group: "Library", label: "Try failed files again", icon: RotateCcw, run: () => act("retry", "Trying again") },
    ...(focus ? [{ id: "unfocus", group: "Library", label: `Leave focus on ${focus.name}`, icon: Scan, run: () => setFocus(null) }] : []),
    { id: "dark", group: "Settings", label: "Use the dark theme", icon: Moon, run: () => set({ theme: "dark" }) }, { id: "light", group: "Settings", label: "Use the light theme", icon: Sun, run: () => set({ theme: "light" }) }, { id: "sys", group: "Settings", label: "Use the system theme", icon: Monitor, run: () => set({ theme: "system" }) },
    { id: "dense", group: "Settings", label: settings?.density === "comfortable" ? "Use compact spacing" : "Use comfortable spacing", icon: Rows3, run: () => set({ density: settings?.density === "comfortable" ? "compact" : "comfortable" }) }, { id: "keys", group: "Settings", label: "Keyboard shortcuts", icon: Keyboard, run: () => setShortcuts(true) },
    ...[["appearance", "Appearance"], ["search", "Search"], ["web", "Web search"], ["models", "AI models"], ["indexing", "Indexing"], ["storage", "Storage"], ["privacy", "Privacy"], ["performance", "Performance"], ["advanced", "Advanced"]].map(([k, l]) => ({ id: `s-${k}`, group: "Settings", label: `Settings: ${l}`, icon: Settings, run: () => go(`/settings/${k}`) })),
  ];
  type Item = { key: string; group: string; icon: React.ReactNode; label: string; run: () => void; hint?: string };
  const items = useMemo<Item[]>(() => {
    const t = q.trim().toLowerCase(), words = t.split(/\s+/);
    const cs = cmds.filter((x) => !t || words.every((w) => `${x.label} ${x.words ?? ""}`.toLowerCase().includes(w))).map((x) => ({ key: x.id, group: t ? "Commands" : x.group, icon: <x.icon size={15} className="text-ink-3" />, label: x.label, run: x.run, hint: x.keys }));
    const fileItem = (f: { file_id: number; name: string; category: Category }, group: string) => ({ key: `f${f.file_id}`, group, icon: <CategoryIcon category={f.category} size={15} />, label: f.name, run: () => openPreview({ fileId: f.file_id }) });
    if (!t) return [...(recent ?? []).slice(0, 4).map((f) => fileItem(f, "Looked at lately")), ...cs.filter((x) => !x.key.startsWith("s-"))];
    const s = { key: "go", group: "Search", icon: <Search size={15} className="text-cyan" />, label: `Search for “${q.trim()}”`, run: () => go(`/?q=${encodeURIComponent(q.trim())}`) };
    const w = { key: "web", group: "Search", icon: <Globe size={15} className="text-out" />, label: `Search the web for “${q.trim()}”`, run: () => go(webLink(q.trim())) }, both = { key: "both", group: "Search", icon: <Layers size={15} className="text-ink-3" />, label: `Search files and web for “${q.trim()}”`, run: () => go(webLink(q.trim(), {}, "both")) };
    const files = (hints ?? []).filter((h) => h.kind === "file").map((h) => fileItem({ file_id: h.file_id!, name: h.text, category: h.category! }, "Files"));
    const col = (cols ?? []).filter((c) => c.name.toLowerCase().includes(t)).slice(0, 4).map((c) => ({ key: `c${c.id}`, group: "Collections", icon: <Library size={15} className="text-violet" />, label: c.name, run: () => go(`/collections/${c.id}`), hint: `${c.files} files` }));
    const top = (nodes ?? []).filter((n) => n.file_id === null).slice(0, 4).map((n) => ({ key: `n${n.id}`, group: "In the graph", icon: <Dot type={n.type} />, label: n.name, run: () => go(`/graph?node=${n.id}`), hint: TYPES[n.type]?.one }));
    const strong = cs.some((x) => x.label.toLowerCase().includes(t));
    return strong ? [...cs.slice(0, 6), s, w, ...files, ...col, ...top] : [s, w, both, ...files, ...col, ...top, ...cs.slice(0, 6)];
  }, [q, hints, index?.state, recent, cols, nodes, focus, settings]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setI(0); }, [q]);
  useEffect(() => { list.current?.querySelector(`[data-i="${i}"]`)?.scrollIntoView({ block: "nearest" }); }, [i]);
  const run = (n: number) => { const it = items[n]; if (it) { setPalette(false); it.run(); } };
  return (
    <AnimatePresence>
      {palette && (
        <motion.div className="fixed inset-0 z-[75] bg-black/40 px-4 pt-[11vh]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.12 }} onPointerDown={(e) => e.target === e.currentTarget && setPalette(false)}>
          <motion.div role="dialog" aria-label="Command palette" initial={{ opacity: 0, y: -10, scale: 0.985 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.18, ease: EASE }} className="glass mx-auto max-w-[620px] overflow-hidden rounded-2xl border border-line shadow-pop"
            onKeyDown={(e) => { if (e.key === "ArrowDown") { setI((i + 1) % items.length); e.preventDefault(); } if (e.key === "ArrowUp") { setI((i - 1 + items.length) % items.length); e.preventDefault(); } if (e.key === "Enter") { run(i); e.preventDefault(); } if (e.key === "Escape") { setPalette(false); e.stopPropagation(); } }}>
            <input autoFocus role="combobox" aria-expanded aria-controls="palette-list" aria-activedescendant={`cmd-${i}`} aria-label="Search or run a command" placeholder="Search, open a file or run a command" value={q} onChange={(e) => setQ(e.target.value)} className="h-12 w-full border-b border-line bg-transparent px-4 text-[15.5px] outline-none placeholder:text-ink-3" />
            <div ref={list} id="palette-list" role="listbox" className="max-h-[56vh] overflow-y-auto p-1.5">
              {items.map((it, n) => <Fragment key={it.key}>{it.group !== items[n - 1]?.group && <div className="faint px-2.5 pt-1.5 pb-0.5 text-[11.5px] font-medium">{it.group}</div>}<div id={`cmd-${n}`} data-i={n} role="option" aria-selected={n === i} onPointerMove={() => setI(n)} onClick={() => run(n)} className={`flex h-8 cursor-pointer items-center gap-2.5 rounded-lg px-2.5 text-[13.5px] ${n === i ? "bg-blue-soft" : ""}`}>{it.icon}<span className="flex-1 truncate">{it.label}</span>{it.hint && <span className="faint text-xs">{it.hint}</span>}{n === i && <CornerDownLeft size={13} className="text-ink-3" />}</div></Fragment>)}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

const KEYS: [string, [string, string][]][] = [
  ["Everywhere", [[`${MOD} K`, "Search, files and commands"], ["/", "Go to the search field"], ["Space", "Quick look at a file"], ["G, then a letter", "Go to a page"], [`${MOD} ,`, "Settings"], ["?", "This list"]]],
  ["Results and previews", [["↑ ↓", "Move through results"], ["Enter", "Open the selected result"], [`${MOD} F`, "Find inside the preview"], ["Esc", "Close the preview"]]],
  ["3D graph", [["Arrows", "Turn"], ["Shift + arrows", "Move"], ["+ −", "Zoom"], ["N, P", "Next, previous item"], ["Enter", "Focus and expand"], ["C", "Focus on the selected item"], ["X", "Pin or unpin it"], ["Esc", "Stop focusing, then deselect"], ["0", "Reset the view"]]],
];
export function Shortcuts() {
  const { shortcuts, setShortcuts } = useUI();
  return (
    <Dialog open={shortcuts} onClose={() => setShortcuts(false)} title="Keyboard shortcuts" width={640}>
      <div className="grid gap-x-8 gap-y-4 sm:grid-cols-2">{[...KEYS, ["Pages", Object.entries(JUMPS).map(([k, [, l]]) => [`G ${k.toUpperCase()}`, l])] as [string, [string, string][]]].map(([t, l]) => <section key={t}><h3 className="h2 mb-1">{t}</h3><dl>{l.map(([k, v]) => <div key={k} className="flex items-center justify-between gap-4 border-b border-line/70 py-1 last:border-0"><dt className="muted">{v}</dt><dd><kbd className="rounded-md border border-line bg-sunken px-1.5 py-0.5 font-sans text-xs whitespace-nowrap">{k}</kbd></dd></div>)}</dl></section>)}</div>
      <p className="faint mt-3 flex items-center gap-1.5 text-xs"><FileSearch size={13} />In a list of results, arrow keys work without clicking first.</p>
    </Dialog>
  );
}
