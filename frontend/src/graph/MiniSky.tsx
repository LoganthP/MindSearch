import { useEffect, useMemo, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { Strip } from "@/components/Strip";
import { Spinner } from "@/components/ui";
import { thumb } from "@/lib/api";
import { useGet, useThemeVersion } from "@/lib/hooks";
import { isStill, useUI } from "@/lib/store";
import type { SkyData } from "@/lib/types";
import { hasWebGL, Space } from "./space";
import { palette } from "./View3D";

/** A small, live constellation: the same scene as the full page. */
export default function MiniSky({ className = "" }: { className?: string }) {
  const { data } = useGet<SkyData>(["sky"], "/discover/constellation", { keep: true });
  const box = useRef<HTMLDivElement>(null);
  const space = useRef<Space | null>(null);
  const theme = useThemeVersion();
  const colors = useMemo(palette, [theme]);
  const can = useMemo(hasWebGL, []);
  const go = useNavigate();
  const open = useUI((s) => s.openPreview);
  const act = useRef({ go, open }); act.current = { go, open };
  const ready = !!data?.points.length;
  const colorsRef = useRef(colors);
  colorsRef.current = colors;
  useEffect(() => {
    if (!can || !ready) return;
    const c = colorsRef.current;
    const clouds = data!.groups.map((g) => ({ id: g.id, name: g.name, ids: g.files }));
    const look = { selected: new Set<number>(), near: new Set<number>(), hover: null as number | null, hidden: new Set<number>(), hiddenTies: new Set<number>(), trail: null, only: false, clouds };
    const s = new Space(box.current!, { pick: (id) => { if (id !== null) act.current.open({ fileId: id }); }, open: (id) => act.current.go(`/constellation?file=${id}`), hover: (h) => { look.hover = h; s.setLook({ ...look }); }, cloud: (cl) => s.goTo(cl.ids), lost: () => {} }, { fixed: true });
    s.still = isStill();
    s.setColors(c, document.documentElement.dataset.theme === "dark");
    s.setData(data!.points.map((p) => ({ id: p.file_id, kind: p.category === "image" ? "image" : "document", label: p.name, r: p.category === "image" ? 3.4 : 2.2, weight: 0, group: -1, thumb: p.category === "image" ? thumb(p.file_id) : undefined, color: c[`--c-${p.category}`] || c["--ink-3"] })), data!.links.map(([a, b], i) => ({ id: i, a, b, kind: "SIMILAR_TO", strong: true })), { at: new Map(data!.points.map((p) => [p.file_id, p.at])) });
    s.setLook(look);
    space.current = s;
    return () => { s.dispose(); space.current = null; };
  }, [data, can, ready]);
  useEffect(() => {
    if (!space.current || !data?.points.length) return;
    space.current.setColors(colors, document.documentElement.dataset.theme === "dark");
    space.current.recolor(data.points.map((p) => ({ id: p.file_id, kind: p.category === "image" ? "image" : "document", label: p.name, r: p.category === "image" ? 3.4 : 2.2, weight: 0, group: -1, thumb: p.category === "image" ? thumb(p.file_id) : undefined, color: colors[`--c-${p.category}`] || colors["--ink-3"] })));
  }, [colors, data]);
  if (data && !ready) return <div className={`grid place-items-center ${className}`}><p className="muted text-[12.5px]">Files appear here once they are understood by a model.</p></div>;
  if (!can) return <div className={`grid items-center px-3 ${className}`}><Strip height={90} onPick={(id) => open({ fileId: id })} /></div>;
  return <div ref={box} role="img" aria-label="Small constellation of your files" className={`relative overflow-hidden ${className}`} style={{ background: "var(--space)" }}>{!data && <span className="absolute inset-0 grid place-items-center"><Spinner /></span>}</div>;
}
