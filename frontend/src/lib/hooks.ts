import { keepPreviousData, useQuery, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { forgetExcerpts } from "./excerpts";
import { problem, goTo, scopeQuery, useUI } from "./store";
import type { AppInfo, IndexStatus, Settings, Stats } from "./types";

export const useApp = () => useQuery({ queryKey: ["app"], queryFn: () => api.get<AppInfo>("/app"), staleTime: Infinity }).data;
export const useStats = () => useQuery({ queryKey: ["stats"], queryFn: () => api.get<Stats>("/stats") }).data;
export const useSettings = () => useQuery({ queryKey: ["settings"], queryFn: () => api.get<Settings>("/settings"), staleTime: Infinity }).data;
// Settings writes share a single queue across routes. Only the last response
// can replace the optimistic view, even if a previous component unmounted.
let pendingSettings = Promise.resolve();
let revision = 0;
export function useSaveSettings() {
  const qc = useQueryClient();
  return useCallback((patch: Partial<Settings>) => {
    const id = ++revision;
    qc.setQueryData<Settings>(["settings"], old => old && { ...old, ...patch });
    const write = pendingSettings.then(async () => {
      try {
        const data = await api.patch<Settings>("/settings", patch);
        if (revision === id) qc.setQueryData(["settings"], data);
        return true;
      } catch (e) {
        if (revision === id) await qc.invalidateQueries({queryKey:["settings"]});
        problem(e);
        return false;
      }
    });
    pendingSettings = write.then(()=>undefined,()=>undefined);
    return write;
  }, [qc]);
}
export const useIndex = () => useQuery({ queryKey: ["index"], queryFn: () => api.get<IndexStatus>("/index"), staleTime: Infinity }).data;
export const useGet = <T,>(key: QueryKey, path: string | null, opts: { keep?: boolean; stale?: number } = {}) =>
  useQuery({ queryKey: key, queryFn: ({ signal }) => api.get<T>(path!, signal), enabled: path !== null, placeholderData: opts.keep ? (keepPreviousData as any) : undefined, staleTime: opts.stale });

/** Keep the page in step with the server: progress, library and model changes. */
export function useLiveEvents() {
  const qc = useQueryClient();
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const es = new EventSource("/api/events");
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = (...keys: string[]) => keys.forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
    es.addEventListener("index", (e) => {
      const s: IndexStatus = JSON.parse((e as MessageEvent).data);
      qc.setQueryData(["index"], s);
      // While files are flowing in, refresh the visible counts now and then.
      if (s.state === "working" && !timer) timer = setTimeout(() => { timer = undefined; refresh("stats", "folders", "strip"); }, 2500);
    });
    es.addEventListener("library", (e) => {
      const d = JSON.parse((e as MessageEvent).data);
      if (d.reason === "suggestions") return refresh("suggestions");
      if (d.reason === "graph") return refresh("graph", "graph-node", "entities", "feed");
      if (d.reason === "conversation") return refresh("conversations", "history");
      if (d.reason === "activity") return refresh("activity");
      if (d.reason === "alert") { refresh("alerts", "activity"); return void useUI.getState().toast(`${d.new} new ${d.new === 1 ? "page" : "pages"} about “${d.query}”`, "info", { label: "Show", run: () => goTo("/collections?view=topics") }); }
      forgetExcerpts();
      refresh("private-files", "stats", "folders", "jobs", "errors", "strip", "recent", "activity", "index-files", "timeline", "collections", "search", "sky", "clusters", "feed", "history");
    });
    es.addEventListener("models", () => refresh("models", "stats", "search"));
    es.onopen = () => setOnline((was) => { if (!was) qc.invalidateQueries(); return true; });
    es.onerror = () => setOnline(false);
    return () => { es.close(); clearTimeout(timer); };
  }, [qc]);
  return online;
}

export function useDebounced<T>(value: T, ms: number): T {
  const [v, set] = useState(value);
  useEffect(() => { const t = setTimeout(() => set(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

/** Like useGet, but limited to the workspace focus when there is one. */
export function useScoped<T>(key: QueryKey, path: string | null, opts: { keep?: boolean; stale?: number } = {}) {
  const focus = useUI((s) => s.focus);
  return useGet<T>([...key, focus?.kind, focus?.id], path && path + scopeQuery(focus, path.includes("?") ? "&" : "?"), opts);
}
/** Names the open item in the breadcrumbs while the page shows it. */
export function useCrumb(name: string | null | undefined) {
  const set = useUI((s) => s.setCrumb);
  useEffect(() => { set(name ?? null); return () => set(null); }, [name, set]);
}

/** Element size, for canvases and virtual lists. */
export function useSize<E extends HTMLElement>() {
  const [size, set] = useState({ width: 0, height: 0 });
  // A callback, because the element may only appear once its data has arrived.
  const node = useRef<E | null>(null);
  const ref = useCallback((el: E | null) => {
    node.current = el;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => set({ width: e.contentRect.width, height: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size, node] as const;
}

export function useThemeVersion() {
  const [n, set] = useState(0);
  useEffect(() => { const f = () => set((x) => x + 1); window.addEventListener("ms-theme", f); return () => window.removeEventListener("ms-theme", f); }, []);
  return n;
}
export const cssVar = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
