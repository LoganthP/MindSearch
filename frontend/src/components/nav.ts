import { HardDrive, Activity, FolderSync, GalleryHorizontalEnd, Images, Library, MessageCircleQuestion, Orbit, Search, Settings, Telescope, Waypoints, type LucideIcon } from "lucide-react";

export interface Place { to: string; label: string; short?: string; icon: LucideIcon; key?: string }
/** Everything there is, in the order people meet it. */
export const PLACES: { group: string; items: Place[] }[] = [
  { group: "Find", items: [{ to: "/", label: "Search", icon: Search, key: "S" }, { to: "/ask", label: "Ask", short: "Ask", icon: MessageCircleQuestion, key: "A" }, { to: "/visual", label: "Visual search", short: "Visual", icon: Images, key: "V" }] },
  { group: "Discover", items: [{ to: "/explore", label: "Explore", icon: Telescope, key: "E" }, { to: "/graph", label: "Knowledge graph", short: "Graph", icon: Waypoints, key: "K" }, { to: "/constellation", label: "Constellation", icon: Orbit, key: "C" }, { to: "/timeline", label: "Timeline", icon: GalleryHorizontalEnd, key: "T" }] },
  { group: "Library", items: [{ to: "/library", label: "My Library", icon: HardDrive }, { to: "/collections", label: "Collections", icon: Library, key: "L" }, { to: "/indexing", label: "Indexing", icon: FolderSync, key: "I" }, { to: "/activity", label: "Activity", icon: Activity, key: "H" }] },
];
export const SETTINGS: Place = { to: "/settings", label: "Settings", icon: Settings };
export const isAt = (to: string, path: string) => (to === "/" ? path === "/" : path === to || path.startsWith(`${to}/`));
export function placeOf(path: string): { group: string; place: Place } {
  for (const g of PLACES) for (const p of g.items) if (isAt(p.to, path)) return { group: g.group, place: p };
  return isAt("/settings", path) ? { group: "MindSearch", place: SETTINGS } : { group: "Find", place: PLACES[0].items[0] };
}
