import { beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiError, stream } from "@/lib/api";
import { ago, bytes, count, date, duration, parent, setZone, time, where } from "@/lib/format";
import { useUI } from "@/lib/store";
import { literalSpans, pieces, queryWords, stem, wordSpans } from "@/lib/text";
import { highlight } from "@/viewers/highlight";

describe("format", () => {
  it("writes sizes", () => {
    expect(bytes(999)).toBe("999 B");
    expect(bytes(1500)).toBe("1.5 kB");
    expect(bytes(999_600)).toBe("1.0 MB");
    expect(bytes(null)).toBe("");
  });
  it("shows dates in the chosen time zone", () => {
    const t = Date.UTC(2026, 11, 25, 21, 46) / 1000;
    setZone("UTC");
    expect(time(t)).toMatch(/9:46|21:46/);
    const utc = date(t);
    setZone("Asia/Kolkata");
    expect(date(t)).not.toBe(utc);
    setZone("Not/AZone");
    expect(date(t)).toBeTruthy();
    setZone(undefined);
  });
  it("describes age and duration", () => {
    expect(ago(1000, 1010)).toBe("just now");
    expect(ago(0, 7200)).toMatch(/2/);
    expect(duration(3900)).toBe("1 h 5 min");
    expect(count(1, "file")).toBe("1 file");
    expect(count(1200, "file")).toMatch(/1.?200 files/);
  });
  it("names places in the words of each format", () => {
    expect(where({ page: 3 }, { category: "document" })).toBe("page 3");
    expect(where({ page: 3 }, { category: "presentation" })).toBe("slide 3");
    expect(where({ page: 1, heading: "Budget" }, { category: "spreadsheet" })).toBe("sheet Budget");
    expect(where({ line: 9 })).toBe("line 9");
    expect(parent("a\\b\\c.txt")).toBe("a / b");
  });
});

describe("text", () => {
  it("cuts by characters even with emoji", () => {
    expect(pieces("🙂 noise here", [[2, 7]])).toEqual([{ text: "🙂 ", hit: false }, { text: "noise", hit: true }, { text: " here", hit: false }]);
  });
  it("finds words in other forms and literal text", () => {
    expect(queryWords("find my notes about securing the blockchain")).toContain("securing");
    expect(stem("turbines")).toBe(stem("turbine"));
    expect(stem("cities")).toBe(stem("city"));
    expect(wordSpans("Homes near a home", ["home"])).toHaveLength(2);
    expect(literalSpans("aaaa", "aa")).toEqual([[0, 2], [2, 4]]);
    expect(literalSpans("abc", " ")).toEqual([]);
  });
  it("escapes markup in highlighted code", () => {
    const html = highlight("x = '<img src=x onerror=alert(1)>'", "python");
    expect(html).not.toContain("<img");
  });
});

describe("api", () => {
  beforeEach(() => vi.restoreAllMocks());
  it("marks requests so other sites cannot send them", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { headers: { "content-type": "application/json" } }));
    await api.post("/x", { a: 1 });
    expect(new Headers(f.mock.calls[0]![1]!.headers).get("X-MindSearch")).toBe("1");
  });
  it("passes on the server's explanation", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ detail: "That folder is already in the library" }), { status: 409, headers: { "content-type": "application/json" } }));
    await expect(api.get("/x")).rejects.toThrow("already in the library");
    await expect(api.get("/x").catch((e) => { throw e; })).rejects.toBeInstanceOf(ApiError);
  });
  it("reads events split across network chunks", async () => {
    const enc = new TextEncoder();
    const whole = `data: {"type":"token","text":"a"}\n\ndata: {"type":"token","text":"b"}\n\n`;
    const body = new ReadableStream({ start(c) { c.enqueue(enc.encode(whole.slice(0, 11))); c.enqueue(enc.encode(whole.slice(11, 50))); c.enqueue(enc.encode(whole.slice(50))); c.close(); } });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(body));
    const seen: string[] = [];
    await stream("/x", {}, (e) => seen.push(e.text), new AbortController().signal);
    expect(seen).toEqual(["a", "b"]);
  });
});

describe("store", () => {
  it("keeps at most four messages and toggles choices", () => {
    vi.useFakeTimers();
    for (let i = 0; i < 6; i++) useUI.getState().toast(`m${i}`);
    expect(useUI.getState().toasts).toHaveLength(4);
    vi.runAllTimers();
    expect(useUI.getState().toasts).toHaveLength(0);
    vi.useRealTimers();
    useUI.getState().togglePicked(3); useUI.getState().togglePicked(4); useUI.getState().togglePicked(3);
    expect(useUI.getState().picked).toEqual([4]);
  });
});
