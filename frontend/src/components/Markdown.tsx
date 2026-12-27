import { Fragment, type ReactNode } from "react";
import { pieces } from "@/lib/text";

/** Small Markdown renderer. It builds React elements, never HTML, and shows
 *  link addresses as text, so nothing in a file or an answer can run code or
 *  contact a server. */
export function Markdown({ text, cite, spans, lineBase = 1 }: { text: string; cite?: (n: number, key: string) => ReactNode; spans?: (t: string) => [number, number][]; lineBase?: number }) {
  const lines = text.split("\n");
  const out: ReactNode[] = [];
  let i = 0;
  const inline = (t: string, key: string): ReactNode[] => {
    const res: ReactNode[] = [];
    const rx = /`([^`]+)`|\*\*([^*]+)\*\*|\*([^*\s][^*]*)\*|!?\[([^\]]+)\]\(([^)\s]+)\)|\[(\d{1,2})\]/g;
    let at = 0;
    let k = 0;
    const plain = (s: string) => { if (s) res.push(spans ? <Fragment key={`${key}-${k++}`}>{pieces(s, spans(s)).map((p, n) => (p.hit ? <mark key={n}>{p.text}</mark> : p.text))}</Fragment> : s); };
    for (const m of t.matchAll(rx)) {
      plain(t.slice(at, m.index));
      const id = `${key}-${k++}`;
      if (m[1]) res.push(<code key={id}>{m[1]}</code>);
      else if (m[2]) res.push(<strong key={id}>{inline(m[2], id)}</strong>);
      else if (m[3]) res.push(<em key={id}>{inline(m[3], id)}</em>);
      else if (m[4]) res.push(<span key={id} title={m[5]}>{m[4]}</span>);
      else if (m[6]) res.push(cite ? cite(Number(m[6]), id) : m[0]);
      at = m.index + m[0].length;
    }
    plain(t.slice(at));
    return res;
  };
  while (i < lines.length) {
    const start = i, line = lines[i], key = `b${i}`, ln = lineBase + i;
    if (!line.trim()) { i++; continue; }
    const fence = line.match(/^\s*```/);
    if (fence) {
      i++;
      const body: string[] = [];
      while (i < lines.length && !/^\s*```/.test(lines[i])) body.push(lines[i++]);
      i++;
      out.push(<pre key={key} data-line={ln}><code>{body.join("\n")}</code></pre>);
      continue;
    }
    const h = line.match(/^(#{1,6})\s+(.*)/);
    if (h) { const T = `h${Math.min(h[1].length, 3)}` as "h1"; out.push(<T key={key} data-line={ln}>{inline(h[2], key)}</T>); i++; continue; }
    if (/^\s*([-*•]|\d+[.)])\s+/.test(line)) {
      const ordered = /^\s*\d/.test(line);
      const items: { t: string; ln: number }[] = [];
      while (i < lines.length && (/^\s*([-*•]|\d+[.)])\s+/.test(lines[i]) || (/^\s{2,}\S/.test(lines[i]) && items.length))) {
        if (/^\s*([-*•]|\d+[.)])\s+/.test(lines[i])) items.push({ t: lines[i].replace(/^\s*([-*•]|\d+[.)])\s+/, ""), ln: lineBase + i });
        else items[items.length - 1].t += "\n" + lines[i].trim();
        i++;
      }
      const L = ordered ? "ol" : "ul";
      out.push(<L key={key} data-line={ln}>{items.map((it, n) => <li key={n} data-line={it.ln}>{it.t.split("\n").map((p, q) => <Fragment key={q}>{q > 0 && <br />}{inline(p, `${key}-${n}-${q}`)}</Fragment>)}</li>)}</L>);
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|\s*```|\s*([-*•]|\d+[.)])\s+)/.test(lines[i])) para.push(lines[i++]);
    if (i === start) para.push(lines[i++]);
    out.push(<p key={key} data-line={ln}>{inline(para.join(" "), key)}</p>);
  }
  return <div className="prose-doc">{out}</div>;
}
