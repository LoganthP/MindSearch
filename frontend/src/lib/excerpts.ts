import { useEffect, useState } from "react";
import { api } from "./api";

export interface Excerpt { kind: string; heading: string | null; text: string }
const known = new Map<number, Excerpt | null>();
const waiting = new Map<number, ((x: Excerpt | null) => void)[]>();
let timer: ReturnType<typeof setTimeout> | undefined;

/** Many small pictures appear at once, so their requests travel together. */
function flush() {
  timer = undefined;
  const ids = [...waiting.keys()].slice(0, 150), subs = ids.map((i) => waiting.get(i)!);
  ids.forEach((i) => waiting.delete(i));
  if (waiting.size) timer = setTimeout(flush, 10);
  api.get<Record<string, Excerpt | null>>(`/files/excerpts?ids=${ids.join(",")}`).then((r) => ids.forEach((id, k) => { const x = r[id] ?? null; known.set(id, x); subs[k].forEach((f) => f(x)); }), () => subs.flat().forEach((f) => f(null)));
}
export const forgetExcerpts = () => known.clear();

export function useExcerpt(id: number): Excerpt | null | undefined {
  const [x, set] = useState<Excerpt | null | undefined>(known.get(id));
  useEffect(() => {
    if (known.has(id)) { set(known.get(id)); return; }
    let live = true;
    waiting.set(id, [...(waiting.get(id) ?? []), (v) => live && set(v)]);
    timer ??= setTimeout(flush, 16);
    return () => { live = false; };
  }, [id]);
  return x;
}
