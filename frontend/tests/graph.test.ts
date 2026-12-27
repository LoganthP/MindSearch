import Graph from "graphology";
import { describe, expect, it } from "vitest";
import type { EdgeAttrs, NodeAttrs } from "@/graph/meta";
import { absorb, groupsOf } from "@/graph/model";
import { focusFrom, scopeOf, scopeQuery, withinOf } from "@/lib/store";
import { searchLink } from "@/pages/SearchPage";
import type { GEdge, GNode } from "@/lib/types";

const n = (id: number, type: string, name = `${type} ${id}`): GNode => ({ id, type, name, file_id: type === "document" ? id : null, degree: 1, category: type === "document" ? "document" : null });
const e = (id: number, source: number, target: number, type = "DISCUSSES"): GEdge => ({ id, source, target, type, label: type, score: null, mentions: null });
const make = () => new Graph<NodeAttrs, EdgeAttrs>({ multi: true, type: "directed" });

describe("graph model", () => {
  const nodes = [n(1, "document"), n(2, "document"), n(3, "document"), n(4, "topic", "Bees"), n(5, "document"), n(6, "document"), n(7, "document"), n(8, "topic", "Radar"), n(9, "project", "Field"), n(10, "project", "Lab")];
  const edges = [e(1, 1, 4), e(2, 2, 4), e(3, 3, 4), e(4, 5, 8), e(5, 6, 8), e(6, 7, 8), e(7, 1, 9, "BELONGS_TO"), e(8, 2, 9, "BELONGS_TO"), e(9, 3, 9, "BELONGS_TO"), e(10, 5, 10, "BELONGS_TO"), e(11, 6, 10, "BELONGS_TO"), e(12, 7, 10, "BELONGS_TO")];
  it("adds only what is new and never invents a connection", () => {
    const g = make();
    expect(absorb(g, { nodes, edges })).toBe(10);
    g.setNodeAttribute("1", "x", 123);
    expect(absorb(g, { nodes, edges })).toBe(0);
    expect(g.getNodeAttribute("1", "x")).toBe(123); // stays where it was put
    expect(g.size).toBe(edges.length);
    absorb(g, { nodes: [n(11, "topic")], edges: [e(20, 11, 999)] });
    expect(g.hasEdge("20")).toBe(false); // its other end is not here
  });
  it("groups by project and by topic", () => {
    const g = make();
    absorb(g, { nodes, edges });
    const p = groupsOf(g, "projects");
    expect(p.map((x) => x.name).sort()).toEqual(["Field", "Lab"]);
    expect(p.find((x) => x.name === "Field")!.ids.sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 9]); // the topic goes with its files
    const t = groupsOf(g, "topics");
    expect(t.length).toBe(2);
    expect(groupsOf(g, "none")).toEqual([]);
    const again = make();
    absorb(again, { nodes, edges });
    expect(groupsOf(again, "topics")).toEqual(t); // the same graph always groups the same way
  });
});

describe("workspace focus", () => {
  const f = { kind: "project" as const, id: 7, name: "Field" };
  it("speaks the API's language", () => {
    expect(scopeOf(f)).toEqual({ node_id: 7 });
    expect(scopeQuery(f)).toBe("&node_id=7");
    expect(scopeQuery(null)).toBe("");
    expect(focusFrom((withinOf(f) as any).within)).toEqual(f);
    expect(focusFrom(null)).toBeNull();
  });
  it("reopens a search without repeating the focus as a filter", () => {
    const u = new URLSearchParams(searchLink({ query: "a & b", mode: "images", filters: { categories: ["image"], within: { node_id: 7 } } }).slice(2));
    expect(u.get("q")).toBe("a & b");
    expect(u.get("in")).toBe("images");
    expect(JSON.parse(u.get("f")!)).toEqual({ categories: ["image"] });
  });
});
