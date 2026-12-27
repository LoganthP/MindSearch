import { Copy, Download, ExternalLink, EyeOff, FolderOpen, FolderPlus, Images, ListTree, MessageCircleQuestion, MoreHorizontal, Star, Waypoints } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { ago, bytes, count, parent, where } from "@/lib/format";
import { useUI } from "@/lib/store";
import { dragFiles } from "@/lib/drag";
import type { Passage, Result } from "@/lib/types";
import { useFileActions } from "./actions";
import { EvidenceTags } from "./Evidence";
import { CategoryIcon, FileThumb, IconButton, Marked, Menu, MenuItem, MenuLine } from "./ui";

export function Snippet({ p, lines = 2 }: { p: Passage; lines?: number }) {
  const code = p.kind === "code" || p.kind === "table";
  return (
    <span className={`block text-ink-2 ${code ? "font-mono text-[12px] leading-[1.55] whitespace-pre-wrap" : "text-[13.5px]"}`} style={{ display: "-webkit-box", WebkitLineClamp: code ? lines + 1 : lines, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
      {p.before && "… "}<Marked text={p.text} spans={p.highlights} />{p.after && " …"}
    </span>
  );
}

export function FileMenu({ r }: { r: Pick<Result, "file_id" | "name" | "path" | "category" | "favourite"> & { passages?: Passage[] } }) {
  const a = useFileActions();
  const go = useNavigate();
  const open = useUI((s) => s.openPreview);
  return (
    <Menu align="right" width={230} label={`Actions for ${r.name}`} trigger={({ props }) => <IconButton label="More actions" {...props} onClick={(e) => { e.stopPropagation(); props.onClick(); }}><MoreHorizontal size={16} /></IconButton>}>
      <MenuItem icon={a.native ? ExternalLink : Download} onSelect={() => a.open(r.file_id)}>{a.openLabel}</MenuItem>
      {a.native && <MenuItem icon={FolderOpen} onSelect={() => a.reveal(r.file_id)}>Show in folder</MenuItem>}
      <MenuItem icon={Copy} onSelect={() => a.copyPath(r.path)}>Copy path</MenuItem>
      {!!r.passages?.length && <MenuItem icon={Copy} onSelect={() => a.copyText(r.passages![0].text)}>Copy matching text</MenuItem>}
      <MenuLine />
      <MenuItem icon={Star} onSelect={() => a.favourite(r.file_id, !r.favourite)}>{r.favourite ? "Remove from favourites" : "Add to favourites"}</MenuItem>
      <MenuItem icon={FolderPlus} onSelect={() => a.collect([r.file_id])}>Add to collection</MenuItem>
      <MenuLine />
      <MenuItem icon={ListTree} onSelect={() => open({ fileId: r.file_id, tab: "details" })}>File details</MenuItem>
      <MenuItem icon={Waypoints} onSelect={() => go(`/graph?file=${r.file_id}`)}>Show relationships</MenuItem>
      {r.category === "image" ? <MenuItem icon={Images} onSelect={() => go(`/visual?like=${r.file_id}`)}>Find similar images</MenuItem> : <MenuItem icon={MessageCircleQuestion} onSelect={() => go(`/ask?files=${r.file_id}`)}>Ask about this file</MenuItem>}
      <MenuLine />
      <MenuItem icon={EyeOff} onSelect={() => a.hide(r.file_id, r.name)}>Hide from results</MenuItem>
    </Menu>
  );
}

export function ResultRow({ r, active, picked, onOpen, onPick }: { r: Result; active: boolean; picked: boolean; onOpen: (p?: Passage) => void; onPick: () => void }) {
  const a = useFileActions();
  const [first, ...more] = r.passages;
  return (
    <div role="option" aria-selected={active} id={`result-${r.file_id}`} onClick={() => onOpen(first)}
      draggable onDragStart={(e) => dragFiles(e, r.file_id)} className={`group relative flex cursor-pointer gap-3 rounded-xl border py-2 pr-2 pl-3 transition-colors duration-150 ${active ? "border-line bg-surface shadow-lift" : "border-transparent row-hover"}`}>
      <span className={`absolute top-2.5 bottom-2.5 left-0 w-[3px] rounded-full bg-cyan transition-opacity ${active ? "opacity-100" : "opacity-0"}`} />
      <FileThumb rich file={r} className="h-[78px] w-[92px] shrink-0 rounded-lg ring-1 ring-line max-sm:h-14 max-sm:w-14" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <CategoryIcon category={r.category} size={15} />
          <span className="truncate text-[14.5px] font-semibold">{r.name}</span>{r.offline && <span className="chip text-warn">Offline</span>}
          {r.favourite && <Star size={13} className="shrink-0 fill-warn text-warn" aria-label="Favourite" />}
          <span className="ml-auto flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 max-sm:opacity-100" onClick={(e) => e.stopPropagation()}>
            <label className="grid h-8 w-8 cursor-pointer place-items-center"><input type="checkbox" className="accent-(--cyan)" checked={picked} onChange={onPick} aria-label={`Select ${r.name}`} /></label>
            <span className="max-sm:hidden"><IconButton label={a.openLabel} onClick={() => a.open(r.file_id)}>{a.native ? <ExternalLink size={15} /> : <Download size={15} />}</IconButton></span>
            <FileMenu r={r} />
          </span>
        </div>
        <div className="faint mb-0.5 truncate text-xs">{[r.origin, parent(r.rel_path), ago(r.modified), bytes(r.size), r.pages ? count(r.pages, r.category === "presentation" ? "slide" : r.category === "spreadsheet" ? "sheet" : "page") : null, r.copies.length ? count(r.copies.length, "identical copy", "identical copies") : null].filter(Boolean).join(",  ")}</div>
        {first ? <Snippet p={first} /> : r.image && !r.image.embedded && <span className="block text-[13.5px] text-ink-2">{[`${r.image.width} × ${r.image.height}`, r.image.visual_type, r.image.background && `${r.image.background} background`].filter(Boolean).join(", ")}</span>}
        <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1">
          <EvidenceTags why={r.why} />
          {first && where(first, r) && <span className="faint truncate text-xs">{where(first, r)}</span>}
          {more.slice(0, 2).map((p) => <button key={p.chunk_id} className="link text-xs" onClick={(e) => { e.stopPropagation(); onOpen(p); }}>Also {where(p, r) || "another passage"}</button>)}
        </div>
      </div>
    </div>
  );
}

export function ResultCard({ r, active, picked, onOpen, onPick }: { r: Result; active: boolean; picked: boolean; onOpen: () => void; onPick: () => void }) {
  return (
    <div role="option" aria-selected={active} id={`result-${r.file_id}`} draggable onDragStart={(e) => dragFiles(e, r.file_id)} onClick={onOpen} className={`group panel panel-hover cursor-pointer overflow-hidden ${active ? "border-cyan ring-1 ring-cyan" : ""}`}>
      <div className="relative">
        <FileThumb rich file={r} className="h-[132px] w-full" />
        <label className={`absolute top-2 left-2 grid h-7 w-7 cursor-pointer place-items-center rounded-lg bg-surface/90 transition-opacity ${picked ? "" : "opacity-0 group-hover:opacity-100 focus-within:opacity-100"}`} onClick={(e) => e.stopPropagation()}><input type="checkbox" className="accent-(--cyan)" checked={picked} onChange={onPick} aria-label={`Select ${r.name}`} /></label>
      </div>
      <div className="p-2.5">
        <div className="flex items-center gap-1.5"><CategoryIcon category={r.category} size={14} /><span className="truncate text-[13.5px] font-semibold">{r.name}</span>{r.offline && <span className="chip text-warn">Offline</span>}<span className="-my-1 -mr-1.5 ml-auto" onClick={(e) => e.stopPropagation()}><FileMenu r={r} /></span></div>
        <div className="mt-1 min-h-[40px]">{r.passages[0] ? <Snippet p={r.passages[0]} /> : <span className="muted text-[13px]">{r.image ? `${r.image.width} × ${r.image.height}` : ""}</span>}</div>
        <div className="mt-2"><EvidenceTags why={r.why.slice(0, 3)} /></div>
      </div>
    </div>
  );
}
