import { expect, test, type Page } from "@playwright/test";

/** The workspace features: 3D graph, constellation, paths, focus, quick look,
 *  collections by hand, activity and settings that last. Runs after app.spec,
 *  on the same indexed copy of the sample library. */
const headers = { "X-MindSearch": "1" };
const errors: string[] = [];
test.beforeEach(({ page }) => { page.on("pageerror", (e) => errors.push(String(e))); page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("WebGL") && !m.text().includes("status of 4")) errors.push(m.text()); }); });

const space = (p: Page) => p.evaluate(() => (window as any).__space?.state());
const nodeAt = (p: Page, name: string) => p.evaluate((n) => { const s = (window as any).__space, i = s.items.find((x: any) => x.label === n); return i ? { id: i.id, ...s.screen(i.id) } : null; }, name) as Promise<{ id: number; x: number; y: number } | null>;
async function graph3d(p: Page, path = "/graph?mode=3d") {
  await p.goto(path);
  await expect(p.getByTestId("graph-3d")).toBeVisible();
  await expect.poll(async () => { const s = await space(p); return !!s && s.nodes > 20 && !s.settling && !s.flying; }, { timeout: 30_000 }).toBe(true);
  await p.waitForTimeout(300);
}
const still = (p: Page) => expect.poll(async () => { const a = await space(p); await p.waitForTimeout(120); const b = await space(p); return JSON.stringify(a.camera) === JSON.stringify(b.camera) && !b.flying; }, { timeout: 15_000 }).toBe(true);
const inspector = (p: Page) => p.getByRole("complementary", { name: "Inspector" });
async function entity(p: Page, name: string): Promise<number> { const l = await (await p.request.get(`/api/graph/search?q=${encodeURIComponent(name)}`)).json(); return l.find((x: any) => x.name === name).id; }

test.describe("3D graph", () => {
  test("is spread through space and built from the real graph", async ({ page }) => {
    await graph3d(page);
    const d = await page.evaluate(() => { const s = (window as any).__space, p = s.items.map((i: any) => s.position(i.id)); return [0, 1, 2].map((k) => { const v = p.map((x: number[]) => x[k]), m = v.reduce((a: number, b: number) => a + b, 0) / v.length; return Math.sqrt(v.reduce((a: number, b: number) => a + (b - m) ** 2, 0) / v.length); }); });
    expect(Math.min(...d) / Math.max(...d)).toBeGreaterThan(0.35); // no axis is flat
    const api = await (await page.request.get("/api/graph?mode=global&limit=160&min_score=0")).json();
    const shown = await page.evaluate(() => { const s = (window as any).__space; return { nodes: s.items.map((i: any) => i.id).sort(), ties: s.ties.map((t: any) => t.id).sort() }; });
    expect(shown.nodes).toEqual(api.nodes.map((n: any) => n.id).sort());
    expect(shown.ties).toEqual(api.edges.map((e: any) => e.id).sort());
    expect((await space(page)).calls).toBeLessThan(25);
  });
  test("camera: wheel, buttons, rotate, move, fit, reset", async ({ page }) => {
    await graph3d(page);
    await still(page);
    const box = (await page.getByTestId("graph-3d").boundingBox())!, empty = { x: box.x + box.width - 60, y: box.y + 130 };
    const start = await space(page);
    await page.getByRole("button", { name: "Zoom in" }).click(); await still(page);
    const zoomed = await space(page);
    expect(zoomed.distance).toBeLessThan(start.distance * 0.8);
    await page.getByRole("button", { name: "Zoom out" }).click(); await still(page);
    expect((await space(page)).distance).toBeGreaterThan(zoomed.distance * 1.2);
    await page.mouse.move(empty.x, empty.y); await page.mouse.wheel(0, -500); await still(page);
    const wheel = await space(page);
    expect(wheel.distance).toBeLessThan(start.distance);
    const drag = async () => { await page.mouse.move(empty.x, empty.y); await page.mouse.down(); await page.mouse.move(empty.x - 130, empty.y + 60, { steps: 6 }); await page.mouse.up(); await still(page); };
    await drag();
    const turned = await space(page);
    expect(Math.hypot(...turned.camera.map((v: number, i: number) => v - wheel.camera[i]))).toBeGreaterThan(20);
    expect(Math.hypot(...turned.target.map((v: number, i: number) => v - wheel.target[i]))).toBeLessThan(1); // turning keeps the centre
    await page.getByRole("button", { name: "Drag to move" }).click();
    await drag();
    expect(Math.hypot(...(await space(page)).target.map((v: number, i: number) => v - turned.target[i]))).toBeGreaterThan(10);
    await page.getByRole("button", { name: "Drag to rotate" }).click();
    await page.getByRole("button", { name: "Fit to screen" }).click(); await still(page);
    await page.getByRole("button", { name: "Reset the view" }).click(); await still(page);
    expect(Math.abs((await space(page)).distance - start.distance)).toBeLessThan(start.distance * 0.15);
    const map = (await page.getByLabel("Overview map from above").boundingBox())!, before = await space(page);
    await page.mouse.click(map.x + 40, map.y + 40); await still(page);
    expect((await space(page)).target).not.toEqual(before.target);
  });
  test("items: select, several, drag, deselect", async ({ page }) => {
    await graph3d(page); await still(page);
    const visibleNode = () => page.evaluate(()=>{
      const s=(window as any).__space;
      for(const item of s.items){
        const v=s.screen(item.id);
        if(v && v.x>320 && v.x<920 && v.y>200 && v.y<690 &&
          document.elementFromPoint(v.x,v.y)?.tagName==="CANVAS" &&
          s.under({clientX:v.x,clientY:v.y})===item.id) return {...v,label:item.label};
      }
      throw new Error("No visible node");
    });
    const a = await visibleNode();
    await page.mouse.move(a.x, a.y);
    await expect(page.getByTestId("graph-3d").getByText(a.label, { exact: true }).first()).toBeVisible();
    await page.mouse.click(a.x, a.y);
    await expect(inspector(page).getByRole("heading", { name: a.label,exact:true }).first()).toBeVisible();
    await page.waitForTimeout(500);
    await still(page);
    // Pick a visible item after the first camera transition.
    const b = await page.evaluate(()=>{
      const s=(window as any).__space;
      for(const id of [...s.look.near, ...s.items.map((x:any)=>x.id)]){
        const v=s.screen(id);
        if(!s.look.selected.has(id) && v && document.elementFromPoint(v.x,v.y)?.tagName==="CANVAS" &&
           s.under({clientX:v.x,clientY:v.y})===id) return {id,...v};
      }
      throw new Error("No second node available");
    });
    await page.keyboard.down("Shift"); await page.mouse.click(b.x, b.y); await page.keyboard.up("Shift");
    await expect(inspector(page).getByRole("heading", { name: "2 items selected" })).toBeVisible();
    await expect(inspector(page).getByRole("heading", { name: "Connected to both" })).toBeVisible();
    await expect.poll(()=>page.evaluate(()=>(window as any).__space.state().flying)).toBe(false);
    await still(page);
    Object.assign(b,await page.evaluate(id=>(window as any).__space.screen(id),b.id));
    const p0 = await page.evaluate((id) => (window as any).__space.position(id), b.id);
    await page.mouse.move(b.x, b.y); await page.mouse.down(); await page.mouse.move(b.x + 140, b.y - 90, { steps: 8 }); await page.mouse.up(); await page.waitForTimeout(400);
    const p1 = await page.evaluate((id) => (window as any).__space.position(id), b.id);
    expect(Math.hypot(...p1.map((v: number, i: number) => v - p0[i]))).toBeGreaterThan(8);
    await inspector(page).getByRole("button", { name: "Clear selection" }).click();
    await expect(inspector(page)).toHaveCount(0);
    await page.waitForTimeout(400);
    await still(page);
    const c = await visibleNode();
    await page.mouse.click(c.x, c.y);
    await expect(inspector(page)).toBeVisible();
    await page.waitForTimeout(400);
    const box = (await page.getByTestId("graph-3d").boundingBox())!;
    const gap = await page.evaluate(({ x, y, w, h }) => { const s = (window as any).__space; for (let j = y + 90; j < y + h - 200; j += 12) for (let i = x + 40; i < x + w - 380; i += 12) if (s.under({ clientX: i, clientY: j }) === null && document.elementFromPoint(i, j)?.tagName === "CANVAS") return [i, j]; return [0, 0]; }, { x: box.x, y: box.y, w: box.width, h: box.height });
    await page.mouse.click(gap[0], gap[1]); // empty space
    await expect(inspector(page)).toHaveCount(0);
  });
  test("double-click goes there and expands, fold takes back, focus isolates", async ({ page }) => {
    const id = await entity(page, "Agriculture");
    await graph3d(page, `/graph?mode=3d&node=${id}`).catch(() => {}); // a small neighbourhood is fine
    await expect.poll(async () => (await space(page))?.nodes ?? 0).toBeGreaterThan(3);
    await still(page);
    const before = (await space(page)).nodes, leaf = await page.evaluate(() => { const s = (window as any).__space; const n = s.items.filter((i: any) => i.kind === "document").sort((a: any, b: any) => a.weight - b.weight)[0]; return { id: n.id, ...s.screen(n.id) }; });
    await page.mouse.dblclick(leaf.x, leaf.y);
    await expect(page.getByText(/more items? shown/).first()).toBeVisible();
    await expect.poll(async () => (await space(page)).nodes).toBeGreaterThan(before);
    await inspector(page).getByRole("button", { name: "Fold" }).click();
    await expect(page.getByText(/folded away|so they stay/).first()).toBeVisible();
    await page.getByRole("button", { name: "Isolate", exact: true }).click();
    await expect(page.getByRole("button", { name: "Isolate", exact: true })).toHaveAttribute("aria-pressed", "true");
  });
  test("filters, clusters, search and 2D switching", async ({ page }) => {
    await graph3d(page);
    await page.getByRole("button", { name: "Items", exact: true }).click();
    await page.getByRole("menuitemcheckbox", { name: /Images/ }).click();
    await page.keyboard.press("Escape");
    expect(await page.evaluate(() => { const s = (window as any).__space; return s.items.filter((i: any) => i.kind === "image").every((i: any) => s.look.hidden.has(i.id)); })).toBe(true);
    await page.getByRole("button", { name: "Connections" }).click();
    await page.getByRole("menuitemcheckbox", { name: /Belongs to a project/ }).click();
    await page.keyboard.press("Escape");
    expect(await page.evaluate(() => (window as any).__space.look.hiddenTies.size)).toBeGreaterThan(10);
    await page.getByRole("button", { name: "Arrange" }).click();
    await page.getByRole("menuitemcheckbox", { name: "In topic clusters" }).click();
    await expect.poll(() => page.evaluate(() => (window as any).__space.look.clouds?.length ?? 0)).toBeGreaterThan(2);
    await page.getByLabel("Find in the graph").fill("TensorFlow"); await page.getByRole("option", { name: /TensorFlow/ }).first().click();
    await expect(inspector(page).getByRole("heading", { name: "TensorFlow" })).toBeVisible();
    await page.getByRole("radio", { name: "2D" }).click();
    await expect(page.getByTestId("graph")).toBeVisible();
    await expect(inspector(page)).toHaveCount(0); // dimension changes clear transient focus
    await page.reload();
    await expect(page.getByTestId("graph")).toBeVisible(); // and the choice is remembered
    await page.getByRole("radio", { name: "3D" }).click();
    await expect(page.getByTestId("graph-3d")).toBeVisible();
  });
  test("keyboard only", async ({ page }) => {
    await graph3d(page); await still(page);
    await page.getByTestId("graph-3d").focus();
    const a = await space(page);
    await page.keyboard.press("ArrowRight"); await still(page);
    expect((await space(page)).camera).not.toEqual(a.camera);
    await page.keyboard.press("n");
    await expect(inspector(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(inspector(page)).toHaveCount(0);
  });
  test("a path shows real steps with their evidence", async ({ page }) => {
    const a = await entity(page, "TensorFlow"), b = await entity(page, "NumPy");
    await page.goto(`/graph?mode=3d&path=${a},${b}`);
    const steps = inspector(page).getByRole("list", { name: "Path" });
    await expect(steps).toContainText("requirements.txt");
    await expect(steps).toContainText("tensorflow==2.15.0");
    await expect(inspector(page).getByRole("radio", { name: /Another way/ }).first()).toBeVisible();
    await steps.getByRole("button", { name: /requirements\.txt, line/ }).first().click();
    await expect(page.locator("[aria-label=Preview]").getByRole("heading", { name: "requirements.txt" })).toBeVisible();
  });
  test("leaves nothing behind when closed", async ({ page }) => {
    await graph3d(page);
    for (let i = 0; i < 4; i++) { await page.getByRole("link", { name: "Activity" }).click(); await expect(page.locator("canvas[data-engine]")).toHaveCount(0); await page.getByRole("link", { name: "Knowledge graph" }).click(); await expect(page.locator("canvas[data-engine]")).toHaveCount(1); }
    await expect.poll(async () => (await space(page))?.nodes ?? 0).toBeGreaterThan(20);
    expect((await space(page)).geometries).toBeLessThan(22);
  });
  test("without WebGL both graph and constellation still work", async ({ browser, baseURL }) => {
    const cx = await browser.newContext({ baseURL });
    await cx.addInitScript(() => { const o = HTMLCanvasElement.prototype.getContext; (HTMLCanvasElement.prototype as any).getContext = function (t: string, ...r: unknown[]) { return /webgl/.test(t) ? null : (o as any).call(this, t, ...r); }; });
    const p = await cx.newPage();
    await p.goto("/graph");
    await expect(p.getByTestId("graph-plain")).toBeVisible();
    await expect(p.getByText("no WebGL")).toBeVisible();
    await p.getByLabel("Find in the graph").fill("Agriculture"); await p.getByRole("option", { name: /Agriculture/ }).first().click();
    await expect(inspector(p).getByRole("heading", { name: "Where it appears" })).toBeVisible();
    await p.goto("/constellation");
    await expect(p.getByText("no WebGL")).toBeVisible();
    await expect(p.getByRole("heading", { name: "Personal finance" })).toBeVisible();
    await cx.close();
  });
});

test.describe("discovery", () => {
  test("constellation: near files are really alike", async ({ page }) => {
    await page.goto("/constellation");
    await expect.poll(async () => (await space(page))?.nodes ?? 0, { timeout: 20_000 }).toBeGreaterThan(90);
    const d = await (await page.request.get("/api/discover/constellation")).json();
    const at = new Map<number, number[]>(d.points.map((p: any) => [p.file_id, p.at])), dist = (a: number, b: number) => Math.hypot(...at.get(a)!.map((v, i) => v - at.get(b)![i]!));
    const text = d.points.filter((p: any) => p.category !== "image").map((p: any) => p.file_id), linked = d.links.filter(([a]: number[]) => text.includes(a)).map(([a, b]: number[]) => dist(a!, b!)), any: number[] = [];
    for (let i = 0; i < text.length; i++) for (let j = i + 1; j < text.length; j++) any.push(dist(text[i], text[j]));
    const mean = (l: number[]) => l.reduce((a, b) => a + b, 0) / l.length;
    expect(mean(linked)).toBeLessThan(mean(any) * 0.5);
    await page.getByLabel("Light up files by name").fill("proposal"); await expect(page.getByText(/^\d files$/)).toBeVisible();
    await page.getByTestId("sky").focus(); await page.keyboard.press("n");
    await expect(page.getByRole("complementary", { name: "Selected files" }).getByRole("heading", { name: "Closest files" })).toBeVisible();
  });
  test("explore: feed, topic explorer and groups lead somewhere", async ({ page }) => {
    await page.goto("/explore");
    await expect(page.getByRole("heading", { name: "Connections in your files" })).toBeVisible();
    await page.getByRole("radio", { name: "Technologies" }).click();
    await page.getByRole("listbox", { name: "Subjects" }).getByRole("button", { name: /Docker/ }).click();
    await expect(page.getByRole("heading", { name: "Docker", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Show files" }).click();
    await expect(page.getByRole("listbox", { name: "Results" }).getByRole("option").first()).toBeVisible();
    await page.goto("/explore");
    await page.getByRole("button", { name: "See how" }).first().click();
    await expect(page.getByRole("list", { name: "Path" })).toBeVisible();
  });
  test("workspace focus narrows every page and is remembered", async ({ page }) => {
    await page.goto("/?q=notes");
    const rows = page.getByRole("listbox", { name: "Results" }).getByRole("option");
    await expect(rows.first()).toBeVisible();
    await page.getByRole("button", { name: "Focus on part of the library" }).click();
    await page.getByLabel("Find something to focus on").fill("Study");
    await page.getByRole("menuitemcheckbox", { name: /Study/ }).click();
    await expect(page.getByRole("button", { name: "Focused on Study" })).toBeVisible();
    await expect.poll(async () => { const t = await rows.allInnerTexts(); return t.length > 0 && t.every((x) => x.includes("Study")); }).toBe(true);
    const files = (await (await page.request.get(`/api/discover/files?node_id=${await entity(page, "Study")}`)).json()).file_ids.length;
    await page.getByRole("link", { name: "Knowledge graph" }).click();
    await expect.poll(() => page.evaluate(() => (window as any).__space?.items.filter((i: any) => ["document", "image"].includes(i.kind)).length ?? 0), { timeout: 15_000 }).toBe(files);
    await page.goto("/ask");
    await expect(page.getByRole("button", { name: /Answer from/ })).toContainText("Study");
    await page.goto("/activity?show=indexed");
    await expect(page.locator("main li").first()).toContainText(/files? indexed|Study|\.\w+/);
    await page.getByRole("button", { name: "Leave focus" }).click();
    await expect(page.getByRole("button", { name: "Focus on part of the library" })).toBeVisible();
  });
  test("visual history reopens a search where it was made", async ({ page }) => {
    const q = "field notes on irrigation pumps";
    await page.goto(`/?q=${encodeURIComponent(q)}`);
    await expect(page.getByRole("listbox", { name: "Results" }).getByRole("option").first()).toBeVisible();
    await page.goto("/activity");
    await page.getByRole("complementary", { name: "Details" }).getByRole("button", { name: new RegExp(q) }).first().click();
    await expect(page.getByLabel("Search your files")).toHaveValue(q);
  });
  test("quick look opens from the pointer with the space bar", async ({ page }) => {
    await page.goto("/");
    await page.locator("main [data-file]").first().hover();
    await page.locator("main").evaluate(() => (document.activeElement as HTMLElement).blur());
    await page.keyboard.press("Space");
    const d = page.getByRole("dialog", { name: "Quick look" });
    await expect(d).toBeVisible();
    await page.keyboard.press("Space");
    await expect(d).toBeHidden();
  });
});

test.describe("collections by hand", () => {
  test("create, edit, favourite, filter, merge, drag, remove", async ({ page }) => {
    const make = async (name: string, ids: number[]) => (await (await page.request.post("/api/collections", { headers, data: { name, file_ids: ids } })).json()).id as number;
    const recent = await (await page.request.get("/api/files/recent?limit=6")).json(), ids = recent.map((f: any) => f.file_id);
    const a = await make("Alpha", ids.slice(0, 2)), b = await make("Beta", ids.slice(2, 4));
    await page.goto("/collections");
    await page.getByRole("button", { name: "Actions for Alpha" }).click();
    await page.getByRole("menuitem", { name: "Rename or edit" }).click();
    await page.getByRole("dialog").getByLabel("Name").fill("Alpha two"); await page.getByRole("dialog").getByLabel(/Tags/).fill("field, trial"); await page.getByRole("dialog").getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("button", { name: "Alpha two", exact: true }).first()).toBeVisible();
    await page.getByRole("button", { name: "Add Alpha two to favourites" }).click();
    await page.getByRole("button", { name: "Favourites", exact: true }).click();
    await expect(page.getByRole("button", { name: "Beta", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Favourites", exact: true }).click();
    await page.getByLabel("Find a collection").fill("trial");
    await expect(page.getByRole("button", { name: "Beta", exact: true })).toHaveCount(0);
    await page.getByLabel("Find a collection").fill("");
    // Drag a file from inside Beta onto the dock that appears.
    await page.goto(`/collections/${b}`);
    await expect(page.getByRole("heading", { name: "Beta", level: 1 })).toBeVisible();
    await page.evaluate(({ id, file }) => {
      const src = [...document.querySelectorAll("main li[draggable]")].find((x) => x.querySelector(`[data-file="${file}"]`))!, dt = new DataTransfer();
      src.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: dt })); (window as any).__dt = dt; void id;
    }, { id: a, file: ids[2] });
    const dock = page.getByLabel("Drop on a collection");
    await expect(dock).toBeVisible();
    await dock.getByText("Alpha two").evaluate((el) => { const t = el.closest("div")!; for (const k of ["dragover", "drop"]) t.dispatchEvent(new DragEvent(k, { bubbles: true, cancelable: true, dataTransfer: (window as any).__dt })); });
    await expect(page.getByText("Added 1 file to Alpha two")).toBeVisible();
    expect((await (await page.request.get(`/api/collections/${a}`)).json()).files.length).toBe(3);
    await page.goto("/collections");
    await page.getByRole("button", { name: "Merge", exact: true }).click();
    await page.getByRole("button", { name: "Alpha two", exact: true }).first().click(); await page.getByRole("button", { name: "Beta", exact: true }).first().click();
    await page.getByRole("button", { name: "Merge", exact: true }).last().click();
    await expect(page.getByText("Collections merged")).toBeVisible();
    await page.goto(`/collections/${a}`);
    await expect(page.getByRole("heading", { name: "4 files" })).toBeVisible();
    await page.locator("main li[draggable]").first().hover(); await page.getByRole("button", { name: "Remove from collection" }).first().click();
    await expect(page.getByRole("heading", { name: "3 files" })).toBeVisible();
    for (const f of ids) expect((await (await page.request.get(`/api/files/${f}`)).json()).exists).toBe(true);
    await page.goto("/activity?show=collection");
    await expect(page.getByText("Collections merged").first()).toBeVisible();
    await page.request.delete(`/api/collections/${a}`, { headers });
  });
});

test.describe("indexing and activity", () => {
  test("pause, resume, check, retry and rebuild act on the real indexer", async ({ page }) => {
    const state = async () => (await (await page.request.get("/api/index")).json()).state;
    await page.goto("/indexing");
    await page.getByRole("button", { name: "Pause", exact: true }).click();
    await expect.poll(state).toBe("paused");
    await expect(page.getByRole("heading", { name: "Paused" })).toBeVisible();
    await page.getByRole("button", { name: "Resume", exact: true }).click();
    await expect.poll(state).not.toBe("paused");
    await page.getByRole("button", { name: "Check now" }).click();
    await expect(page.getByText("Checking your folders")).toBeVisible();
    await page.getByRole("button", { name: "Try all again" }).first().click();
    await expect(page.getByText("Trying 4 files again")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Up to date" })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("The PDF is damaged and could not be opened").first()).toBeVisible();
    await page.getByRole("button", { name: /^Options/ }).click(); await page.getByRole("menuitem", { name: "Rebuild its index" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Rebuild index" }).click();
    await expect(page.getByRole("progressbar", { name: "Files processed in this run" })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("heading", { name: "Up to date" })).toBeVisible({ timeout: 90_000 });
    await expect(page.getByText(/104 searchable, 4 with problems, 1 unsupported/)).toBeVisible();
  });
  test("activity filters by kind, type, words and day, and shows details", async ({ page }) => {
    await page.goto("/activity");
    await page.getByRole("button", { name: /^Problems/ }).click();
    await expect(page).toHaveURL(/show=failed/);
    await expect(page.locator("main")).toContainText("could not be read");
    await page.getByRole("button", { name: /^Problems/ }).click();
    await page.getByLabel("Search activity").fill("broken report");
    await expect(page.getByRole("button", { name: /broken report\.pdf/ }).first()).toBeVisible();
    await page.getByRole("button", { name: /broken report\.pdf/ }).first().click();
    await expect(page.getByRole("complementary", { name: "Details" })).toContainText("The PDF is damaged");
    await page.getByRole("button", { name: "Any time" }).click(); await page.getByRole("menuitemcheckbox", { name: "Today" }).click();
    await expect(page.getByRole("button", { name: /broken report\.pdf/ }).first()).toBeVisible();
  });
});

test.describe("settings", () => {
  test("every choice is stored and comes back", async ({ page }) => {
    const get = async () => (await page.request.get("/api/settings")).json();
    const before = await get();
    await page.goto("/settings/appearance");
    await page.getByRole("radio", { name: "Comfortable" }).click(); await page.getByRole("radio", { name: "Reduced" }).click(); await page.getByRole("radio", { name: "2D" }).click();
    await expect.poll(async () => { const s = await get(); return [s.density, s.motion, s.graph_mode]; }).toEqual(["comfortable", "reduced", "2d"]);
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-density", "comfortable"); await expect(page.locator("html")).toHaveAttribute("data-motion", "reduced");
    for (const path of ["search", "indexing", "privacy", "advanced"]) {
      await page.goto(`/settings/${path}`);
      const sw = page.getByRole("switch");
      for (let i = 0; i < (await sw.count()); i++) { const s = sw.nth(i), was = await s.getAttribute("aria-checked"); await s.click(); await expect(s).not.toHaveAttribute("aria-checked", was!); await page.reload(); await expect(sw.nth(i)).not.toHaveAttribute("aria-checked", was!); await sw.nth(i).click(); await expect(sw.nth(i)).toHaveAttribute("aria-checked", was!); }
    }
    await page.goto("/settings/search");
    await page.getByLabel("results_limit").fill("120"); await page.keyboard.press("Enter");
    await expect.poll(async () => (await get()).results_limit).toBe(120);
    await page.goto("/settings/advanced");
    await page.getByRole("button", { name: "Restore" }).click(); await page.getByRole("dialog").getByRole("button", { name: "Restore defaults" }).click();
    await expect.poll(async () => { const s = await get(); return [s.density, s.motion, s.graph_mode, s.results_limit, s.timezone]; }).toEqual(["compact", "system", "3d", 200, before.timezone]);
    await page.request.patch("/api/settings", { headers, data: before });
  });
  test("all sections open and storage adds up", async ({ page }) => {
    for (const [k, name] of [["general", "General"], ["appearance", "Appearance"], ["search", "Search"], ["models", "AI models"], ["indexing", "Indexing"], ["storage", "Storage"], ["privacy", "Privacy"], ["performance", "Performance"], ["advanced", "Advanced"], ["about", "About"]]) { await page.goto(`/settings/${k}`); await expect(page.getByRole("heading", { level: 1, name: name! })).toBeVisible(); await expect(page.locator("main section").first()).toBeVisible(); }
    await page.goto("/settings/storage"); await expect(page.getByText(/in total/)).toBeVisible();
  });
});

test.describe("navigation", () => {
  test("every page is one click away, with breadcrumbs, and letters jump", async ({ page }) => {
    await page.goto("/");
    const nav = page.getByRole("navigation", { name: "Main", exact: true });
    for (const [name, path] of [["Ask", "/ask"], ["Visual search", "/visual"], ["Explore", "/explore"], ["Knowledge graph", "/graph"], ["Constellation", "/constellation"], ["Timeline", "/timeline"], ["Collections", "/collections"], ["Indexing", "/indexing"], ["Activity", "/activity"], ["Search", "/"]]) {
      await nav.getByRole("link", { name: name!, exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      await expect(page.getByRole("navigation", { name: "Breadcrumbs" }).getByRole("heading", { level: 1 })).toHaveText(name!);
      await expect(nav.locator("[aria-current=page]")).toHaveCount(1);
    }
    await page.locator("main").evaluate(() => (document.activeElement as HTMLElement).blur());
    await page.keyboard.press("g"); await page.keyboard.press("l");
    await expect(page).toHaveURL(/collections$/);
    await page.getByRole("button", { name: "Narrow the menu" }).click(); await page.reload();
    await expect(page.getByRole("button", { name: "Widen the menu" })).toBeVisible(); await page.getByRole("button", { name: "Widen the menu" }).click();
  });
  test("command palette finds pages, files, collections, topics and settings", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByLabel("Search your files")).toBeVisible();
    const open = async (q: string) => { await page.keyboard.press("Control+k"); await page.getByLabel("Search or run a command").fill(q); };
    await open("Wind farm"); await expect(page.getByRole("option", { name: /Wind farm siting\.pdf/ })).toBeVisible(); await page.getByRole("option", { name: /Wind farm siting\.pdf/ }).click();
    await expect(page.locator("[aria-label=Preview]")).toBeVisible(); await page.keyboard.press("Escape");
    await open("Agriculture"); await page.getByRole("option", { name: /Agriculture.*Topic/ }).click(); await expect(page).toHaveURL(/graph\?node=/);
    await open("storage"); await page.keyboard.press("Enter"); await expect(page).toHaveURL(/settings\/storage/);
    await open("light theme"); await page.keyboard.press("Enter"); await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await open("system theme"); await page.keyboard.press("Enter"); await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  });
  for (const [w, h] of [[1920, 1080], [1440, 900], [1280, 800], [1024, 768], [768, 1024], [390, 844]] as const)
    test(`fits ${w} by ${h}`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h });
      for (const path of ["/", "/?q=tomato", "/ask", "/visual", "/explore", "/graph", "/constellation", "/timeline", "/collections", "/indexing", "/activity", "/settings/appearance"]) {
        await page.goto(path); await page.waitForTimeout(450);
        const r = await page.evaluate(() => { const s = document.querySelector("#main > div") as HTMLElement, W = innerWidth; const out = [...document.querySelectorAll<HTMLElement>("header button, header a, main button")].filter((b) => { const x = b.getBoundingClientRect(); let p: HTMLElement | null = b.parentElement; while (p) { const o = getComputedStyle(p).overflowX; if ((o === "auto" || o === "scroll" || o === "hidden") && p !== document.body) return false; p = p.parentElement; } return x.width > 0 && (x.right > W + 1 || x.left < -1); }); return { wide: Math.max(document.documentElement.scrollWidth, s?.scrollWidth ?? 0), out: out.map((b) => b.getAttribute("aria-label") ?? b.innerText).slice(0, 4) }; });
        expect(r.wide, path).toBeLessThanOrEqual(w); expect(r.out, path).toEqual([]);
      }
    });
  test("no page wrote an error to the console", () => { expect(errors).toEqual([]); });
});
