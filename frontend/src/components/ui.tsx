import { AlertTriangle, Archive, EyeOff, Braces, Code2, File, FileText, Globe, Image as ImageIcon, Loader2, Presentation, Table2, X, type LucideIcon } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { createContext, useContext, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { thumb } from "@/lib/api";
import { useExcerpt } from "@/lib/excerpts";
import { useGet } from "@/lib/hooks";
import { CATEGORY } from "@/lib/format";
import { useUI } from "@/lib/store";
import { pieces } from "@/lib/text";
import type { Category } from "@/lib/types";

export const EASE = [0.22, 0.8, 0.3, 1] as const;
const ICONS: Record<Category, LucideIcon> = { document: FileText, presentation: Presentation, spreadsheet: Table2, image: ImageIcon, web: Globe, data: Braces, code: Code2, archive: Archive, other: File };

export function CategoryIcon({ category, size = 16, className = "" }: { category: Category; size?: number; className?: string }) {
  const I = ICONS[category] ?? File;
  return <I size={size} className={`shrink-0 ${className}`} style={{ color: `var(--c-${category}, var(--ink-3))` }} aria-label={CATEGORY[category]?.one} />;
}

const listed = (l: string[]) => l.map((k) => (/^[aeiouA]/.test(k) ? `an ${k}` : `a ${k}`)).join(" and ");
/** What a file seems to contain that should not be on the screen by accident. */
export function usePrivate(id: number): string[] | null {
  return useGet<Record<string, string[]>>(["private-files"], "/files/private", { stale: 300_000 }).data?.[id] ?? null;
}
export const privateText = listed;

/** A picture of the file where one exists, otherwise its kind and extension. */
export function FileThumb({ file, className = "", fit = "cover", rich }: { file: { file_id: number; name: string; category: Category; ext?: string }; className?: string; fit?: "cover" | "contain"; rich?: boolean }) {
  const hidden = usePrivate(file.file_id);
  const [state, set] = useState<"loading" | "ok" | "none">(file.category === "image" || file.ext === ".pdf" ? "loading" : "none");
  return (
    <span data-file={file.file_id} className={`@container relative grid place-items-center overflow-hidden bg-sunken ${className}`}>
      {state !== "none" && (
        <img src={thumb(file.file_id)} alt="" loading="lazy" decoding="async" draggable={false} onLoad={() => set("ok")} onError={() => set("none")}
          className={`absolute inset-0 h-full w-full transition-opacity duration-200 ${hidden ? "scale-110 blur-[7px]" : ""} ${fit === "cover" ? "object-cover" : "object-contain"} ${file.ext === ".pdf" ? "object-top" : ""} ${state === "ok" ? "opacity-100" : "opacity-0"}`} />
      )}
      {hidden && state === "ok" && <span className="absolute inset-0 grid place-items-center bg-surface/35" title={`Covered, because it may contain ${listed(hidden)}`}><span className="grid h-6 w-6 place-items-center rounded-full bg-bg/75"><EyeOff size={13} /></span></span>}
      {state === "none" && rich && file.category !== "archive" && <Excerpt file={file} />}
      {state === "none" && !(rich && file.category !== "archive") && (
        <span className="flex flex-col items-center gap-1">
          <CategoryIcon category={file.category} size={20} />
          <span className="text-[10.5px] font-medium text-ink-3 @max-[44px]:hidden">{(file.ext ?? "").slice(1)}</span>
        </span>
      )}
    </span>
  );
}

/** The beginning of a file as a small page, so it can be recognised at sight. */
function Excerpt({ file }: { file: { file_id: number; category: Category; ext?: string } }) {
  const x = useExcerpt(file.file_id);
  const tone = `var(--c-${file.category}, var(--ink-3))`;
  if (x === undefined) return <span className="skeleton absolute inset-0 !rounded-none opacity-40" />;
  if (!x?.text) return <span className="flex flex-col items-center gap-1"><CategoryIcon category={file.category} size={22} /><span className="text-[10.5px] font-medium text-ink-3">{(file.ext ?? "").slice(1)}</span></span>;
  const code = x.kind === "code", rows = x.kind === "table" ? x.text.split("\n").filter(Boolean).slice(0, 8).map((r) => r.split(/\s*[|\t]\s*/).slice(0, 4)) : null;
  return (
    <span aria-hidden className="absolute inset-x-[7%] top-[9%] bottom-0 overflow-hidden rounded-t-md border border-b-0 border-line bg-surface text-left shadow-lift" style={{ borderTop: `2.5px solid ${tone}` }}>
      {rows && rows.some((r) => r.length > 1) ? <span className="block px-1.5 pt-1 text-[8px] leading-[1.5] text-ink-2">{rows.map((r, i) => <span key={i} className={`grid grid-cols-4 gap-1 border-b border-line/70 ${i ? "" : "font-semibold text-ink"}`}>{r.map((c, k) => <span key={k} className="truncate">{c}</span>)}</span>)}</span>
        : <span className={`block px-2 pt-1.5 break-words whitespace-pre-line text-ink-2 ${code ? "font-mono text-[7px] leading-[1.55] whitespace-pre!" : "text-[8.5px] leading-[1.45]"}`}>{x.heading && !code && <span className="mb-0.5 block text-[9.5px] font-semibold text-ink">{x.heading}</span>}{x.text}</span>}
      <span className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-surface to-transparent" /><span className="absolute right-1.5 bottom-1.5 rounded px-1 text-[9.5px] font-semibold" style={{ color: "var(--surface)", background: tone }}>{(file.ext ?? "").slice(1)}</span>
    </span>
  );
}

export function Marked({ text, spans }: { text: string; spans: [number, number][] }) {
  return <>{pieces(text, spans).map((p, i) => (p.hit ? <mark key={i}>{p.text}</mark> : <span key={i}>{p.text}</span>))}</>;
}

export function IconButton({ label, children, className = "", ...rest }: { label: string } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <Tip text={label}>
      <button type="button" aria-label={label} className={`btn btn-quiet btn-icon ${className}`} {...rest}>{children}</button>
    </Tip>
  );
}

/** Tooltip on hover and keyboard focus. The trigger already has a label. */
export function Tip({ text, children, side = "bottom" }: { text: string; children: ReactNode; side?: "bottom" | "top" | "right" }) {
  const [at, set] = useState<{ x: number; y: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const ref = useRef<HTMLSpanElement>(null);
  const show = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const r = ref.current?.getBoundingClientRect();
      if (r && side === "right") return set({ x: r.right + 8, y: r.top + r.height / 2 });
      if (r) set({ x: Math.min(Math.max(r.left + r.width / 2, 60), innerWidth - 60), y: side === "bottom" ? r.bottom + 6 : r.top - 6 });
    }, 350);
  };
  const hide = () => { clearTimeout(timer.current); set(null); };
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <span ref={ref} className="inline-flex" onPointerEnter={(e) => e.pointerType === "mouse" && show()} onPointerLeave={hide} onPointerDown={hide} onFocus={(e) => e.target.matches(":focus-visible") && show()} onBlur={hide}>
      {children}
      {at && createPortal(
        <motion.span initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.12 }} aria-hidden
          className="pointer-events-none fixed z-[90] rounded-md bg-ink px-2 py-1 text-xs whitespace-nowrap text-bg" style={{ left: at.x, top: at.y, translate: side === "bottom" ? "-50% 0" : side === "right" ? "0 -50%" : "-50% -100%" }}>{text}</motion.span>, document.body)}
    </span>
  );
}

export const Spinner = ({ size = 16 }: { size?: number }) => <Loader2 size={size} className="animate-spin text-ink-3" aria-label="Loading" />;

export function Switch({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}
      className={`relative h-[22px] w-[38px] shrink-0 rounded-full transition-colors duration-200 disabled:opacity-45 ${on ? "bg-cyan" : "bg-line-strong"}`}>
      <span className={`absolute top-[3px] left-[3px] h-4 w-4 rounded-full bg-white shadow transition-transform duration-200 ${on ? "translate-x-4" : ""}`} />
    </button>
  );
}

/** Two or more exclusive choices with a sliding indicator. */
export function Segmented<T extends string>({ value, options, onChange, label, small }: { value: T; options: { value: T; label: string; icon?: LucideIcon }[]; onChange: (v: T) => void; label: string; small?: boolean }) {
  const id = useId();
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex max-w-full overflow-x-auto rounded-lg border border-line bg-sunken p-0.5 [scrollbar-width:none]">
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} aria-label={o.icon && small ? o.label : undefined} onClick={() => onChange(o.value)}
          className={`relative flex h-[26px] shrink-0 items-center gap-1.5 rounded-md px-2.5 whitespace-nowrap text-[12.5px] font-medium transition-colors ${value === o.value ? "text-ink" : "text-ink-2 hover:text-ink"}`}>
          {value === o.value && <motion.span layoutId={id} className="absolute inset-0 rounded-md bg-raised shadow-sm ring-1 ring-line" transition={{ duration: 0.2, ease: EASE }} />}
          <span className="relative flex items-center gap-1.5">{o.icon && <o.icon size={14} />}{!(o.icon && small) && o.label}</span>
        </button>
      ))}
    </div>
  );
}

const MenuClose = createContext<() => void>(() => {});
export function Menu({ trigger, children, align = "left", width = 220, label }: { trigger: (p: { open: boolean; toggle: () => void; props: Record<string, any> }) => ReactNode; children: ReactNode; align?: "left" | "right"; width?: number; label?: string }) {
  const [open, set] = useState(false);
  const [pos, setPos] = useState<{ top?: number; bottom?: number; left: number; up: boolean }>({ top: 0, left: 0, up: false });
  const ref = useRef<HTMLSpanElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const toggle = () => {
    const r = ref.current!.getBoundingClientRect();
    const spaceBelow = innerHeight - r.bottom - 12;
    const up = spaceBelow < 180 && r.top > spaceBelow;
    const left = Math.max(8, Math.min(align === "right" ? r.right - width : r.left, innerWidth - width - 8));
    setPos(up ? { bottom: innerHeight - r.top + 6, left, up: true } : { top: r.bottom + 6, left, up: false });
    set((o) => !o);
  };
  useEffect(() => {
    if (!open) return;
    const items = () => Array.from(panel.current?.querySelectorAll<HTMLElement>("[role^=menuitem]:not([disabled]),input,button:not([disabled])") ?? []);
    requestAnimationFrame(() => items()[0]?.focus({ preventScroll: true }));
    const down = (e: PointerEvent) => { if (!panel.current?.contains(e.target as Node) && !ref.current?.contains(e.target as Node)) set(false); };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); set(false); ref.current?.querySelector<HTMLElement>("button")?.focus(); }
      if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !(e.target instanceof HTMLSelectElement)) {
        const list = items();
        const i = list.indexOf(document.activeElement as HTMLElement);
        list[(i + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length]?.focus();
        e.preventDefault(); e.stopPropagation();
      }
    };
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("pointerdown", down); document.removeEventListener("keydown", key, true); };
  }, [open]);
  return (
    <span ref={ref} className="inline-flex">
      {trigger({ open, toggle, props: { onClick: toggle, "aria-haspopup": "menu", "aria-expanded": open } })}
      {createPortal(
        <AnimatePresence>
          {open && (
            <motion.div ref={panel} role="menu" aria-label={label} initial={{ opacity: 0, y: -4, scale: 0.985 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, transition: { duration: 0.1 } }} transition={{ duration: 0.16, ease: EASE }}
              className="glass fixed z-[70] max-h-[70vh] overflow-y-auto rounded-xl border border-line p-1 shadow-pop" style={{ ...(pos.up ? { bottom: pos.bottom } : { top: pos.top }), left: pos.left, width, transformOrigin: `${pos.up ? "bottom" : "top"} ${align === "right" ? "right" : "left"}` }}>
              <MenuClose.Provider value={() => { set(false); ref.current?.querySelector("button")?.focus({preventScroll:true}); }}>{children}</MenuClose.Provider>
            </motion.div>
          )}
        </AnimatePresence>, document.body)}
    </span>
  );
}
export function MenuItem({ icon: I, radio, children, onSelect, danger, checked, hint, disabled, keep }: { icon?: LucideIcon; children: ReactNode; onSelect: () => void; danger?: boolean; checked?: boolean; radio?: boolean; hint?: string; disabled?: boolean; keep?: boolean }) {
  const close = useContext(MenuClose);
  return (
    <button type="button" role={radio ? "menuitemradio" : checked === undefined ? "menuitem" : "menuitemcheckbox"} aria-checked={checked} disabled={disabled} onClick={() => { onSelect(); if (!keep) close(); }}
      className={`flex min-h-8 w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] outline-none hover:bg-ink/8 focus-visible:bg-ink/8 focus-visible:outline-none disabled:opacity-45 ${danger ? "text-bad" : "text-ink"}`}>
      {checked !== undefined && <span className={`grid h-4 w-4 shrink-0 place-items-center rounded border ${checked ? "border-cyan bg-cyan text-bg" : "border-line-strong"}`}>{checked && "✓"}</span>}
      {I && <I size={15} className={danger ? "" : "text-ink-3"} />}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {hint && <span className="text-xs text-ink-3">{hint}</span>}
    </button>
  );
}
export const MenuLabel = ({ children }: { children: ReactNode }) => <div className="px-2.5 pt-2 pb-1 text-xs font-medium text-ink-3">{children}</div>;
export const MenuLine = () => <div className="my-1 h-px bg-line" />;

export function Dialog({ open, onClose, title, children, width = 520, footer }: { open: boolean; onClose: () => void; title: string; children: ReactNode; width?: number; footer?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    requestAnimationFrame(() => (ref.current?.querySelector<HTMLElement>("[data-autofocus]") ?? ref.current?.querySelector<HTMLElement>("input,textarea,select,button:not([data-close])"))?.focus());
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); onClose(); }
      if (e.key === "Tab" && ref.current) {
        const f = Array.from(ref.current.querySelectorAll<HTMLElement>("a[href],button:not([disabled]),input,select,textarea,[tabindex='0']"));
        const first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { last?.focus(); e.preventDefault(); }
        else if (!e.shiftKey && document.activeElement === last) { first?.focus(); e.preventDefault(); }
      }
    };
    document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("keydown", key, true); before?.focus?.(); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[60] grid place-items-center overflow-y-auto bg-black/45 p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }} onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
          <motion.div ref={ref} role="dialog" aria-modal aria-labelledby={id} initial={{ opacity: 0, y: 10, scale: 0.985 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 6 }} transition={{ duration: 0.2, ease: EASE }}
            className="flex max-h-[86vh] w-full flex-col rounded-2xl border border-line bg-surface shadow-pop" style={{ maxWidth: width }}>
            <header className="flex items-center justify-between py-3 pr-3 pl-5"><h2 id={id} className="text-base font-semibold">{title}</h2><button data-close aria-label="Close" className="btn btn-quiet btn-icon" onClick={onClose}><X size={16} /></button></header>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5">{children}</div>
            {footer && <footer className="flex justify-end gap-2 border-t border-line px-5 py-3">{footer}</footer>}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>, document.body);
}

export function Confirm({ open, onClose, title, body, action, onConfirm, busy }: { open: boolean; onClose: () => void; title: string; body: ReactNode; action: string; onConfirm: () => void; busy?: boolean }) {
  return (
    <Dialog open={open} onClose={onClose} title={title} width={440} footer={<><button className="btn" onClick={onClose} data-autofocus>Keep it</button><button className="btn btn-bad" onClick={onConfirm} disabled={busy}>{action}</button></>}>
      <div className="muted text-[13.5px]">{body}</div>
    </Dialog>
  );
}

export function Toasts() {
  const { toasts, dropToast } = useUI();
  return (
    <div role="status" aria-live="polite" className="pointer-events-none fixed bottom-4 left-1/2 z-[80] flex -translate-x-1/2 flex-col items-center gap-2">
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div key={t.id} layout initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.12 } }} transition={{ duration: 0.22, ease: EASE }}
            className={`pointer-events-auto flex max-w-[min(560px,92vw)] items-center gap-3 rounded-xl py-2 pr-2 pl-4 text-[13px] shadow-pop ${t.kind === "error" ? "border border-bad/40 bg-bad-soft text-ink" : "bg-ink text-bg"}`}>
            {t.kind === "error" && <AlertTriangle size={15} className="shrink-0 text-bad" />}
            <span>{t.text}</span>
            {t.action && <button className="rounded-md px-2 py-1 font-semibold underline-offset-2 hover:underline" onClick={() => { t.action!.run(); dropToast(t.id); }}>{t.action.label}</button>}
            <button aria-label="Dismiss" className="grid h-6 w-6 place-items-center rounded-md opacity-60 hover:opacity-100" onClick={() => dropToast(t.id)}><X size={13} /></button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

export function Empty({ title, children, action, icon: I }: { title: string; children?: ReactNode; action?: ReactNode; icon?: LucideIcon }) {
  return (
    <div className="mx-auto flex max-w-[440px] flex-col items-center gap-2 px-4 py-9 text-center">
      {I && <I size={26} strokeWidth={1.5} className="mb-1 text-ink-3" />}
      <h2 className="text-base font-semibold">{title}</h2>
      {children && <div className="muted text-[13.5px]">{children}</div>}
      {action && <div className="mt-3 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}
/** A titled surface. The building block of every page. */
export function Panel({ title, icon: I, tone, action, children, className = "", flush }: { title?: ReactNode; icon?: LucideIcon; tone?: "cyan" | "violet" | "blue"; action?: ReactNode; children: ReactNode; className?: string; flush?: boolean }) {
  return (
    <section className={`panel flex min-w-0 flex-col ${className}`}>
      {title && <header className="panel-head">{I && <I size={14} className={tone === "violet" ? "text-violet" : tone === "blue" ? "text-blue" : tone === "cyan" ? "text-cyan" : "text-ink-3"} />}<h2 className="h2 min-w-[130px] flex-1 truncate">{title}</h2>{action}</header>}
      <div className={`min-h-0 flex-1 ${flush ? "" : "px-3 pt-1 pb-3"}`}>{children}</div>
    </section>
  );
}
export function Failed({ error, retry }: { error: unknown; retry?: () => void }) {
  return <Empty icon={AlertTriangle} title="This could not be loaded" action={retry && <button className="btn" onClick={retry}>Try again</button>}>{error instanceof Error ? error.message : "Unknown problem"}</Empty>;
}
/** The four states every list goes through: loading, failed, empty, ready. */
export function Load<T>({ q, children, empty, rows = 5, h = 48 }: { q: { data: T | undefined; error: unknown; refetch: () => unknown }; children: (d: T) => ReactNode; empty?: ReactNode; rows?: number; h?: number }) {
  if (q.data === undefined) return q.error ? <Failed error={q.error} retry={() => q.refetch()} /> : <Rows n={rows} h={h} />;
  if (empty && Array.isArray(q.data) && !q.data.length) return <>{empty}</>;
  return <>{children(q.data)}</>;
}
export function Rows({ n = 5, h = 56 }: { n?: number; h?: number }) {
  return <div aria-label="Loading" className="flex flex-col gap-2">{Array.from({ length: n }, (_, i) => <div key={i} className="skeleton" style={{ height: h, opacity: 1 - i / (n + 1) }} />)}</div>;
}
export function Meter({ value, max, label }: { value: number; max: number; label: string }) {
  const share = max ? Math.min(1, value / max) : 0;
  return <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} className="h-1.5 w-full overflow-hidden rounded-full bg-line"><motion.div className="h-full origin-left rounded-full bg-cyan" initial={false} animate={{ scaleX: share }} transition={{ duration: 0.4, ease: EASE }} /></div>;
}
