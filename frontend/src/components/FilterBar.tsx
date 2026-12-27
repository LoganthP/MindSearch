import { CalendarDays, ChevronDown, Folder as FolderIcon, Image as ImageIcon, Ruler, Shapes, Star, Tag, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { CATEGORIES, CATEGORY, date } from "@/lib/format";
import { useGet, useStats } from "@/lib/hooks";
import type { Filters, Folder } from "@/lib/types";
import { CategoryIcon, Menu, MenuItem, MenuLabel, MenuLine } from "./ui";

const day = (offset: number) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + offset); return d.getTime() / 1000; };
const SIZES: [string, number | null, number | null][] = [["Under 100 kB", null, 1e5], ["100 kB to 1 MB", 1e5, 1e6], ["1 to 10 MB", 1e6, 1e7], ["Over 10 MB", 1e7, null]];
const DIMS: [string, number, number][] = [["At least 1280 × 720", 1280, 720], ["At least 1920 × 1080", 1920, 1080], ["At least 3840 × 2160", 3840, 2160]];
const COLOURS = ["black", "white", "grey", "red", "orange", "yellow", "green", "teal", "blue", "purple", "pink", "brown", "beige"];
const KINDS = ["photo", "code editor", "terminal", "error message", "browser", "app interface", "diagram", "chart", "table", "scanned document"];

function Chip({ icon: I, label, on, children, onClear, width }: { icon: typeof Star; label: string; on: boolean; children: ReactNode; onClear?: () => void; width?: number }) {
  return (
    <span className={`inline-flex items-center rounded-full border transition-colors ${on ? "border-transparent bg-cyan-soft" : "border-line hover:border-line-strong"}`}>
      <Menu label={label} width={width} trigger={({ props }) => <button className="flex h-7 items-center gap-1.5 rounded-full pr-2 pl-2.5 text-[12.5px] text-ink-2 hover:text-ink" {...props}><I size={13} /><span className={on ? "text-ink" : ""}>{label}</span>{!on && <ChevronDown size={12} />}</button>}>{children}</Menu>
      {on && onClear && <button className="mr-1 grid h-5 w-5 place-items-center rounded-full hover:bg-ink/10" aria-label={`Clear ${label}`} onClick={onClear}><X size={11} /></button>}
    </span>
  );
}

export function FilterBar({ filters: f, onChange, images }: { filters: Filters; onChange: (f: Filters) => void; images?: boolean }) {
  const stats = useStats();
  const { data: folders } = useGet<Folder[]>(["folders"], "/folders");
  const { data: tags } = useGet<{ tag: string; files: number }[]>(["tags"], "/tags");
  const { data: collections } = useGet<{ id: number; name: string }[]>(["collections"], "/collections");
  const [field, setField] = useState<"modified" | "created">(f.created_from || f.created_to ? "created" : "modified");
  const set = (p: Partial<Filters>) => onChange({ ...f, ...p });
  const flip = (list: string[] | undefined, v: string) => (list?.includes(v) ? list.filter((x) => x !== v) : [...(list ?? []), v]);
  const cats = f.categories ?? [];
  const from = f[`${field}_from`], to = f[`${field}_to`];
  const range = (a: number | null, b: number | null) => set({ modified_from: null, modified_to: null, created_from: null, created_to: null, [`${field}_from`]: a, [`${field}_to`]: b });
  const dated = [f.modified_from, f.modified_to, f.created_from, f.created_to].some((x) => x != null);
  const iso = (t?: number | null) => (t ? new Date(t * 1000 - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10) : "");
  const local = (s: string, plus = 0) => (s ? new Date(`${s}T00:00:00`).getTime() / 1000 + plus : null);
  const size = SIZES.find((s) => s[1] === (f.size_min ?? null) && s[2] === (f.size_max ?? null));
  const folderNames = (f.folder_ids ?? []).map((id) => folders?.find((x) => x.id === id)?.label).filter(Boolean).join(", ");
  const pic = f.width_min || f.orientation || f.background || f.visual_types?.length;
  const showPic = images || !!stats?.categories.image;
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filters">
      {!images && <Chip icon={Shapes} label={cats.length === 1 ? CATEGORY[cats[0] as "code"].many : cats.length ? `${cats.length} types` : "Type"} on={cats.length > 0} onClear={() => set({ categories: [] })}>
        {CATEGORIES.map((c) => <MenuItem key={c} keep checked={cats.includes(c)} hint={String(stats?.categories[c] ?? 0)} onSelect={() => set({ categories: flip(cats, c) })}><span className="flex items-center gap-2"><CategoryIcon category={c} size={14} />{CATEGORY[c].many}</span></MenuItem>)}
      </Chip>}
      <Chip icon={CalendarDays} width={280} label={dated ? [from ? `from ${date(from)}` : "", to ? `until ${date(to - 1)}` : ""].filter(Boolean).join(" ") || "Date" : "Date"} on={dated} onClear={() => range(null, null)}>
        <div className="flex gap-1 p-1.5">{(["modified", "created"] as const).map((k) => <button key={k} className="chip flex-1 justify-center" aria-pressed={field === k} onClick={() => setField(k)}>{k === "modified" ? "Modified" : "Created"}</button>)}</div>
        {([["Today", 0], ["Past 7 days", -6], ["Past 30 days", -29], ["Past year", -364]] as const).map(([l, d]) => <MenuItem key={l} onSelect={() => range(day(d), null)}>{l}</MenuItem>)}
        <MenuLine />
        <div className="grid grid-cols-2 gap-2 p-2 text-xs"><label className="faint">From<input type="date" className="field mt-1 w-full" value={iso(from)} onChange={(e) => range(local(e.target.value), to ?? null)} /></label><label className="faint">Until<input type="date" className="field mt-1 w-full" value={iso(to ? to - 1 : null)} onChange={(e) => range(from ?? null, local(e.target.value, 86400))} /></label></div>
      </Chip>
      {(folders?.length ?? 0) > 1 && <Chip icon={FolderIcon} label={folderNames || "Folder"} on={!!f.folder_ids?.length} onClear={() => set({ folder_ids: [] })}>{folders!.map((x) => <MenuItem key={x.id} keep checked={f.folder_ids?.includes(x.id) ?? false} onSelect={() => set({ folder_ids: f.folder_ids?.includes(x.id) ? f.folder_ids.filter((y) => y !== x.id) : [...(f.folder_ids ?? []), x.id] })}>{x.label}</MenuItem>)}</Chip>}
      <Chip icon={Ruler} label={size?.[0] ?? "Size"} on={!!size && (size[1] !== null || size[2] !== null)} onClear={() => set({ size_min: null, size_max: null })}>{SIZES.map(([l, a, b]) => <MenuItem key={l} onSelect={() => set({ size_min: a, size_max: b })}>{l}</MenuItem>)}</Chip>
      {showPic && <Chip icon={ImageIcon} width={240} label={pic ? [f.visual_types?.join(", "), f.background && `${f.background} background`, f.orientation, f.width_min && `${f.width_min} px or wider`].filter(Boolean).join(", ") : "Picture"} on={!!pic} onClear={() => set({ width_min: null, height_min: null, orientation: null, background: null, visual_types: [] })}>
        <MenuLabel>Shows</MenuLabel>{KINDS.map((k) => <MenuItem key={k} keep checked={f.visual_types?.includes(k) ?? false} onSelect={() => set({ visual_types: flip(f.visual_types, k) })}>{k[0].toUpperCase() + k.slice(1)}</MenuItem>)}
        <MenuLabel>Background</MenuLabel><div className="flex flex-wrap gap-1.5 px-2.5 pb-2">{COLOURS.map((c) => <button key={c} aria-label={`${c} background`} aria-pressed={f.background === c} title={c} onClick={() => set({ background: f.background === c ? null : c })} className={`h-6 w-6 rounded-full border border-line-strong ${f.background === c ? "ring-2 ring-cyan ring-offset-2 ring-offset-surface" : ""}`} style={{ background: { grey: "#808488", teal: "#1e8c8c", beige: "#decdaf", brown: "#784e30" }[c] ?? c }} />)}</div>
        <MenuLabel>Shape and size</MenuLabel>{["landscape", "portrait", "square"].map((o) => <MenuItem key={o} checked={f.orientation === o} onSelect={() => set({ orientation: f.orientation === o ? null : o })}>{o[0].toUpperCase() + o.slice(1)}</MenuItem>)}{DIMS.map(([l, w, h]) => <MenuItem key={l} checked={f.width_min === w} onSelect={() => set(f.width_min === w ? { width_min: null, height_min: null } : { width_min: w, height_min: h })}>{l}</MenuItem>)}
      </Chip>}
      {(!!tags?.length || !!collections?.length || f.tag || f.collection_id) && <Chip icon={Tag} label={f.tag ? `Tag: ${f.tag}` : f.collection_id ? collections?.find((c) => c.id === f.collection_id)?.name ?? "Collection" : "Tag or collection"} on={!!(f.tag || f.collection_id)} onClear={() => set({ tag: null, collection_id: null })}>
        {!!tags?.length && <MenuLabel>Tags</MenuLabel>}{tags?.map((t) => <MenuItem key={t.tag} hint={String(t.files)} onSelect={() => set({ tag: t.tag })}>{t.tag}</MenuItem>)}{!!collections?.length && <MenuLabel>Collections</MenuLabel>}{collections?.map((c) => <MenuItem key={c.id} onSelect={() => set({ collection_id: c.id })}>{c.name}</MenuItem>)}
      </Chip>}
      <button className="chip" aria-pressed={!!f.favourites} onClick={() => set({ favourites: !f.favourites })}><Star size={13} />Favourites</button>
      {f.file_ids && <span className="chip chip-on">{f.file_ids.length} chosen files<button aria-label="Clear chosen files" onClick={() => set({ file_ids: null })}><X size={12} /></button></span>}
    </div>
  );
}
