import { useEffect, useMemo, useRef, useState } from "react";
import { date } from "@/lib/format";
import { cssVar, useGet, useSize, useThemeVersion } from "@/lib/hooks";
import type { Category } from "@/lib/types";

interface StripData { categories: Category[]; files: [number, number, number][]; total: number }

/** The memory strip: every indexed file as one tick, oldest on the left.
 *
 *  Height follows how many files share that moment. While you search, ticks of
 *  matching files light up, so you can see where in time your answers are. */
export function Strip({ matched, height = 64, onPick, searching }: { matched?: number[] | null; height?: number; onPick?: (id: number) => void; searching?: boolean }) {
  const { data } = useGet<StripData>(["strip"], "/library/strip", { keep: true });
  const [ref, { width }] = useSize<HTMLDivElement>();
  const canvas = useRef<HTMLCanvasElement>(null);
  const theme = useThemeVersion();
  const [hover, setHover] = useState<{ i: number; x: number } | null>(null);
  const lit = useMemo(() => (matched ? new Map(matched.map((id, rank) => [id, rank])) : null), [matched]);
  const glow = useRef(new Map<number, number>()); // eased brightness per tick

  const ticks = useMemo(() => {
    const files = data?.files ?? [];
    if (!files.length || !width) return [];
    // Position by order, nudged by time, so busy weeks spread out but gaps stay visible.
    const t0 = files[0][1], t1 = files[files.length - 1][1] || t0 + 1;
    const near = files.map((f, i) => {
      const window = 86400 * 6;
      let n = 0;
      for (let k = i; k >= 0 && f[1] - files[k][1] < window && n < 14; k--) n++;
      for (let k = i + 1; k < files.length && files[k][1] - f[1] < window && n < 14; k++) n++;
      return n;
    });
    return files.map((f, i) => ({
      id: f[0], at: f[1], cat: data!.categories[f[2]],
      x: 2 + (width - 4) * (0.72 * (i / Math.max(files.length - 1, 1)) + 0.28 * ((f[1] - t0) / Math.max(t1 - t0, 1))),
      h: 0.26 + 0.5 * Math.min(near[i] / 14, 1) + 0.24 * (((f[0] * 7919) % 97) / 97),
    }));
  }, [data, width]);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !width) return;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    c.width = Math.round(width * dpr);
    c.height = Math.round(height * dpr);
    const g = c.getContext("2d");
    if (!g) return;
    const base = cssVar("--ink-3");
    const colour: Record<string, string> = {};
    data?.categories.forEach((k) => { colour[k] = cssVar(`--c-${k}`); });
    const cyan = cssVar("--cyan");
    const w = Math.max(1.25, Math.min(3, (width / Math.max(ticks.length, 1)) * 0.42));
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf = 0;
    const draw = () => {
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, width, height);
      let moving = false;
      const mid = height / 2;
      for (let i = 0; i < ticks.length; i++) {
        const t = ticks[i];
        const goal = lit ? (lit.has(t.id) ? 1 : 0) : 0.5;
        let v = glow.current.get(t.id) ?? (still ? goal : 0.5);
        if (Math.abs(goal - v) > 0.01 && !still) { v += (goal - v) * 0.2; moving = true; } else v = goal;
        glow.current.set(t.id, v);
        const on = lit?.has(t.id);
        const h = height * t.h * (0.62 + 0.38 * v) * (on ? 1.12 : 1);
        g.globalAlpha = lit ? 0.2 + 0.8 * v : hover?.i === i ? 1 : 0.62;
        g.fillStyle = on ? (lit!.get(t.id)! < 3 ? cyan : colour[t.cat]) : lit ? base : colour[t.cat];
        g.beginPath();
        const wide = on ? w + 1 : hover?.i === i ? w + 1.5 : w;
        g.roundRect(t.x - wide / 2, mid - Math.min(h, height - 2) / 2, wide, Math.min(h, height - 2), wide / 2);
        g.fill();
      }
      if (moving) raf = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [ticks, width, height, lit, theme, hover, data]);

  const nearest = (clientX: number) => {
    const r = canvas.current!.getBoundingClientRect();
    const x = clientX - r.left;
    let best = -1, d = 10;
    ticks.forEach((t, i) => { const k = Math.abs(t.x - x) - (lit?.has(t.id) ? 4 : 0); if (k < d) { d = k; best = i; } });
    return best;
  };
  const h = hover && ticks[hover.i];
  if (data && !data.files.length) return null;
  return (
    <div ref={ref} className="relative w-full select-none" style={{ height }}>
      <canvas ref={canvas} role="img" aria-label={data ? `${data.total} files from ${date(data.files[0][1])} to ${date(data.files[data.files.length - 1][1])}${matched ? `, ${matched.length} matching` : ""}` : "Library"}
        className={`h-full w-full ${onPick ? "cursor-pointer" : ""} ${searching ? "opacity-70" : ""} transition-opacity`} style={{ height }}
        onPointerMove={(e) => { const i = nearest(e.clientX); setHover(i < 0 ? null : { i, x: ticks[i].x }); }} onPointerLeave={() => setHover(null)} onClick={(e) => { const i = nearest(e.clientX); if (i >= 0) onPick?.(ticks[i].id); }} />
      {h && <HoverCard id={h.id} at={h.at} x={hover!.x} width={width} top={height} />}
    </div>
  );
}

function HoverCard({ id, at, x, width, top }: { id: number; at: number; x: number; width: number; top: number }) {
  const { data } = useGet<{ name: string; category: Category }>(["file-name", id], `/files/${id}`, { stale: 60_000 });
  return (
    <div className="pointer-events-none absolute z-20 max-w-[260px] rounded-lg bg-ink px-2.5 py-1.5 text-xs text-bg shadow-pop" style={{ left: Math.min(Math.max(x, 80), width - 80), top: top + 4, transform: "translateX(-50%)" }}>
      <div className="truncate font-medium">{data?.name ?? "…"}</div><div className="opacity-75">{date(at)}</div>
    </div>
  );
}
