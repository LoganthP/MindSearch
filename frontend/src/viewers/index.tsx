import { useVirtualizer } from "@tanstack/react-virtual";
import { ChevronDown, ChevronUp, Maximize, Minus, Plus, RotateCcw, Scan } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Markdown } from "@/components/Markdown";
import { Marked, Rows, Spinner } from "@/components/ui";
import { fullImage } from "@/lib/api";
import { bytes, count } from "@/lib/format";
import { useGet, useSize } from "@/lib/hooks";
import type { PreviewTarget } from "@/lib/store";
import { literalSpans, queryWords, wordSpans } from "@/lib/text";
import type { FileInfo, Preview, SlideItem } from "@/lib/types";

export interface ViewProps { file: FileInfo; data: Preview; target: PreviewTarget; find: string; findIndex: number; onFindCount: (n: number) => void }
type Lines = Extract<Preview, { kind: "markdown" | "text" | "code" }>;
type Of<K extends Preview["kind"]> = K extends Lines["kind"] ? Lines : Extract<Preview, { kind: K }>;

/** Highlights: the user's "find" text if they are using it, else the query. */
function useSpans(target: PreviewTarget, find: string) {
  const words = useMemo(() => queryWords(target.query ?? ""), [target.query]);
  return useCallback((t: string) => (find ? literalSpans(t, find) : wordSpans(t, words)), [find, words]);
}

/** Counts and steps through highlighted matches already on the page. */
function useFindInDom(ref: React.RefObject<HTMLElement | null>, find: string, index: number, onCount: (n: number) => void, deps: unknown[] = []) {
  useEffect(() => {
    if (!find) { onCount(0); return; }
    const t = setTimeout(() => {
      const all = Array.from(ref.current?.querySelectorAll("mark") ?? []);
      onCount(all.length);
      all.forEach((m) => m.classList.remove("ring-2", "ring-cyan"));
      const m = all[((index % all.length) + all.length) % all.length];
      m?.classList.add("ring-2", "ring-cyan");
      m?.scrollIntoView({ block: "center", behavior: "smooth" });
    }, 60);
    return () => clearTimeout(t);
  }, [find, index, ...deps]); // eslint-disable-line react-hooks/exhaustive-deps
}

// -- PDF ------------------------------------------------------------------------
export function PdfView({ file, data, target, find, findIndex, onFindCount }: ViewProps & { data: Of<"pdf"> }) {
  const [outer, { width: full }] = useSize<HTMLDivElement>();
  const [box, { width }, node] = useSize<HTMLDivElement>();
  const [zoom, setZoom] = useState(1);
  const w = Math.max(200, Math.min(width - 32, 1100) * zoom); // a page wider than this is hard to read
  const v = useVirtualizer({ count: data.pages, getScrollElement: () => node.current, estimateSize: (i) => (w * data.sizes[i][1]) / data.sizes[i][0] + 16, overscan: 1 });
  useEffect(() => { v.measure(); }, [w]); // eslint-disable-line react-hooks/exhaustive-deps
  const page = target.passage?.page;
  useEffect(() => { if (width && page) v.scrollToIndex(page - 1, { align: "start" }); }, [page, width > 0, target.passage?.chunk_id]); // eslint-disable-line react-hooks/exhaustive-deps
  // Finding text in a PDF asks the server which pages contain it.
  const { data: hits } = useGet<{ page: number | null }[]>(["pdf-find", file.file_id, find], find.trim().length > 1 ? `/files/${file.file_id}/matches?q=${encodeURIComponent(find)}` : null);
  const pages = useMemo(() => [...new Set((hits ?? []).map((h) => h.page).filter(Boolean))] as number[], [hits]);
  useEffect(() => { onFindCount(find ? pages.length : 0); if (find && pages.length) v.scrollToIndex(pages[((findIndex % pages.length) + pages.length) % pages.length] - 1, { align: "start" }); }, [pages, findIndex, find]); // eslint-disable-line react-hooks/exhaustive-deps
  const current = v.getVirtualItems().find((x) => x.end > (v.scrollOffset ?? 0) + 60)?.index ?? 0;
  const goto = (n: number) => v.scrollToIndex(n, { align: "start" });
  const wide = full > 900 && data.pages > 1;
  return (
    <div ref={outer} className="relative flex h-full">
      {wide && <PageStrip file={file.file_id} sizes={data.sizes} current={current} onPick={goto} />}
      <div ref={box} className="h-full min-w-0 flex-1 overflow-auto bg-sunken">
        <div className="relative mx-auto" style={{ height: v.getTotalSize() + 16, width: w }}>
          {width > 0 && v.getVirtualItems().map((it) => (
            <div key={it.key} className="absolute left-0 w-full pt-4" style={{ transform: `translateY(${it.start}px)`, height: it.size }}>
              <PdfPage file={file.file_id} n={it.index + 1} width={w} ratio={data.sizes[it.index][1] / data.sizes[it.index][0]} query={find || target.query || ""} chunk={!find && page === it.index + 1 ? target.passage?.chunk_id : undefined} />
            </div>
          ))}
        </div>
      </div>
      <div className="glass absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full border border-line px-1.5 py-1 shadow-pop">
        <button className="btn btn-quiet btn-icon !h-7 !w-7" aria-label="Zoom out" onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))}><Minus size={14} /></button>
        <button className="btn btn-quiet btn-icon !h-7 !w-7" aria-label="Previous page" disabled={current <= 0} onClick={() => goto(current - 1)}><ChevronUp size={14} /></button>
        <span className="tnum min-w-[78px] text-center text-xs">Page {current + 1} of {data.pages}</span>
        <button className="btn btn-quiet btn-icon !h-7 !w-7" aria-label="Next page" disabled={current >= data.pages - 1} onClick={() => goto(current + 1)}><ChevronDown size={14} /></button>
        <button className="btn btn-quiet btn-icon !h-7 !w-7" aria-label="Zoom in" onClick={() => setZoom((z) => Math.min(3, z + 0.25))}><Plus size={14} /></button>
      </div>
    </div>
  );
}

/** Small pages at the side when there is room, to find the way in long files. */
function PageStrip({ file, sizes, current, onPick }: { file: number; sizes: number[][]; current: number; onPick: (n: number) => void }) {
  const on = useRef<HTMLButtonElement>(null);
  useEffect(() => { on.current?.scrollIntoView({ block: "nearest" }); }, [current]);
  return <nav aria-label="Pages" className="w-[124px] shrink-0 overflow-y-auto border-r border-line bg-rail px-3 py-2">{sizes.map((s, i) => <button key={i} ref={i === current ? on : undefined} aria-current={i === current ? "page" : undefined} aria-label={`Go to page ${i + 1}`} onClick={() => onPick(i)} className="mb-2 block w-full"><img src={`/api/files/${file}/pages/${i + 1}?width=200`} alt="" loading="lazy" className={`w-full rounded-[3px] bg-white ring-1 transition-shadow ${i === current ? "ring-2 ring-blue" : "ring-line hover:ring-line-strong"}`} style={{ aspectRatio: `${s[0]} / ${s[1]}` }} /><span className={`tnum text-[11.5px] ${i === current ? "font-semibold" : "text-ink-3"}`}>{i + 1}</span></button>)}</nav>;
}

function PdfPage({ file, n, width, ratio, query, chunk }: { file: number; n: number; width: number; ratio: number; query: string; chunk?: number }) {
  const px = Math.min(3000, Math.ceil((width * Math.min(devicePixelRatio || 1, 2)) / 200) * 200);
  const { data: m } = useGet<{ passage: number[][]; words: number[][]; has_text: boolean }>(["pdf-match", file, n, chunk, query], query || chunk ? `/files/${file}/pages/${n}/matches?q=${encodeURIComponent(query)}${chunk ? `&chunk_id=${chunk}` : ""}` : null, { stale: 300_000 });
  const first = useRef<HTMLDivElement>(null);
  useEffect(() => { if (chunk && m?.passage.length) setTimeout(() => first.current?.scrollIntoView({ block: "center", behavior: "smooth" }), 80); }, [chunk, m]);
  const css = (b: number[]) => ({ left: `${b[0] * 100}%`, top: `${b[1] * 100}%`, width: `${b[2] * 100}%`, height: `${b[3] * 100}%` });
  return (
    <div className="relative bg-white shadow-md" style={{ width, height: width * ratio }}>
      <img src={`/api/files/${file}/pages/${n}?width=${px}`} alt={`Page ${n}`} className="h-full w-full" decoding="async" />
      {m?.passage.map((b, i) => <div key={`p${i}`} ref={i === 0 ? first : undefined} data-testid="passage-box" className="pointer-events-none absolute rounded-[2px] bg-[#37c8e6]/22" style={css(b)} />)}
      {m?.words.map((b, i) => <div key={`w${i}`} className="pointer-events-none absolute rounded-[2px] bg-[#37c8e6]/38" style={css(b)} />)}
      {chunk && m && !m.has_text && <div className="absolute top-2 right-2 rounded-md bg-black/70 px-2 py-1 text-xs text-white">This page is a scan. The matching text was read from the image.</div>}
    </div>
  );
}

// -- Images ----------------------------------------------------------------------
export function ImageView({ src, alt, children }: { src: string; alt: string; children?: ReactNode }) {
  const [t, set] = useState({ s: 1, x: 0, y: 0 });
  const [ready, setReady] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const img = useRef<HTMLImageElement>(null);
  // One image pixel on one screen pixel, whatever size the window gives it.
  const actual = () => { const i = img.current; if (i?.naturalWidth) zoomAt(Math.max(1, (i.naturalWidth / (devicePixelRatio || 1)) / Math.max(1, i.offsetWidth - 32)) / t.s); };
  useEffect(() => { set({ s: 1, x: 0, y: 0 }); setReady(false); }, [src]);
  const zoomAt = useCallback((f: number, cx = 0, cy = 0) => set((p) => {
    const s = Math.min(12, Math.max(1, p.s * f));
    const k = s / p.s;
    return s === 1 ? { s: 1, x: 0, y: 0 } : { s, x: cx - (cx - p.x) * k, y: cy - (cy - p.y) * k };
  }), []);
  useEffect(() => {
    const el = box.current!;
    const wheel = (e: WheelEvent) => { e.preventDefault(); const r = el.getBoundingClientRect(); zoomAt(Math.exp(-e.deltaY * 0.0016), e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2); };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [zoomAt]);
  return (
    <div className="relative h-full overflow-hidden bg-sunken">
      <div ref={box} tabIndex={0} role="group" aria-label="Image. Use plus and minus to zoom, arrows to move." className={`grid h-full place-items-center overflow-hidden ${t.s > 1 ? "cursor-grab active:cursor-grabbing" : "cursor-zoom-in"}`}
        onKeyDown={(e) => { const m: Record<string, () => void> = { "+": () => zoomAt(1.4), "=": () => zoomAt(1.4), "-": () => zoomAt(1 / 1.4), "0": () => set({ s: 1, x: 0, y: 0 }) }; if (t.s > 1) { m.ArrowLeft = () => set((p) => ({ ...p, x: p.x + 60 })); m.ArrowRight = () => set((p) => ({ ...p, x: p.x - 60 })); m.ArrowUp = () => set((p) => ({ ...p, y: p.y + 60 })); m.ArrowDown = () => set((p) => ({ ...p, y: p.y - 60 })); } if (m[e.key]) { m[e.key](); e.preventDefault(); e.stopPropagation(); } }}
        onDoubleClick={(e) => { const r = box.current!.getBoundingClientRect(); t.s > 1 ? set({ s: 1, x: 0, y: 0 }) : zoomAt(2.5, e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2); }}
        onPointerDown={(e) => { if (t.s > 1) { drag.current = { x: e.clientX - t.x, y: e.clientY - t.y }; e.currentTarget.setPointerCapture(e.pointerId); } }} onPointerMove={(e) => { const d = drag.current; if (d) set((p) => ({ ...p, x: e.clientX - d.x, y: e.clientY - d.y })); }} onPointerUp={() => { drag.current = null; }}>
        {!ready && <span className="absolute"><Spinner size={22} /></span>}
        <img src={src} alt={alt} draggable={false} ref={img} onLoad={() => setReady(true)} className={`max-h-full max-w-full object-contain p-4 transition-opacity duration-200 ${ready ? "" : "opacity-0"}`} style={{ transform: `translate(${t.x}px, ${t.y}px) scale(${t.s})`, transition: drag.current ? "opacity .2s" : "transform .16s var(--ease-out), opacity .2s" }} />
      </div>
      {t.s > 1.05 && img.current && box.current && (() => { // where you are in the picture
        const W = 118, H = (W * img.current.naturalHeight) / Math.max(1, img.current.naturalWidth), iw = img.current.offsetWidth * t.s, ih = img.current.offsetHeight * t.s, bw = box.current.offsetWidth, bh = box.current.offsetHeight;
        return <div aria-hidden className="pointer-events-none absolute right-3 bottom-3 overflow-hidden rounded-md border border-line shadow-pop" style={{ width: W, height: H }}><img src={src} alt="" className="h-full w-full" /><span className="absolute rounded-[2px] ring-2 ring-cyan" style={{ width: Math.min(1, bw / iw) * W, height: Math.min(1, bh / ih) * H, left: (0.5 - t.x / iw - Math.min(1, bw / iw) / 2) * W, top: (0.5 - t.y / ih - Math.min(1, bh / ih) / 2) * H }} /></div>;
      })()}
      <div className="glass absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full border border-line px-1.5 py-1 shadow-pop">
        <button className="btn btn-quiet btn-icon !h-7 !w-7" aria-label="Zoom out" onClick={() => zoomAt(1 / 1.4)}><Minus size={14} /></button>
        <span className="tnum min-w-[44px] text-center text-xs">{Math.round(t.s * 100)}%</span>
        <button className="btn btn-quiet btn-icon !h-7 !w-7" aria-label="Zoom in" onClick={() => zoomAt(1.4)}><Plus size={14} /></button>
        <button className="btn btn-quiet btn-icon !h-7 !w-7" aria-label="Actual size" title="Actual size" onClick={actual}><Scan size={13} /></button>
        <button className="btn btn-quiet btn-icon !h-7 !w-7" aria-label="Fit to window" onClick={() => set({ s: 1, x: 0, y: 0 })}>{t.s > 1 ? <RotateCcw size={13} /> : <Maximize size={13} />}</button>
      </div>
      {children}
    </div>
  );
}

function ImageFile({ file, target, find, findIndex, onFindCount }: ViewProps) {
  const spans = useSpans(target, find);
  const ref = useRef<HTMLDivElement>(null);
  useFindInDom(ref, find, findIndex, onFindCount);
  const text = file.ocr.map((o) => o.text).join("\n\n");
  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1"><ImageView src={fullImage(file.file_id)} alt={file.name} /></div>
      {text && (
        <div ref={ref} className="max-h-[34%] overflow-auto border-t border-line bg-surface px-5 py-3">
          <div className="faint mb-1 text-xs">Text read from this image{file.ocr[0].mean_confidence ? `, average recognition confidence ${Math.round(file.ocr[0].mean_confidence)} of 100` : ""}</div>
          <p className="text-[13.5px] whitespace-pre-wrap"><Marked text={text} spans={spans(text)} /></p>
        </div>
      )}
    </div>
  );
}

// -- Text and code ----------------------------------------------------------------
type Tok = { text: string; cls: string };
/** highlight.js markup turned into per-line tokens, so lines can be virtual. */
function toLines(html: string): Tok[][] {
  const doc = new DOMParser().parseFromString(`<pre>${html}</pre>`, "text/html");
  const lines: Tok[][] = [[]];
  const walk = (n: Node, cls: string) => {
    if (n.nodeType === 3) (n.textContent ?? "").split("\n").forEach((t, i) => { if (i) lines.push([]); if (t) lines[lines.length - 1].push({ text: t, cls }); });
    else n.childNodes.forEach((c) => walk(c, n instanceof HTMLElement && n.tagName === "SPAN" ? n.className : cls));
  };
  doc.querySelector("pre")!.childNodes.forEach((c) => walk(c, ""));
  return lines;
}

function LinesView({ data, target, find, findIndex, onFindCount }: ViewProps & { data: Of<"text" | "code" | "markdown"> }) {
  const code = data.kind === "code";
  const box = useRef<HTMLDivElement>(null);
  const raw = useMemo(() => data.text.split("\n"), [data.text]);
  const [tokens, setTokens] = useState<Tok[][] | null>(null);
  const spans = useSpans(target, find);
  useEffect(() => {
    let live = true;
    setTokens(null);
    if (code && data.text.length < 300_000) import("./highlight").then(({ highlight }) => { const h = highlight(data.text, data.language); if (live && h) setTokens(toLines(h)); });
    return () => { live = false; };
  }, [data, code]);
  const v = useVirtualizer({ count: raw.length, getScrollElement: () => box.current, estimateSize: () => (code ? 20 : 24), overscan: 20, measureElement: (el) => el.getBoundingClientRect().height });
  const from = target.passage?.line ?? 0;
  const to = from ? from + (target.passage?.text?.split("\n").length ?? 1) - 1 : 0;
  useEffect(() => { if (from) setTimeout(() => v.scrollToIndex(Math.max(0, from - 3), { align: "start" }), 30); }, [from, target.passage?.chunk_id]); // eslint-disable-line react-hooks/exhaustive-deps
  const hits = useMemo(() => (find ? raw.flatMap((l, i) => literalSpans(l, find).map(() => i)) : []), [find, raw]);
  const cur = hits.length ? hits[((findIndex % hits.length) + hits.length) % hits.length] : -1;
  useEffect(() => { onFindCount(hits.length); if (cur >= 0) v.scrollToIndex(cur, { align: "center" }); }, [hits, cur]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={box} className={`h-full overflow-auto bg-surface py-3 ${code ? "font-mono text-[12.5px] leading-5" : "text-[14.5px] leading-6"}`}>
      <div className="relative w-full" style={{ height: v.getTotalSize() }}>
        {v.getVirtualItems().map((it) => {
          const n = it.index + 1, text = raw[it.index], s = spans(text), inside = from && n >= from && n <= to;
          return (
            <div key={it.key} ref={v.measureElement} data-index={it.index} className={`absolute flex w-full pr-5 ${inside ? "bg-cyan-soft/45" : ""} ${cur === it.index ? "bg-violet-soft" : ""}`} style={{ transform: `translateY(${it.start}px)` }}>
              {code ? <span className="faint tnum w-14 shrink-0 pr-4 text-right select-none">{n}</span> : <span className="w-6 shrink-0" />}
              <span className="min-w-0 flex-1 break-words whitespace-pre-wrap">{s.length || !tokens?.[it.index] ? <Marked text={text || " "} spans={s} /> : tokens[it.index].length ? tokens[it.index].map((t, k) => <span key={k} className={t.cls}>{t.text}</span>) : " "}</span>
            </div>
          );
        })}
      </div>
      {data.more && <p className="faint px-6 py-3 text-xs">This is the beginning of a long file. Open it to see the rest.</p>}
    </div>
  );
}

function MarkdownView(props: ViewProps & { data: Of<"markdown"> }) {
  const { data, target, find, findIndex, onFindCount } = props;
  const ref = useRef<HTMLDivElement>(null);
  const spans = useSpans(target, find);
  useFindInDom(ref, find, findIndex, onFindCount);
  useEffect(() => {
    const line = target.passage?.line;
    if (!line || find) return;
    const els = Array.from(ref.current?.querySelectorAll<HTMLElement>("[data-line]") ?? []);
    const el = els.filter((e) => Number(e.dataset.line) <= line).pop();
    if (el) { el.scrollIntoView({ block: "start" }); ref.current!.scrollTop -= 24; el.classList.add("flash"); setTimeout(() => el.classList.remove("flash"), 1700); }
  }, [target.passage?.chunk_id, data]); // eslint-disable-line react-hooks/exhaustive-deps
  if (data.text.length > 200_000) return <LinesView {...props} />;
  return <div ref={ref} className="h-full overflow-auto bg-surface px-8 py-6"><Markdown text={data.text} spans={spans} /></div>;
}

function BlocksView({ data, target, find, findIndex, onFindCount }: ViewProps & { data: Of<"blocks"> }) {
  const ref = useRef<HTMLDivElement>(null);
  const spans = useSpans(target, find);
  useFindInDom(ref, find, findIndex, onFindCount);
  const headings = useMemo(() => new Set(data.blocks.map((b) => b.heading).filter(Boolean)), [data]);
  const norm = (s: string) => s.replace(/\W+/g, "").toLowerCase();
  const want = norm(target.passage?.text ?? "").slice(0, 400);
  const inPassage = (t: string) => { const n = norm(t); return n.length > 12 && want.length > 0 && (want.includes(n.slice(0, 60)) || n.includes(want.slice(0, 60))); };
  useEffect(() => { if (want && !find) setTimeout(() => ref.current?.querySelector("[data-hit]")?.scrollIntoView({ block: "center" }), 40); }, [want, data]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={ref} className="h-full overflow-auto bg-surface px-8 py-6">
      <div className="prose-doc">
        {data.blocks.map((b, i) => {
          const hit = inPassage(b.text) ? { "data-hit": true, className: "-mx-3 rounded-lg bg-cyan-soft/45 px-3 py-1" } : {};
          const body = <Marked text={b.text} spans={spans(b.text)} />;
          if (b.table) return <Table key={i} rows={b.text.split("\n").map((r) => r.split(" | "))} spans={spans} />;
          if (headings.has(b.text) && b.text.length < 160) return i === 0 ? <h1 key={i}>{body}</h1> : <h2 key={i}>{body}</h2>;
          return <p key={i} {...hit} style={{ whiteSpace: "pre-line" }}>{body}</p>;
        })}
      </div>
    </div>
  );
}

function Table({ rows, spans, offset = 0 }: { rows: string[][]; spans: (t: string) => [number, number][]; offset?: number }) {
  return (
    <div className="my-3 overflow-x-auto rounded-lg border border-line">
      <table className="w-full border-collapse text-[13px]"><tbody>
        {rows.map((r, i) => <tr key={i} data-row={i + 1 + offset} className={i === 0 ? "bg-sunken font-semibold" : ""}>{r.map((c, k) => <td key={k} className="border-r border-b border-line px-3 py-1.5 align-top last:border-r-0"><Marked text={c} spans={spans(c)} /></td>)}</tr>)}
      </tbody></table>
    </div>
  );
}

function SheetsView({ data, target, find, findIndex, onFindCount }: ViewProps & { data: Of<"sheets"> }) {
  const [tab, setTab] = useState(Math.max(0, (target.passage?.page ?? 1) - 1));
  useEffect(() => { setTab(Math.max(0, Math.min(data.sheets.length - 1, (target.passage?.page ?? 1) - 1))); }, [target.passage?.chunk_id]); // eslint-disable-line react-hooks/exhaustive-deps
  const spans = useSpans(target, find);
  const box = useRef<HTMLDivElement>(null);
  const sheet = data.sheets[tab] ?? data.sheets[0];
  const cols = useMemo(() => Math.max(1, ...(sheet?.rows ?? []).map((r) => r.length)), [sheet]);
  const v = useVirtualizer({ count: sheet?.rows.length ?? 0, getScrollElement: () => box.current, estimateSize: () => 30, overscan: 20 });
  const hits = useMemo(() => (find ? data.sheets.flatMap((s, si) => s.rows.flatMap((r, ri) => (r.some((c) => literalSpans(c, find).length) ? [[si, ri]] : []))) : []), [find, data]);
  useEffect(() => { onFindCount(hits.length); const h = hits[((findIndex % hits.length) + hits.length) % hits.length]; if (h) { setTab(h[0]); setTimeout(() => v.scrollToIndex(h[1], { align: "center" }), 30); } }, [hits, findIndex]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!sheet) return null;
  const letter = (i: number) => (i >= 26 ? String.fromCharCode(64 + Math.floor(i / 26)) : "") + String.fromCharCode(65 + (i % 26));
  const grid = { display: "grid", gridTemplateColumns: `48px repeat(${cols}, minmax(120px, 1fr))` };
  return (
    <div className="flex h-full flex-col bg-surface">
      <div ref={box} role="table" aria-label={sheet.name} className="min-h-0 flex-1 overflow-auto text-[13px]">
        <div style={{ minWidth: 48 + cols * 120 }}>
          <div className="faint sticky top-0 z-10 border-b border-line bg-sunken text-xs" style={grid}><span />{Array.from({ length: cols }, (_, i) => <span key={i} className="border-l border-line px-2 py-1.5 text-center">{letter(i)}</span>)}</div>
          <div className="relative" style={{ height: v.getTotalSize() }}>
            {v.getVirtualItems().map((it) => <div key={it.key} role="row" className={`absolute w-full border-b border-line ${it.index === 0 ? "font-semibold" : ""}`} style={{ ...grid, transform: `translateY(${it.start}px)`, height: 30 }}><span className="faint bg-sunken py-1.5 text-center text-xs">{it.index + 1}</span>{Array.from({ length: cols }, (_, k) => { const c = sheet.rows[it.index][k] ?? ""; return <span role="cell" key={k} title={c} className={`truncate border-l border-line px-2 py-1 ${/^-?[\d.,]+%?$/.test(c) ? "tnum text-right" : ""}`}><Marked text={c} spans={spans(c)} /></span>; })}</div>)}
          </div>
        </div>
      </div>
      <div className="flex items-center gap-1 overflow-x-auto border-t border-line px-2 py-1.5">
        {data.sheets.map((s, i) => <button key={i} className={`h-7 rounded-md px-3 text-[12.5px] font-medium whitespace-nowrap ${i === tab ? "bg-ink/8 text-ink" : "text-ink-2 hover:text-ink"}`} aria-pressed={i === tab} onClick={() => setTab(i)}>{s.name}</button>)}
        {sheet.more && <span className="faint ml-auto pr-2 text-xs whitespace-nowrap">First {sheet.rows.length} rows</span>}
      </div>
    </div>
  );
}

function Slide({ s, aspect, file, spans }: { s: { number: number; items: SlideItem[]; notes: string }; aspect: number; file: number; spans: (t: string) => [number, number][] }) {
  return (
    <figure id={`slide-${s.number}`} className="mb-5">
      <div className="on-paper relative w-full overflow-hidden rounded-lg bg-white text-[#1a1f2e] shadow-md ring-1 ring-black/10" style={{ aspectRatio: aspect, containerType: "size" }}>
        {s.items.map((it, i) => {
          const css = { left: `${it.x * 100}%`, top: `${it.y * 100}%`, width: `${it.w * 100}%`, height: `${it.h * 100}%` };
          if (it.type === "picture") return <img key={i} src={`/api/files/${file}/slides/${s.number}/${it.index}`} alt="" className="absolute object-contain" style={css} loading="lazy" />;
          if (it.type === "table") return <div key={i} className="absolute overflow-hidden" style={{ ...css, fontSize: "2.6cqh" }}><table className="w-full"><tbody>{it.rows.map((r, k) => <tr key={k}>{r.map((c, q) => <td key={q} className="border border-black/20 px-1">{c}</td>)}</tr>)}</tbody></table></div>;
          return (
            <div key={i} className={`absolute flex flex-col overflow-hidden px-[1%] ${it.title ? "justify-center font-semibold" : ""}`} style={{ ...css, fontSize: `${Math.min(it.size * 100, 9)}cqh`, lineHeight: 1.25 }}>
              {it.paragraphs.map((p, k) => <p key={k} style={{ marginLeft: `${p.level * 3 + (it.title ? 0 : 2.4)}cqh`, marginBottom: "1.2cqh", textIndent: it.title ? 0 : "-2.4cqh" }}>{!it.title && "•  "}<Marked text={p.text} spans={spans(p.text)} /></p>)}
            </div>
          );
        })}
        {!s.items.length && <span className="absolute inset-0 grid place-items-center text-sm text-black/50">This slide has no text or pictures to show</span>}
      </div>
      <figcaption className="mt-1.5 flex gap-3 text-[12.5px] text-ink-2"><span className="tnum">Slide {s.number}</span>{s.notes && <span className="flex-1">Notes: <Marked text={s.notes} spans={spans(s.notes)} /></span>}</figcaption>
    </figure>
  );
}
function SlidesView({ file, data, target, find, findIndex, onFindCount }: ViewProps & { data: Of<"slides"> }) {
  const ref = useRef<HTMLDivElement>(null);
  const spans = useSpans(target, find);
  useFindInDom(ref, find, findIndex, onFindCount);
  useEffect(() => { const p = target.passage?.page; if (p && !find) setTimeout(() => ref.current?.querySelector(`#slide-${p}`)?.scrollIntoView({ block: "start" }), 40); }, [target.passage?.chunk_id]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={ref} className="h-full overflow-auto bg-sunken px-6 py-5">
      {data.slides.map((s) => <Slide key={s.number} s={s} aspect={data.aspect} file={file.file_id} spans={spans} />)}
      <p className="faint text-xs">Text and pictures are shown at their real positions. Backgrounds, themes and effects are left out.</p>
    </div>
  );
}

function ArchiveView({ data, target, find }: ViewProps & { data: Of<"archive"> }) {
  const spans = useSpans(target, find);
  return (
    <div className="h-full overflow-auto bg-surface px-5 py-4">
      <p className="muted mb-3 text-[13px]">{count(data.total, "file")} inside. Nothing has been unpacked.</p>
      {target.passage?.text && <div className="mb-4 rounded-lg bg-cyan-soft/45 p-3 text-[13.5px] whitespace-pre-wrap"><Marked text={target.passage.text} spans={spans(target.passage.text)} /></div>}
      <ul className="divide-y divide-line border-y border-line text-[13px]">{data.entries.map((e, i) => <li key={i} className="flex justify-between gap-4 py-1.5"><span className="truncate">{e.name}</span><span className="faint tnum">{bytes(e.size)}</span></li>)}</ul>
    </div>
  );
}

export function Viewer(p: ViewProps) {
  switch (p.data.kind) {
    case "pdf": return <PdfView {...p} data={p.data} />;
    case "image": return <ImageFile {...p} />;
    case "sheets": return <SheetsView {...p} data={p.data} />;
    case "slides": return <SlidesView {...p} data={p.data} />;
    case "blocks": return <BlocksView {...p} data={p.data} />;
    case "markdown": return <MarkdownView {...p} data={p.data as Of<"markdown">} />;
    case "text": case "code": return <LinesView {...p} data={p.data as Of<"text">} />;
    case "archive": return <ArchiveView {...p} data={p.data} />;
    default: return <Rows />;
  }
}
