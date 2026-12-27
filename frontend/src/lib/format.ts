import type { Category } from "./types";

export function bytes(n: number | null | undefined): string {
  if (n == null) return "";
  if (n < 1000) return `${n} B`;
  const u = ["kB", "MB", "GB", "TB"];
  let i = -1;
  do { n /= 1000; i++; } while (n >= 999.5 && i < u.length - 1);
  return `${n < 10 ? n.toFixed(1) : Math.round(n)} ${u[i]}`;
}

let zone: string | undefined;
export const setZone = (z: string | undefined) => { zone = z; };
const fmt = (o: Intl.DateTimeFormatOptions, d: Date) => {
  try { return new Intl.DateTimeFormat(undefined, { timeZone: zone, ...o }).format(d); } catch { return new Intl.DateTimeFormat(undefined, o).format(d); }
};
export const date = (t: number | null | undefined) => (t == null ? "" : fmt({ day: "numeric", month: "short", year: "numeric" }, new Date(t * 1000)));
export const time = (t: number) => fmt({ hour: "2-digit", minute: "2-digit" }, new Date(t * 1000));
export const dateTime = (t: number | null | undefined) => (t == null ? "" : `${date(t)}, ${time(t)}`);
export function ago(t: number, now = Date.now() / 1000): string {
  const s = now - t;
  if (s < 45) return "just now";
  const rel = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  if (s < 3600) return rel.format(-Math.round(s / 60), "minute");
  if (s < 86400) return rel.format(-Math.round(s / 3600), "hour");
  if (s < 86400 * 14) return rel.format(-Math.round(s / 86400), "day");
  return date(t);
}
export function duration(s: number): string {
  if (s < 60) return `${Math.max(1, Math.round(s))} s`;
  if (s < 3600) return `${Math.round(s / 60)} min`;
  return `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`;
}
export const count = (n: number, one: string, many = one + "s") => `${n.toLocaleString()} ${n === 1 ? one : many}`;
export const CATEGORY: Record<Category, { one: string; many: string }> = {
  document: { one: "Document", many: "Documents" }, presentation: { one: "Presentation", many: "Presentations" }, spreadsheet: { one: "Spreadsheet", many: "Spreadsheets" }, image: { one: "Image", many: "Images" },
  web: { one: "Web page", many: "Web pages" }, data: { one: "Data file", many: "Data files" }, code: { one: "Code", many: "Code" }, archive: { one: "Archive", many: "Archives" }, other: { one: "Other", many: "Other" },
};
export const CATEGORIES = Object.keys(CATEGORY).filter((c) => c !== "other") as Category[];
/** Where a passage is, in the words that fit the file: page, slide or sheet. */
export function where(p: { page?: number | null; line?: number | null; heading?: string | null; member?: string | null }, file?: { category?: Category; ext?: string }): string {
  const sheet = file?.category === "spreadsheet";
  return [p.member, p.page && !sheet ? `${file?.category === "presentation" ? "slide" : "page"} ${p.page}` : null, p.heading ? (sheet ? `sheet ${p.heading}` : p.heading) : null, p.line && !p.page ? `line ${p.line}` : null].filter(Boolean).join(", ");
}
/** Folder part of a path, for display under a file name. */
export const parent = (rel: string) => rel.split(/[\\/]/).slice(0, -1).join(" / ");
