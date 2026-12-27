import { expect, test } from "@playwright/test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Looking after the index and what the user built, and what is covered. */
const H = { "X-MindSearch": "1" };
const dir = join(tmpdir(), "mindsearch-e2e", "library", "Zz private");
test.beforeAll(async ({ request }) => {
  test.setTimeout(300_000);
  if (!(await (await request.get("/api/folders")).json()).length) { const r = await (await request.get("/api/folders/browse")).json(); await request.post("/api/folders", { headers: H, data: { path: r.folders[0].path } }); }
  await expect.poll(async () => { const s = (await (await request.get("/api/stats")).json()).status; return (s.indexed ?? 0) > 100 && !s.pending; }, { timeout: 280_000, intervals: [1500] }).toBe(true);
});

test("the index can be checked, runs show what they did, a backup can be made", async ({ page }) => {
  await page.goto("/indexing");
  const health = page.locator("section").filter({ has: page.getByRole("heading", { name: "Health of the index" }) });
  await health.getByRole("button", { name: "Check", exact: true }).click();
  await expect(page.getByText("Everything fits together")).toBeVisible();
  await expect(health).toContainText("Word index matches the passages"); await expect(health.getByRole("button", { name: "Repair" })).toHaveCount(0);
  const run = page.getByRole("button", { name: /^Finished/ }).last(); await run.scrollIntoViewIfNeeded(); await run.click();
  await expect(page.getByText("Passages made")).toBeVisible(); await expect(page.getByText("Vectors calculated")).toBeVisible();
  await page.goto("/settings/storage"); await page.getByRole("button", { name: "Back up" }).click();
  await expect(page.getByText("made by you").first()).toBeVisible();
});

test("private details are covered until the user asks for them", async ({ page }) => {
  mkdirSync(dir, { recursive: true });
  // A number from the documentation of card schemes, not anybody's card.
  writeFileSync(join(dir, "Holiday cards.txt"), "For the lighthouse holiday. The card is 4111 1111 1111 1111 and the password: Lighthouse#42 for the booking.");
  try {
    await page.request.post("/api/index/scan", { headers: H });
    await expect.poll(async () => Object.keys(await (await page.request.get("/api/files/private")).json()).length, { timeout: 30_000 }).toBe(1);
    const [id, kinds] = Object.entries(await (await page.request.get("/api/files/private")).json())[0]; expect(kinds).toEqual(["card number", "password"]);
    const small = JSON.stringify(await (await page.request.get(`/api/files/excerpts?ids=${id}`)).json()); expect(small).not.toContain("4111"); expect(small).not.toContain("Lighthouse#42"); expect(small).toContain("•");
    await page.goto("/?q=lighthouse+holiday"); await expect(page.locator(`#result-${id}`)).toContainText("•••• ••••"); await expect(page.locator(`#result-${id}`)).not.toContainText("4111"); await page.locator(`#result-${id}`).click();
    const drawer = page.getByRole("complementary", { name: "Preview" });
    await expect(drawer.getByRole("heading", { name: "This file may contain private details" })).toBeVisible(); await expect(drawer).not.toContainText("4111 1111");
    await drawer.getByRole("button", { name: "Show it" }).click(); await expect(drawer).toContainText("4111 1111");
  } finally { rmSync(dir, { recursive: true, force: true }); await page.request.post("/api/index/scan", { headers: H }); }
});

test("every connection on the start page opens its evidence", async ({ page }) => {
  await page.goto("/");
  const cards = page.getByRole("button", { name: /^Evidence/ });
  await expect(cards.first()).toBeVisible();
  for (let i = 0; i < await cards.count(); i++) {
    await cards.nth(i).click();
    const d = page.getByRole("dialog"); await expect(d.getByRole("heading", { name: "Files" })).toBeVisible(); await expect(d.getByRole("listitem").first()).toBeVisible();
    await expect(d.getByText("undefined")).toHaveCount(0);
    await page.keyboard.press("Escape"); await expect(d).toHaveCount(0);
  }
});
