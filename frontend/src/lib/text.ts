/** Offsets from the server count characters; JavaScript counts UTF-16 units.
 *  They differ once an emoji or a rare script appears. */
export function pieces(text: string, spans: [number, number][]): { text: string; hit: boolean }[] {
  const wide = /[\ud800-\udbff]/.test(text);
  const chars = wide ? Array.from(text) : null;
  const cut = (a: number, b?: number) => (chars ? chars.slice(a, b).join("") : text.slice(a, b));
  const out: { text: string; hit: boolean }[] = [];
  let at = 0;
  for (const [a, b] of spans) {
    if (a > at) out.push({ text: cut(at, a), hit: false });
    if (b > a) out.push({ text: cut(a, b), hit: true });
    at = Math.max(at, b);
  }
  const rest = cut(at);
  if (rest) out.push({ text: rest, hit: false });
  return out;
}

const STOP = new Set("a about all an and any are as at be by can did do does for from had has have how i in into is it its me my no not of on or our that the their them there these they this to was we were what when where which who will with you your find show".split(" "));

export function queryWords(q: string): string[] {
  return [...new Set((q.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length > 1 && !STOP.has(w)))];
}

/** Same light stemming the server uses for highlights. */
export function stem(w: string): string {
  w = w.toLowerCase();
  for (const s of ["ations", "ation", "ings", "ing", "ies", "ied", "ers", "ed", "es", "er", "ly", "s"]) if (w.endsWith(s) && w.length - s.length >= 3) return w.slice(0, -s.length);
  return /[ey]$/.test(w) && w.length > 3 ? w.slice(0, -1) : w;
}

export function wordSpans(text: string, words: string[]): [number, number][] {
  if (!words.length) return [];
  const stems = new Set(words.map(stem));
  const out: [number, number][] = [];
  for (const m of text.matchAll(/[\p{L}\p{N}]+/gu)) if (stems.has(stem(m[0]))) out.push([m.index, m.index + m[0].length]);
  return out;
}

export function literalSpans(text: string, needle: string): [number, number][] {
  const n = needle.trim().toLowerCase();
  if (!n) return [];
  const low = text.toLowerCase();
  const out: [number, number][] = [];
  for (let i = low.indexOf(n); i >= 0; i = low.indexOf(n, i + n.length)) out.push([i, i + n.length]);
  return out;
}
