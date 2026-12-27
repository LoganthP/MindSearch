import Graph from "graphology";
import louvain from "graphology-communities-louvain";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GEdge, GNode, GraphData } from "@/lib/types";
import { size2d, type EdgeAttrs, type GroupBy, type NodeAttrs } from "./meta";

export type G = Graph<NodeAttrs, EdgeAttrs>;
export interface Model { g: G; version: number; fresh: number; groups: (by: GroupBy) => { id: number; name: string; ids: number[] }[] }

/** Adds what is new, keeps what is there. New items start beside `around`. */
export function absorb(g: G, d: { nodes: GNode[]; edges: GEdge[] }, around?: string): number {
  const c = around && g.hasNode(around) ? g.getNodeAttributes(around) : { x: 0, y: 0 };
  let added = 0;
  d.nodes.forEach((n, i) => {
    const id = String(n.id);
    const attrs = { label: n.name, size: size2d(n), kind: n.type, fileId: n.file_id, category: n.category, degree: n.degree };
    if (g.hasNode(id)) g.mergeNodeAttributes(id, attrs);
    else { const a = i * 2.399, r = around ? 6 + Math.sqrt(i) * 3 : 100; g.addNode(id, { ...attrs, x: c.x + Math.cos(a) * r, y: c.y + Math.sin(a) * r }); added++; }
  });
  d.edges.forEach((e) => { const k = String(e.id); if (!g.hasEdge(k) && g.hasNode(String(e.source)) && g.hasNode(String(e.target))) g.addDirectedEdgeWithKey(k, String(e.source), String(e.target), { kind: e.type, label: e.label, score: e.score, size: e.type === "SIMILAR_TO" || e.type === "LOOKS_LIKE" ? 1.6 : 0.9 }); });
  regroup(g);
  return added;
}

/** Topic clusters from how items are connected; project groups from where files live. */
export function regroup(g: G) {
  if (g.order > 2 && g.size) louvain.assign(g, { nodeCommunityAttribute: "community", getEdgeWeight: null, rng: seeded() });
  const home = new Map<string, number>();
  g.forEachEdge((_, a, src, dst) => { if (a.kind === "BELONGS_TO") { home.set(src, Number(dst)); home.set(dst, Number(dst)); } });
  g.forEachNode((n) => {
    let p = home.get(n);
    if (p === undefined) { // topics and people sit with the project most of their files belong to
      const votes = new Map<number, number>();
      g.forEachNeighbor(n, (o) => { const h = home.get(o); if (h !== undefined) votes.set(h, (votes.get(h) ?? 0) + 1); });
      p = [...votes].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0];
    }
    g.setNodeAttribute(n, "project", p ?? -1);
  });
}
function seeded() { let s = 42; return () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648); }

export function groupsOf(g: G, by: GroupBy): { id: number; name: string; ids: number[] }[] {
  if (by === "none") return [];
  const out = new Map<number, string[]>();
  g.forEachNode((n, a) => { const k = by === "projects" ? a.project ?? -1 : a.community ?? -1; if (k >= 0) out.set(k, [...(out.get(k) ?? []), n]); });
  return [...out].filter(([, l]) => l.length >= 3).map(([id, l]) => {
    // A cluster is called after its best connected topic, or failing that anything well connected.
    const rank = (n: string) => g.degree(n) * ({ topic: 3, project: 2.2, concept: 1.6, technology: 1.6, document: 0.25, image: 0.1 }[g.getNodeAttribute(n, "kind") as string] ?? 1);
    const best = by === "projects" ? String(id) : [...l].sort((a, b) => rank(b) - rank(a))[0];
    return { id, name: g.hasNode(best) ? g.getNodeAttribute(best, "label") : "Other", ids: l.map(Number) };
  }).sort((a, b) => b.ids.length - a.ids.length);
}

export function useGraphModel(data: GraphData | undefined) {
  const ref = useRef<G>(null!);
  ref.current ??= new Graph<NodeAttrs, EdgeAttrs>({ multi: true, type: "directed" });
  const [state, set] = useState({ version: 0, fresh: 0 });
  // The loaded data replaces the graph; what stays keeps its place.
  useEffect(() => {
    if (!data) return;
    const g = ref.current, keep = new Set(data.nodes.map((n) => String(n.id)));
    g.forEachNode((n) => { if (!keep.has(n)) g.dropNode(n); });
    g.clearEdges();
    const fresh = absorb(g, data);
    set((s) => ({ version: s.version + 1, fresh }));
  }, [data]);
  const add = useCallback((d: GraphData, around?: number) => { const n = absorb(ref.current, d, around === undefined ? undefined : String(around)); set((s) => ({ version: s.version + 1, fresh: n })); return n; }, []);
  const fold = useCallback((id: number) => {
    const g = ref.current, me = String(id);
    if (!g.hasNode(me)) return 0;
    const leaves = g.neighbors(me).filter((n) => g.neighbors(n).length === 1);
    leaves.forEach((n) => g.dropNode(n));
    if (leaves.length) { regroup(g); set((s) => ({ version: s.version + 1, fresh: 0 })); }
    return leaves.length;
  }, []);
  const model = useMemo<Model>(() => ({ g: ref.current, ...state, groups: (by) => groupsOf(ref.current, by) }), [state]);
  return { model, add, fold };
}
