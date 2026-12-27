import { useQuery } from "@tanstack/react-query";
import { Download, FileImage, FileText, FolderPlus, Images, ImageUp, SplitSquareHorizontal, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ExportDialog, type ExportRequest } from "@/components/ExportDialog";
import { PageActions } from "@/components/Shell";
import { EvidenceTags } from "@/components/Evidence";
import { cleanFilters } from "@/pages/SearchPage";
import { FilterBar } from "@/components/FilterBar";
import { ResultRow } from "@/components/ResultItem";
import { ModelConsent } from "@/components/Setup";
import { webLink } from "@/lib/web";
import { EASE, Empty, Failed, IconButton, Rows, Segmented, Spinner } from "@/components/ui";
import { api, fullImage, thumb } from "@/lib/api";
import { count } from "@/lib/format";
import { useDebounced, useGet, useSettings, useStats } from "@/lib/hooks";
import { problem, useUI, withinOf } from "@/lib/store";
import type { FileInfo, Filters, Result, SearchResponse } from "@/lib/types";
import { ImageView } from "@/viewers";
import { Gallery } from "./SearchPage";

interface Ref { id: string; width: number; height: number; visual_type: string; background: string | null; text: string; expires_minutes: number }
type Find = "images" | "documents";
const IDEAS = ["a sunset over a mountain", "a person working on a laptop", "a screenshot of a blue dashboard", "a flowchart showing a database", "a car parked outdoors"];

export default function VisualPage() {
  const [sp, setSp] = useSearchParams();
  const like = sp.get("like") ? Number(sp.get("like")) : null;
  const [q, setQ] = useState(sp.get("q") ?? "");
  const [ref, setRef] = useState<Ref | null>(null);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [find, setFind] = useState<Find>("images");
  const [cut, setCut] = useState(0.65);
  const [filters, setFilters] = useState<Filters>({});
  const [compare, setCompare] = useState<Result | null>(null);
  const [i, setI] = useState(-1);
  const [exportReq, setExportReq] = useState<ExportRequest | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const stats = useStats();
  const { openPreview, collect } = useUI();
  const { data: liked } = useGet<FileInfo>(["file", like], like ? `/files/${like}` : null);
  const focus = useUI((s) => s.focus);
  const settings = useSettings();
  const keep = settings?.upload_retention_minutes ?? 60;
  const text = useDebounced(q.trim(), 280);
  const example = !!(ref || like);
  const dcut = useDebounced(cut, 200);
  const body = { query: text, mode: "images", filters: { ...cleanFilters(filters), ...withinOf(focus) }, limit: 200, record: !!text && !example, ...(ref ? { reference_id: ref.id } : like ? { like_file_id: like } : {}), ...(example ? { similarity: dcut } : {}) };
  const docs = find === "documents" && example;
  const res = useQuery({
    queryKey: ["search", "visual", docs, body], placeholderData: (p: SearchResponse | undefined) => p, enabled: !!stats?.abilities.pictures,
    queryFn: ({ signal }) => docs ? api.post<SearchResponse>("/search/image-to-documents", { reference_id: ref?.id, like_file_id: ref ? undefined : like, filters: withinOf(focus) }, signal) : api.post<SearchResponse>("/search", !text && !example && !Object.keys(cleanFilters(filters)).length ? { ...body, sort: "modified", filters: { categories: ["image"], ...withinOf(focus) } } : body, signal),
  });
  useEffect(() => { setI(-1); }, [text, ref, like, find]);

  const add = async (f: File | undefined | null) => {
    if (!f) return;
    if (!f.type.startsWith("image/")) return problem("Choose a PNG, JPEG, WebP, BMP or TIFF image");
    setBusy(true);
    try { const d = new FormData(); d.append("file", f); const r = await api.post<Ref>("/images/reference", d); setSp({}); setRef(r); } catch (e) { problem(e); } finally { setBusy(false); }
  };
  const drop = () => { if (ref) api.del(`/images/reference/${ref.id}`).catch(() => {}); setRef(null); setSp({}); setFind("images"); setCompare(null); };
  useEffect(() => {
    const paste = (e: ClipboardEvent) => { const f = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith("image/")); if (f) { e.preventDefault(); add(f); } };
    window.addEventListener("paste", paste);
    return () => window.removeEventListener("paste", paste);
  }); // reads the latest state
  const refSrc = ref ? `/api/images/reference/${ref.id}` : like ? fullImage(like, 1200) : "";
  const refText = ref?.text ?? liked?.ocr.map((o) => o.text).join(" ") ?? "";
  const results = res.data?.results ?? [];
  const ids = useMemo(() => results.map((r) => r.file_id), [results]);
  if (stats && !stats.abilities.pictures) return <div className="page max-w-[720px]"><ModelConsent /></div>;
  return (
    <div className="page min-h-full" onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setOver(true); } }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }} onDrop={(e) => { e.preventDefault(); setOver(false); add(e.dataTransfer.files[0]); }}>
      <PageActions>
        {results.length > 0 && <button className="btn max-sm:hidden" onClick={() => setExportReq({
          title: "Export visual search results",
          defaultName: q.trim() ? `visual-${q.trim().slice(0, 36)}` : "mindsearch-visual-results",
          kind: "rows",
          formats: ["csv", "json", "md", "pdf"],
          params: {
            title: q.trim() ? `Visual Search: ${q.trim()}` : "Visual Search Results",
            columns: ["file_id", "name", "category", "ext", "size", "path", "dimensions", "visual_type"],
            rows: results.map((r) => ({
              file_id: r.file_id, name: r.name, category: r.category, ext: r.ext, size: r.size, path: r.path,
              dimensions: r.image ? `${r.image.width}x${r.image.height}` : "",
              visual_type: r.image?.visual_type ?? "",
            })),
          },
        })}><Download size={14} />Export…</button>}
      </PageActions>
      <div>
        <div className="flex gap-3 max-md:flex-col">
          <motion.div layout transition={{ duration: 0.24, ease: EASE }} className={`relative shrink-0 overflow-hidden rounded-xl border bg-surface ${over ? "border-cyan ring-4 ring-cyan/20" : "border-line"} ${example ? "w-[220px] max-md:w-full" : "w-[300px] max-md:w-full"}`} style={{ height: 128 }}>
            {example ? (
              <><img src={refSrc} alt="Your example" className="h-full w-full bg-sunken object-contain" /><span className="absolute top-2 left-2 rounded-md bg-black/65 px-2 py-0.5 text-xs text-white">Example{ref ? "" : `: ${liked?.name ?? ""}`}</span><button className="absolute top-1.5 right-1.5 grid h-7 w-7 place-items-center rounded-lg bg-black/65 text-white" aria-label="Remove example" onClick={drop}><X size={14} /></button></>
            ) : (
              <button className="flex h-full w-full flex-col items-center justify-center gap-1.5 px-4 text-center" onClick={() => input.current?.click()} disabled={busy}>{busy ? <Spinner size={22} /> : <ImageUp size={22} strokeWidth={1.6} className="text-ink-3" />}<span className="font-medium">{busy ? "Looking at your image" : "Drop, paste or choose an example"}</span><span className="faint text-xs">It is processed here and deleted after {keep >= 120 ? `${Math.round(keep / 60)} hours` : keep === 60 ? "an hour" : `${keep} minutes`}</span></button>
            )}
            <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/bmp,image/tiff" className="hidden" aria-label="Example image" onChange={(e) => { add(e.target.files?.[0]); e.target.value = ""; }} />
          </motion.div>
          <div className="flex min-w-0 flex-1 flex-col justify-between gap-2">
            <div className="flex items-center gap-3 rounded-xl border border-line-strong bg-surface pr-3 pl-3.5 focus-within:border-cyan focus-within:shadow-[0_0_0_4px_color-mix(in_oklab,var(--cyan),transparent_84%)]">
              <Images size={18} className="text-ink-3" /><input data-search aria-label="Describe a picture" className="h-[44px] min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-ink-3" placeholder={example ? "Add words to narrow it down, such as “at night”" : "Describe the picture you remember"} value={q} onChange={(e) => setQ(e.target.value)} />{res.isFetching && <Spinner />}{q && <IconButton label="Clear" onClick={() => setQ("")}><X size={15} /></IconButton>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {example && <Segmented<Find> label="Find" value={find} onChange={setFind} options={[{ value: "images", label: "Similar pictures", icon: FileImage }, { value: "documents", label: "Related documents", icon: FileText }]} />}
              {example && !docs && <label className="muted flex items-center gap-2 text-[12.5px]">Similarity at least <span className="tnum w-8 text-ink">{cut.toFixed(2)}</span><input type="range" aria-label="Minimum similarity" min={0.5} max={0.98} step={0.01} value={cut} onChange={(e) => setCut(Number(e.target.value))} className="w-36 accent-(--cyan)" /></label>}
              {!docs && <FilterBar images filters={filters} onChange={setFilters} />}
            </div>
            {!example && !q ? <div className="flex flex-wrap gap-1.5">{IDEAS.map((t) => <button key={t} className="chip" onClick={() => setQ(t)}>{t}</button>)}</div>
              : <p className="muted min-h-5 text-[13px]" aria-live="polite">{res.data && !res.isPlaceholderData ? `${count(res.data.total, docs ? "document" : "picture")} found.` : ""} {example && (ref?.visual_type ?? liked?.image?.visual_type) ? `Your example looks like a ${ref?.visual_type ?? liked?.image?.visual_type}${refText ? ` and contains the text “${refText.replace(/\s+/g, " ").slice(0, 90)}${refText.length > 90 ? "…" : ""}”` : ""}.` : ""}{!!q.trim() && !example && <> <Link className="link" to={webLink(q.trim(), { category: "images" })}>Look for “{q.trim()}” on the web</Link></>}</p>}
          </div>
        </div>
        <div className={`mt-4 transition-opacity duration-150 ${res.isPlaceholderData ? "opacity-55" : ""}`}>
          {res.error ? <Failed error={res.error} retry={res.refetch} /> : !res.data ? <Rows n={3} h={180} /> : (
            <>{res.data.notes.map((n) => <p key={n} className="mb-3 rounded-lg bg-violet-soft px-3 py-2 text-[13px]">{n}</p>)}
              {!results.length ? <Empty title={docs ? "No related document found" : "No picture matches"}>{docs ? "The text in this picture does not appear in your documents, and none of their figures look like it." : example ? "Lower the similarity to see pictures that are less alike." : "Try other words, or describe what is in the picture rather than what it is called."}</Empty>
                : docs ? <div role="listbox" aria-label="Documents" className="max-w-[1000px]">{results.map((r, n) => <ResultRow key={r.file_id} r={r} active={n === i} picked={false} onPick={() => collect([r.file_id])} onOpen={(p) => { setI(n); openPreview({ fileId: r.file_id, query: res.data.image_text?.slice(0, 200), siblings: ids, passage: p ? { chunk_id: p.chunk_id, page: p.page, line: p.line } : r.image?.embedded_page ? { chunk_id: 0, page: r.image.embedded_page, line: null } : undefined }); }} />)}</div>
                  : <Gallery results={results} i={i} onOpen={(n) => { setI(n); openPreview({ fileId: results[n].file_id, query: text, siblings: ids }); }} badge={(r) => { const w = r.why.find((x) => x.kind === "example" || x.kind === "picture"); return <span className="absolute top-2 left-2 flex gap-1 opacity-0 transition-opacity group-hover:opacity-100">{w?.value !== undefined && <span className="tnum rounded-md bg-black/65 px-1.5 py-0.5 text-[11px] text-white" title="Cosine similarity">{w.value.toFixed(2)}</span>}<span role="button" tabIndex={-1} aria-label="Add to collection" title="Add to collection" className="grid h-6 w-6 place-items-center rounded-md bg-black/65 text-white" onClick={(e) => { e.stopPropagation(); collect([r.file_id]); }}><FolderPlus size={12} /></span>{example && <span role="button" tabIndex={-1} aria-label="Compare with example" title="Compare with example" className="grid h-6 w-6 place-items-center rounded-md bg-black/65 text-white" onClick={(e) => { e.stopPropagation(); setCompare(r); }}><SplitSquareHorizontal size={12} /></span>}</span>; }} />}
            </>
          )}
        </div>
      </div>
      <AnimatePresence>
        {compare && (
          <motion.div role="dialog" aria-modal aria-label="Compare pictures" className="fixed inset-0 z-50 flex flex-col bg-bg" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }} onKeyDown={(e) => { if (e.key === "Escape") { setCompare(null); e.stopPropagation(); } }}>
            <header className="flex items-center gap-4 border-b border-line px-5 py-2.5"><h2 className="font-semibold">Your example and {compare.name}</h2><EvidenceTags why={compare.why} /><span className="faint tnum text-xs">cosine similarity {compare.why.find((w) => w.kind === "example")?.value}</span><span className="ml-auto flex gap-1">{results.length > 1 && <button className="btn" onClick={() => setCompare(results[(results.indexOf(compare) + 1) % results.length])}>Next picture</button>}<button autoFocus className="btn btn-quiet btn-icon" aria-label="Close comparison" onClick={() => setCompare(null)}><X size={16} /></button></span></header>
            <div className="grid min-h-0 flex-1 grid-cols-2 divide-x divide-line"><ImageView src={refSrc} alt="Your example" /><ImageView src={fullImage(compare.file_id)} alt={compare.name} /></div>
          </motion.div>
        )}
      </AnimatePresence>
      {like && <link rel="prefetch" href={thumb(like)} />}
      <ExportDialog request={exportReq} onClose={() => setExportReq(null)} />
    </div>
  );
}
