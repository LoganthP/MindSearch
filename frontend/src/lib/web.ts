import { useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { date } from "./format";
import { useApp, useGet } from "./hooks";
import { goTo, problem, toast, useUI } from "./store";

/** Where to look: your own files, the public web, or both side by side. */
export type Scope = "local" | "web" | "both";
export type WebCategory = "general" | "news" | "images" | "videos" | "academic" | "documentation" | "code" | "products" | "technology";
export interface WebOptions { category?: WebCategory; sort?: "relevance" | "date"; time?: "day" | "week" | "month" | "year"; start?: string; end?: string; language?: string; region?: string; safe?: number; sites?: string[]; without?: string[]; provider?: string }
export interface WebHit { id: string; url: string; title: string; site: string; snippet: string; published: string | null; author: string | null; category: WebCategory; engines: string[]; facts: string[]; why: string[]; image: string | null; full_image: string | null; size: string | null; length: string | null; saved_id: number | null }
export interface WebAnswer { cached?: boolean; query: string; category: WebCategory; page: number; provider: string; provider_name: string; filters_applied: string[]; more: boolean; notes: string[]; related: string[]; merged: number; failed: { name: string; label?: string; reason: string }[]; took_ms: number; at: number; sort: string; results: WebHit[] }
export interface WebProvider { last_success: number|null; limits: Record<string,number>; id: string; name: string; about: string; needs_key: boolean; has_key: boolean; key_from_env: boolean; ready: boolean; error: { kind: string; text: string } | null; categories: WebCategory[]; filters: string[] }
export interface WebStatus { enabled: boolean; provider: string; using: string; providers: WebProvider[]; categories: { id: WebCategory; label: string; providers: string[] }[] }
export interface WebPage { url: string; asked_url: string; canonical: string | null; title: string; site: string; domain: string; author: string | null; published: string | null; description: string | null; words: number; type: string; notes: string[]; blocks: { kind: "heading" | "text" | "item" | "code" | "quote" | "row"; text: string; level?: number }[]; fetched_at: number; saved_id: number | null }
export interface WebItem { id: number; url: string; title: string; site: string; snippet: string; published: string | null; author: string | null; image: string | null; category: WebCategory; provider: string | null; query: string | null; saved_at: number; note: string | null; file_id: number | null; file_status: string | null; collections: { id: number; name: string }[] }
export interface WebAlert { id: number; query: string; options: { category: WebCategory; sites: string[] }; every_hours: number; enabled: boolean; last_run_at: number | null; next_run_at: number | null; last_error: string | null; fresh: number; total: number; hits: { url: string; title: string; site: string; snippet: string; published: string | null; found_at: number; seen: number }[] }
/** Enough of a page to open, save or collect it. */
export type PageRef = Pick<WebHit, "url" | "title" | "site"> & Partial<Omit<WebHit, "id">>;

export const PAGE_NOTES: Record<string, string> = {
  javascript: "This page builds itself with scripts, which MindSearch does not run. Open the website to read it.", paywall: "The website marks this page as only for subscribers, so there may be little to read here.",
  little_text: "This page has almost no text.", scan: "This PDF is a scan without text.", clipped: "This page is very long. Only its first part is shown.",
};

/** A date as exact as the source gave it. Nothing is made up. */
export function published(p: string | null | undefined): string {
  if (!p) return "";
  if (/^\d{4}$/.test(p)) return p;
  if (/^\d{4}-\d{2}$/.test(p)) return new Intl.DateTimeFormat(undefined, { month: "short", year: "numeric" }).format(new Date(`${p}-15T00:00:00`));
  const t = Date.parse(p.length === 10 ? `${p}T12:00:00` : p);
  return Number.isNaN(t) ? "" : date(t / 1000);
}
/** The address as people read it: website, then the path. */
export function address(url: string): string {
  try { const u = new URL(url), path = decodeURI(u.pathname).split("/").filter(Boolean); return [u.hostname.replace(/^www\./, ""), ...path].join(" › "); } catch { return url; }
}
export const cleanWeb = (o: WebOptions): WebOptions => Object.fromEntries(Object.entries(o).filter(([k, v]) => v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && !v.length) && !(k === "category" && v === "general") && !(k === "sort" && v === "relevance"))) as WebOptions;
export const webLink = (query: string, o: WebOptions = {}, scope: Scope = "web") => { const w = cleanWeb(o); return `/?${new URLSearchParams({ q: query, ...(scope !== "local" ? { on: scope } : {}), ...(Object.keys(w).length ? { w: JSON.stringify(w) } : {}) })}`; };
export const freshKey = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");

export const useWebStatus = (on = true) => useGet<WebStatus>(["web-status"], on ? "/web/status" : null, { stale: 60_000 }).data;
export const useSavedPages = () => useGet<WebItem[]>(["web-items"], "/web/items", { stale: 60_000 }).data;

/** Everything that can be done with a page from the web. */
export function usePages() {
  const qc = useQueryClient();
  const app = useApp();
  const refresh = () => ["web-items", "collections", "collection", "activity"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
  const body = (p: PageRef) => ({ url: p.url, title: p.title, snippet: p.snippet ?? "", published: p.published ?? null, author: p.author ?? null, category: p.category ?? "general", image: p.image ?? null });
  return {
    refresh, body,
    /** For the links themselves. The desktop app opens the browser from the server side. */
    link: (p: PageRef) => ({ href: p.url, target: "_blank", rel: "noreferrer noopener", onClick: (e: React.MouseEvent) => { e.stopPropagation(); if (app?.mode === "native") e.preventDefault(); api.post("/web/opened", { url: p.url, title: p.title }).catch(app?.mode === "native" ? problem : () => {}); } }),
    copy: async (url: string) => { try { await navigator.clipboard.writeText(url); toast("Address copied"); } catch { problem("The browser did not allow copying"); } },
    save: async (p: PageRef) => { try { const r = await api.post<WebItem>("/web/items", body(p)); refresh(); toast("Page saved", { label: "Saved pages", run: () => goTo("/collections?view=pages") }); return r; } catch (e) { problem(e); } },
    drop: async (id: number) => { try { await api.del(`/web/items/${id}`); refresh(); toast("Removed from your saved pages"); } catch (e) { problem(e); } },
    keepText: async (p: PageRef) => { try { const r = await api.post<WebItem>("/web/items", { ...body(p), copy_text: true }); refresh(); qc.invalidateQueries({ queryKey: ["folders"] }); toast("The text is now in your library and will be searchable in a moment"); return r; } catch (e) { problem(e); } },
    collect: (l: PageRef[]) => useUI.getState().collectPages(l),
    read: (p: PageRef, siblings?: PageRef[], query?: string) => useUI.getState().setReader({ page: p, siblings, query }),
  };
}
