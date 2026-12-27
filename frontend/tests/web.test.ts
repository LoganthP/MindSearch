import { describe, expect, it } from "vitest";
import { address, cleanWeb, published, webLink } from "@/lib/web";

describe("web", () => {
  it("shows a date only as exactly as it was given", () => {
    expect(published("2024")).toBe("2024");
    expect(published("2024-05")).toMatch(/2024/); expect(published("2024-05")).not.toMatch(/\b1\b/);
    expect(published("2024-05-07")).toMatch(/7/);
    for (const p of [null, undefined, "", "soon", "2024-99-99"]) expect(published(p)).toBe("");
  });
  it("shows addresses readably and survives odd ones", () => {
    expect(address("https://www.example.org/a/b%20c?x=1")).toBe("example.org › a › b c");
    expect(address("https://example.org/%E0%A4")).toBe("https://example.org/%E0%A4");
    expect(address("not an address")).toBe("not an address");
  });
  it("keeps only choices that matter in the address bar", () => {
    expect(cleanWeb({ category: "general", sort: "relevance", sites: [], time: undefined, safe: 0, language: "" })).toEqual({ safe: 0 });
    const u = new URL(webLink("a & b", { category: "news", sites: ["x.org"] }, "both"), "http://x");
    expect(u.searchParams.get("q")).toBe("a & b"); expect(u.searchParams.get("on")).toBe("both"); expect(JSON.parse(u.searchParams.get("w")!)).toEqual({ category: "news", sites: ["x.org"] });
  });
});
