import { Search } from "lucide-react";
import { useState } from "react";
import { useDebounced, useGet } from "@/lib/hooks";
import type { GNode } from "@/lib/types";
import { TYPES } from "./meta";

export const Dot = ({ type, size = 10 }: { type: string; size?: number }) => <i className="inline-block shrink-0 rounded-full" style={{ width: size, height: size, background: `var(${TYPES[type]?.color ?? "--ink-3"})` }} />;

/** Finds an item of the knowledge graph by name. */
export function Finder({ onPick, label, placeholder, value, className = "w-48", glass }: { onPick: (n: { id: number; name: string; type: string }) => void; label: string; placeholder: string; value?: string; className?: string; glass?: boolean }) {
  const [q, setQ] = useState("");
  const [i, setI] = useState(0);
  const [open, setOpen] = useState(false);
  const d = useDebounced(q.trim(), 130);
  const { data } = useGet<GNode[]>(["graph-search", d], d ? `/graph/search?q=${encodeURIComponent(d)}` : null, { keep: true });
  const list = open && d ? data ?? [] : [];
  const go = (n?: GNode) => { if (n) { onPick(n); setQ(""); setOpen(false); } };
  return (
    <div className={`relative ${className}`}>
      <Search size={14} className="pointer-events-none absolute top-1/2 left-2.5 z-[1] -translate-y-1/2 text-ink-3" />
      <input className={`field w-full !pl-8 ${glass ? "glass" : ""}`} role="combobox" aria-expanded={list.length > 0} aria-controls={`hits-${label}`} aria-label={label} placeholder={value ?? placeholder} value={q} onChange={(e) => { setQ(e.target.value); setI(0); setOpen(true); }} onBlur={() => setTimeout(() => setOpen(false), 150)} onFocus={() => setOpen(true)}
        onKeyDown={(e) => { if (e.key === "ArrowDown") { setI((i + 1) % Math.max(list.length, 1)); e.preventDefault(); } if (e.key === "ArrowUp") { setI((i - 1 + list.length) % Math.max(list.length, 1)); e.preventDefault(); } if (e.key === "Enter") go(list[i]); if (e.key === "Escape") { setQ(""); e.currentTarget.blur(); } e.stopPropagation(); }} />
      {list.length > 0 && <ul id={`hits-${label}`} role="listbox" className="glass absolute top-9 z-30 max-h-72 w-full min-w-64 overflow-auto rounded-xl border border-line p-1 shadow-pop">{list.map((n, k) => <li key={n.id} role="option" aria-selected={k === i} onPointerDown={() => go(n)} onPointerMove={() => setI(k)} className={`flex h-8 cursor-pointer items-center gap-2 rounded-lg px-2.5 text-[13px] ${k === i ? "bg-ink/8" : ""}`}><Dot type={n.type} /><span className="flex-1 truncate">{n.name}</span><span className="faint text-xs">{TYPES[n.type]?.one}</span></li>)}</ul>}
      {open && d && data && !data.length && <p className="glass absolute top-9 z-30 w-full min-w-56 rounded-xl border border-line p-3 text-[13px]">Nothing in the graph has this name</p>}
    </div>
  );
}
