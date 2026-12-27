import { expect, test, type Page } from "@playwright/test";

/** Selecting, dragging, pinning and focusing in the 3D graph are four separate
 *  things, and none of them may tie an item to the camera. These tests use a
 *  real mouse and read the real positions in the scene. */
type V = number[];
const state = (p: Page) => p.evaluate(() => (window as any).__space?.state());
const where = (p: Page, id: number) => p.evaluate((i) => (window as any).__space.position(i), id) as Promise<V>;
const all = (p: Page) => p.evaluate(() => { const s = (window as any).__space; return Object.fromEntries(s.items.map((i: any) => [i.id, s.position(i.id)])); }) as Promise<Record<string, V>>;
const far = (a: V, b: V) => Math.hypot(...a.map((v, i) => v - b[i]));
const most = (a: Record<string, V>, b: Record<string, V>) => Math.max(...Object.keys(a).map((k) => far(a[k], b[k])));
const calm = async (p: Page) => { await expect.poll(async () => { const a = await state(p); await p.waitForTimeout(140); const b = await state(p); return JSON.stringify(a.camera) === JSON.stringify(b.camera) && !b.flying && !b.settling; }, { timeout: 20_000 }).toBe(true); };
async function open(p: Page, path = "/graph?mode=3d") {
  await p.goto(path);
  await expect.poll(async () => { const s = await state(p); return !!s && s.nodes > 20 && !s.settling && !s.flying; }, { timeout: 30_000 }).toBe(true);
  await calm(p);
}
/** Items that can be hit in a part of the screen, not covered by others. */
const reachable = (p: Page, box = { x0: 300, x1: 900, y0: 200, y1: 700 }) => p.evaluate((b) => { const s = (window as any).__space; return s.items.map((i: any) => ({ id: i.id, label: i.label, ...s.screen(i.id) })).filter((n: any) => n.x > b.x0 && n.x < b.x1 && n.y > b.y0 && n.y < b.y1 && s.under({ clientX: n.x, clientY: n.y }) === n.id && document.elementFromPoint(n.x, n.y)?.tagName === "CANVAS"); }, box) as Promise<{ id: number; label: string; x: number; y: number }[]>;
const nothing = (p: Page) => p.evaluate(() => { const s = (window as any).__space; for (let y = 160; y < 760; y += 14) for (let x = 330; x < 960; x += 14) if (s.under({ clientX: x, clientY: y }) === null && document.elementFromPoint(x, y)?.tagName === "CANVAS") return { x, y }; return null; }) as Promise<{ x: number; y: number }>;
const click = async (p: Page, n: { x: number; y: number }) => { await p.mouse.move(n.x, n.y); await p.mouse.down(); await p.mouse.up(); await p.waitForTimeout(350); };
async function drag(p: Page, dx: number, dy: number, button: "left" | "right" = "left") { const e = await nothing(p); await p.mouse.move(e.x, e.y); await p.mouse.down({ button }); await p.mouse.move(e.x + dx, e.y + dy, { steps: 8 }); await p.mouse.up({ button }); await calm(p); }
test.beforeAll(async ({ request }) => {
  // Runs after app.spec, but also works alone: then it adds the sample library itself.
  test.setTimeout(300_000);
  if (!(await (await request.get("/api/folders")).json()).length) {
    const roots = await (await request.get("/api/folders/browse")).json();
    await request.post("/api/folders", { headers: { "X-MindSearch": "1" }, data: { path: roots.folders[0].path } });
  }
  await expect.poll(async () => { const s = (await (await request.get("/api/stats")).json()).status; return (s.indexed ?? 0) > 100 && !s.pending && ((await (await request.get("/api/graph?mode=global&limit=160&min_score=0")).json()).nodes?.length ?? 0) > 20; }, { timeout: 280_000, intervals: [1500] }).toBe(true);
});
const inspector = (p: Page) => p.getByRole("complementary", { name: "Inspector" });
/** Turning, moving and zooming change the camera and nothing else. */
async function cameraIsFree(p: Page) {
  const items = await all(p);
  for (const [what, act] of [["orbit", () => drag(p, 130, 40)], ["pan", () => drag(p, -90, 60, "right")], ["zoom", async () => { const e = await nothing(p); await p.mouse.move(e.x, e.y); await p.mouse.wheel(0, -240); await calm(p); await p.mouse.wheel(0, 240); await calm(p); }]] as const) {
    const before = await state(p);
    await act();
    const after = await state(p);
    if (what !== "zoom") expect(far(before.camera, after.camera), `${what} moves the camera`).toBeGreaterThan(3);
    expect(most(items, await all(p)), `${what} moves no item`).toBeLessThan(0.001);
    expect(after.free && after.holding === null, `${what} leaves the camera free`).toBe(true);
  }
}

test("1 to 12: select, move the camera, deselect in every way", async ({ page }) => {
  await open(page);
  const before = await all(page), cam = await state(page);
  const n = (await reachable(page))[0];
  await click(page, n); await calm(page); // 1
  let s = await state(page);
  expect(s.selected).toEqual([n.id]);
  expect(s.pinned).toEqual([]); expect(s.focus).toBeNull();
  expect(far(s.camera, cam.camera)).toBeGreaterThan(1);
  const direct = await page.evaluate(id=>{
    const graph=(window as any).__space;
    return graph.ties.filter((e:any)=>e.a===id||e.b===id).map((e:any)=>e.a===id?e.b:e.a);
  },n.id);
  expect(direct.length).toBeGreaterThan(0);
  expect(new Set(s.near)).toEqual(new Set(direct));
  expect(s.highlighted).toBe(direct.length);
  expect(most(before, await all(page)), "selecting moves no item").toBeLessThan(0.001);
  await expect(inspector(page).getByRole("heading", { name: n.label }).first()).toBeVisible();
  await cameraIsFree(page); // 2 to 6
  // The item goes its own way over the screen while the camera turns.
  const a = await page.evaluate((id) => (window as any).__space.screen(id), n.id);
  await drag(page, 160, 0);
  const b = await page.evaluate((id) => (window as any).__space.screen(id), n.id);
  expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(4);
  await page.keyboard.press("Escape"); // 7
  await calm(page);
  s = await state(page);
  expect(s.selected).toEqual([]);
  for (const field of ["camera","target","rotation"]) expect(far(s[field],cam[field]),field).toBeLessThan(0.001);
  await expect(inspector(page)).toHaveCount(0);
  await cameraIsFree(page); // 8, 9
  const m = (await reachable(page)).find((x) => x.id !== n.id)!; // 10
  const cam2=await state(page);
  await click(page, m); await calm(page);
  expect((await state(page)).selected).toEqual([m.id]);
  await cameraIsFree(page);
  await click(page, await nothing(page)); await calm(page); // 11
  const restored=await state(page);
  for(const field of ["camera","target","rotation"]) expect(far(restored[field],cam2[field])).toBeLessThan(0.001);
  expect((await state(page)).selected).toEqual([]);
  await click(page, (await reachable(page))[1]);
  expect((await state(page)).selected).toHaveLength(1);
  await page.getByRole("button", { name: "Clear selection" }).last().click(); // 12
  await calm(page);
  s = await state(page);
  expect(s.selected).toEqual([]); expect(s.free).toBe(true); expect(s.holding).toBeNull();
  await cameraIsFree(page);
});

test("a click with an unsteady hand selects and does not move the item", async ({ page }) => {
  await open(page);
  const n = (await reachable(page))[2], p0 = await where(page, n.id);
  await page.mouse.move(n.x, n.y); await page.mouse.down(); await page.mouse.move(n.x + 3, n.y + 2); await page.mouse.move(n.x + 6, n.y + 4); await page.mouse.up(); await page.waitForTimeout(300);
  const s = await state(page);
  expect(s.selected).toEqual([n.id]); expect(s.pinned).toEqual([]);
  expect(far(p0, await where(page, n.id))).toBeLessThan(0.001);
});

test("letting go over something else does not leave the item on the pointer", async ({ page }) => {
  await open(page);
  // A panel, a label or a dialog can lie under the pointer at the moment of letting go.
  const cover = (on: boolean) => page.evaluate((o) => { document.getElementById("cover")?.remove(); if (o) { const d = document.createElement("div"); d.id = "cover"; d.style.cssText = "position:fixed;inset:0;z-index:999"; document.body.append(d); } }, on);
  const n = (await reachable(page))[0];
  await page.mouse.move(n.x, n.y); await page.mouse.down(); await cover(true); await page.mouse.up(); await cover(false);
  await page.waitForTimeout(200);
  const p0 = await where(page, n.id);
  for (let k = 1; k < 12; k++) await page.mouse.move(n.x - 30 * k, n.y + 9 * k);
  await page.waitForTimeout(200);
  let s = await state(page);
  expect(s.free).toBe(true); expect(s.holding).toBeNull();
  expect(far(p0, await where(page, n.id))).toBeLessThan(0.001);
  // Dragged out of the window, and the release never seen.
  const m = (await reachable(page))[1];
  await page.mouse.move(m.x, m.y); await page.mouse.down(); await page.mouse.move(m.x + 60, m.y + 10, { steps: 4 });
  expect((await state(page)).dragging).toBe(true);
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  s = await state(page);
  expect(s.free).toBe(true); expect(s.holding).toBeNull();
  await page.mouse.up(); await calm(page);
  await cameraIsFree(page);
});

test("13: a dragged item stays where it was put, without being pinned", async ({ page }) => {
  await open(page);
  const n = (await reachable(page))[0], p0 = await where(page, n.id), cam = await state(page);
  await page.mouse.move(n.x, n.y); await page.mouse.down(); await page.mouse.move(n.x + 90, n.y - 60, { steps: 10 });
  expect((await state(page)).dragging).toBe(true);
  const held = await where(page, n.id);
  await page.mouse.up(); await calm(page);
  const s = await state(page), p1 = await where(page, n.id);
  expect(far(p0, p1)).toBeGreaterThan(5);
  expect(far(held, p1), "it does not jump when it is let go").toBeLessThan(0.5);
  expect(s.pinned).toEqual([]); expect(s.selected).toEqual([]); expect(s.free).toBe(true);
  expect(far(cam.camera, s.camera), "dragging an item does not turn the view").toBeLessThan(0.001);
  await cameraIsFree(page);
  expect(far(p1, await where(page, n.id))).toBeLessThan(0.001);
});

test("14: only an explicit pin fixes an item, and unpinning frees it", async ({ page }) => {
  await open(page);
  const n = (await reachable(page))[0];
  await click(page, n);
  await inspector(page).getByRole("button", { name: "Pin in place" }).click();
  await expect.poll(async () => (await state(page)).pinned).toEqual([n.id]);
  const p0 = await where(page, n.id);
  await page.keyboard.press("Escape"); // deselecting does not unpin
  await cameraIsFree(page);
  expect((await state(page)).pinned).toEqual([n.id]);
  const before = await all(page);
  await page.getByRole("button", { name: "Arrange" }).click(); await page.getByRole("menuitem", { name: "Arrange again" }).click();
  await page.waitForTimeout(400); await calm(page);
  expect(far(p0, await where(page, n.id)), "a pinned item keeps its place").toBeLessThan(0.05);
  expect(most(before, await all(page)), "others find new places").toBeGreaterThan(0.5);
  await page.getByRole("button", { name: "Unpin 1 item" }).click();
  await expect.poll(async () => (await state(page)).pinned).toEqual([]);
  await cameraIsFree(page);
});

test("15: focusing is explicit and can be stopped", async ({ page }) => {
  await open(page);
  const n = (await reachable(page))[0], items = await all(page);
  await click(page, n);
  const focus = inspector(page).getByRole("button", { name: "Focus the camera on this" });
  await focus.click(); await calm(page);
  let s = await state(page);
  expect(s.focus).toBe(n.id);
  expect(far(s.target, await where(page, n.id))).toBeLessThan(0.5); // now, and only now, it turns around the item
  await page.getByRole("button", { name: "Stop focusing" }).last().click();
  await page.waitForTimeout(200);
  const t = await state(page);
  expect(t.focus).toBeNull(); expect(t.selected).toEqual([n.id]);
  expect(far(s.camera, t.camera), "stopping does not jump").toBeLessThan(0.001);
  expect(far(t.target, await where(page, n.id)), "the camera turns around the graph again").toBeGreaterThan(15);
  // Stopping explicit focus preserves selection. Escape restores and clears it.
  await page.getByRole("button", { name: "Reset the view" }).click(); await calm(page);
  await focus.click(); await page.waitForTimeout(90);
  await page.getByRole("button", {name:"Stop focusing"}).last().click();
  const c = await state(page); await page.waitForTimeout(700); s = await state(page);
  expect(s.flying).toBe(false); expect(s.focus).toBeNull(); expect(far(c.camera, s.camera)).toBeLessThan(0.5);
  // Deselecting ends a focus as well.
  await focus.click(); await calm(page);
  await click(page, await nothing(page));
  s = await state(page);
  expect(s.focus).toBeNull(); expect(s.selected).toEqual([]);
  expect(far(s.target, await where(page, n.id))).toBeGreaterThan(15);
  expect(most(items, await all(page))).toBeLessThan(0.001);
  await cameraIsFree(page);
});

test("a double click focuses, and Escape frees camera and selection together", async ({ page }) => {
  await open(page);
  const n = (await reachable(page))[0];
  await page.mouse.dblclick(n.x, n.y); await page.waitForTimeout(800); await calm(page);
  expect((await state(page)).focus).toBe(n.id);
  const g = page.getByTestId("graph-3d");
  await g.press("Escape"); await calm(page); expect((await state(page)).focus).toBeNull(); expect((await state(page)).selected).toEqual([]);
  // The item no longer sits in the middle while the view turns.
  const xs: number[] = [];
  for (let k = 0; k < 4; k++) { for (let i = 0; i < 4; i++) await g.press("ArrowRight"); xs.push((await page.evaluate((id) => (window as any).__space.screen(id), n.id)).x); }
  expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(60);
});

test("16 to 18: 2D and back, another page and back, nothing sticks", async ({ page }) => {
  await open(page);
  const n = (await reachable(page))[0];
  await click(page, n);
  await inspector(page).getByRole("button", { name: "Pin in place" }).click();
  await inspector(page).getByRole("button", { name: "Focus the camera on this" }).click(); await calm(page);
  await page.getByRole("radio", { name: "2D" }).click(); // 16
  await expect(page.getByTestId("graph")).toBeVisible();
  await page.getByRole("radio", { name: "3D" }).click();
  await expect.poll(async () => { const s = await state(page); return !!s && s.nodes > 20 && !s.settling; }, { timeout: 30_000 }).toBe(true); await calm(page);
  let s = await state(page);
  expect(s.focus).toBeNull(); expect(s.free).toBe(true); expect(s.selected).toEqual([]); expect(s.pinned).toEqual([n.id]); // chosen by the user, so kept
  await cameraIsFree(page);
  await page.getByRole("link", { name: "Timeline" }).click(); // 17
  await expect(page.locator("canvas[data-engine]")).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__space)).toBeUndefined();
  await page.getByRole("link", { name: "Knowledge graph" }).click();
  await expect.poll(async () => { const x = await state(page); return !!x && x.nodes > 20 && !x.settling; }, { timeout: 30_000 }).toBe(true); await calm(page);
  s = await state(page); // 18
  expect([s.selected, s.pinned, s.focus, s.holding, s.free]).toEqual([[], [], null, null, true]);
  await cameraIsFree(page);
});

test("touch: a tap selects, a finger on an item moves only that item", async ({ browser, baseURL }) => {
  const c = await browser.newContext({ baseURL, viewport: { width: 900, height: 900 }, hasTouch: true }), page = await c.newPage();
  await open(page);
  const n = (await reachable(page, { x0: 120, x1: 780, y0: 200, y1: 700 }))[0];
  await page.touchscreen.tap(n.x, n.y); await page.waitForTimeout(350);
  const s = await state(page);
  expect(s.selected).toEqual([n.id]); expect(s.free).toBe(true); expect(s.holding).toBeNull(); expect(s.pinned).toEqual([]);
  await c.close();
});

test("the constellation: turning over a star does not move or hold it", async ({ page }) => {
  await page.goto("/constellation");
  await expect.poll(async () => (await state(page))?.nodes ?? 0, { timeout: 90_000 }).toBeGreaterThan(50); await calm(page);
  const n = (await reachable(page))[0], items = await all(page), c = await state(page);
  await page.mouse.move(n.x, n.y); await page.mouse.down(); await page.mouse.move(n.x + 120, n.y + 30, { steps: 8 }); await page.mouse.up(); await calm(page);
  const s = await state(page);
  expect(far(c.camera, s.camera)).toBeGreaterThan(3); expect(most(items, await all(page))).toBeLessThan(0.001); expect(s.selected).toEqual([]);
});

test("presenting walks through the graph and gives everything back", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Present" }).click();
  const show = page.getByRole("dialog", { name: "Presentation" });
  await expect(show.getByRole("heading", { name: /items, .* connections/ })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main", exact: true })).toBeHidden();
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await state(page)).focus).not.toBeNull();
  await page.keyboard.press("Escape");
  await expect(show).toHaveCount(0); await calm(page);
  const s = await state(page);
  expect(s.focus).toBeNull(); expect(s.selected).toEqual([]);
  await expect(page.getByRole("navigation", { name: "Main", exact: true })).toBeVisible();
  await cameraIsFree(page);
});

test("deselecting during a jump releases the orbit target without moving nodes", async ({ page }) => {
  await open(page);
  const n = (await reachable(page))[0];
  await click(page, n);
  const items = await all(page);
  const stateAfter = await page.evaluate(id => {
    const space = (window as any).__space;
    space.goTo([id], 5000);
    space.setLook({ ...space.look, selected: new Set() });
    return space.state();
  }, n.id);
  expect(stateAfter.restoring).toBe(true);
  expect(stateAfter.focus).toBeNull();
  expect(stateAfter.pinned).toEqual([]);
  await page.evaluate(() => {
    const space = (window as any).__space;
    space.orbit(0.2, 0.1);
    space.pan(8, 4);
    space.zoom(1.1);
  });
  expect(most(items, await all(page))).toBeLessThan(0.001);
});

test("switching nodes and clicking the selected item restores the original pose", async ({page})=>{
  await open(page);
  const origin = await state(page);
  await click(page,(await reachable(page))[0]); await calm(page);
  const id=(await state(page)).selected[0];
  const next=(await reachable(page)).find(n=>n.id!==id)!;
  await click(page,next); await calm(page);
  expect((await state(page)).selected).toEqual([next.id]);
  const pos=await page.evaluate(i=>(window as any).__space.screen(i),next.id);
  await click(page,pos); await calm(page);
  const final=await state(page);
  expect(final.selected).toEqual([]);
  for(const key of ["camera","rotation","target"]) expect(far(origin[key],final[key])).toBeLessThan(0.001);
});
