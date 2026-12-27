import { create } from "zustand";
import type { Passage } from "./types";
import type { PageRef, Scope } from "./web";

export type PreviewTarget = { fileId: number; query?: string; passage?: Pick<Passage, "chunk_id" | "page" | "line"> & { text?: string }; tab?: "preview" | "matches" | "details" | "history"; siblings?: number[] };
export type Toast = { id: number; text: string; kind: "info" | "error"; action?: { label: string; run: () => void } };
/** The part of the library everything is limited to: Workspace Focus. */
export type Focus = { kind: "collection" | "folder" | "project" | "topic"; id: number; name: string };
export type Theme = "system" | "light" | "dark";

interface UI {
  preview: PreviewTarget | null;
  wide: boolean;
  palette: boolean;
  shortcuts: boolean;
  toasts: Toast[];
  picked: number[]; // files chosen for a group action, shared across pages
  dragging: number; // files being dragged right now
  focus: Focus | null;
  setFocus: (f: Focus | null) => void;
  crumb: string | null; // the item open on the current page
  setCrumb: (c: string | null) => void;
  quick: { fileId: number; siblings: number[] } | null; // quick look
  setQuick: (q: { fileId: number; siblings: number[] } | null) => void;
  collecting: number[] | null; // files waiting for "add to collection"
  reader: { page: PageRef; siblings?: PageRef[]; query?: string } | null; // a web page being read here
  setReader: (r: UI["reader"]) => void;
  collectingPages: PageRef[] | null;
  collectPages: (l: PageRef[] | null) => void;
  scope: Scope | null; // where the start page searches, until a search is made
  setScope: (s: Scope) => void;
  last: { search: string; ask: string }; // what to come back to
  setLast: (l: Partial<UI["last"]>) => void;
  openPreview: (t: PreviewTarget) => void;
  closePreview: () => void;
  setWide: (w: boolean) => void;
  setPalette: (o: boolean) => void;
  setShortcuts: (o: boolean) => void;
  toast: (text: string, kind?: Toast["kind"], action?: Toast["action"]) => void;
  dropToast: (id: number) => void;
  togglePicked: (id: number) => void;
  clearPicked: () => void;
  collect: (ids: number[] | null) => void;
}

export function remembered<T>(key: string): T | null { try { return JSON.parse(localStorage.getItem(key) ?? "null"); } catch { return null; } }
export function remember(key: string, value: unknown) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private window */ } }

const KEY = { collection: "collection_id", folder: "folder_id", project: "node_id", topic: "node_id" } as const;
/** The focus as the API understands it, in a body or in an address. */
export const scopeOf = (f: Focus | null) => (f ? { [KEY[f.kind]]: f.id } as { collection_id?: number; folder_id?: number; node_id?: number } : null);
export const scopeQuery = (f: Focus | null, first = "&") => (f ? `${first}${KEY[f.kind]}=${f.id}` : "");
export const withinOf = (f: Focus | null) => (f ? { within: { ...scopeOf(f), kind: f.kind, name: f.name } } : {});

/** The focus an earlier search was made in. */
export const focusFrom = (w?: { collection_id?: number; folder_id?: number; node_id?: number; kind?: string; name?: string } | null): Focus | null => { const id = w?.collection_id ?? w?.folder_id ?? w?.node_id; return id && w?.kind ? { kind: w.kind as Focus["kind"], id, name: w.name ?? "" } : null; };

let nextToast = 1;
export const useUI = create<UI>((set, get) => ({
  preview: null, wide: false, palette: false, shortcuts: false, toasts: [], picked: [], collecting: null, crumb: null, quick: null, dragging: 0, focus: remembered<Focus>("ms-focus"),
  setFocus: (focus) => { remember("ms-focus", focus); set({ focus, picked: [] }); },
  setCrumb: (crumb) => set({ crumb }),
  setQuick: (quick) => set({ quick }),
  reader: null, collectingPages: null, scope: null, last: { search: "", ask: "" },
  setReader: (reader) => set(reader ? { reader, preview: null, wide: false } : { reader }),
  collectPages: (collectingPages) => set({ collectingPages }),
  setScope: (scope) => set({ scope }),
  setLast: (l) => set({ last: { ...get().last, ...l } }),
  openPreview: (preview) => set({ preview, reader: null }),
  closePreview: () => set({ preview: null, reader: null, wide: false }),
  setWide: (wide) => set({ wide }),
  setPalette: (palette) => set({ palette }),
  setShortcuts: (shortcuts) => set({ shortcuts }),
  toast: (text, kind = "info", action) => {
    const id = nextToast++;
    set({ toasts: [...get().toasts.slice(-3), { id, text, kind, action }] });
    setTimeout(() => get().dropToast(id), kind === "error" ? 8000 : 4500);
  },
  dropToast: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
  togglePicked: (id) => set({ picked: get().picked.includes(id) ? get().picked.filter((x) => x !== id) : [...get().picked, id] }),
  clearPicked: () => set({ picked: [] }),
  collect: (collecting) => set({ collecting }),
}));

export const toast = (text: string, action?: Toast["action"]) => useUI.getState().toast(text, "info", action);
export const problem = (e: unknown) => useUI.getState().toast(e instanceof Error ? e.message : String(e), "error");

export function applyLook(s: { density?: string; motion?: string }) {
  const d = document.documentElement.dataset;
  d.density = s.density ?? "compact";
  if (s.motion === "reduced") d.motion = "reduced"; else delete d.motion;
}
/** True when movement should be left out, by the system or by choice. */
export const isStill = () => matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion === "reduced";

export function applyTheme(t: Theme) {
  try { localStorage.setItem("ms-theme", t); } catch { /* private window */ }
  const dark = t === "dark" || (t === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  const resolved = dark ? "dark" : "light";
  document.documentElement.style.colorScheme = resolved;
  if (document.documentElement.dataset.theme === resolved) return;
  document.documentElement.dataset.theme = resolved;
  window.dispatchEvent(new Event("ms-theme"));
}

/** Go to a page from outside a component, such as the button in a message. */
export const goTo = (path: string) => window.dispatchEvent(new CustomEvent("ms-go", { detail: path }));
