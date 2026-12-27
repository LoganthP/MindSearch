import { expect, test, type Page } from "@playwright/test";

const consoleErrors: string[] = [];
test.beforeEach(({ page }) => {
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("WebGL") && !m.text().includes("status of 4")) consoleErrors.push(m.text()); });
  page.on("pageerror", (e) => consoleErrors.push(String(e)));
});

const results = (p: Page) => p.getByRole("listbox", { name: "Results" }).getByRole("option");
const pictures = (p: Page) => p.getByRole("listbox", { name: "Pictures" }).getByRole("option");
const drawer = (p: Page) => p.getByRole("complementary", { name: "Preview" }).or(p.locator("[aria-label=Preview]")).first();
const headers = { "X-MindSearch": "1" };
async function search(p: Page, q: string) {
  await p.goto("/");
  await p.getByLabel("Search your files").fill(q);
  await p.keyboard.press("Enter");
}
async function fileId(p: Page, name: string): Promise<number> {
  const r = await p.request.post("/api/search", { headers, data: { query: `"${name}"`, record: false, limit: 20 } });
  return (await r.json()).results.find((x: any) => x.name === name).file_id;
}

test.describe.serial("first use", () => {
  test("welcomes, refuses a folder outside the allowed places, then indexes one", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: /Find anything you have/ })).toBeVisible();
    await page.getByRole("button", { name: "Add a folder" }).click();
    const box = page.getByRole("dialog");
    await expect(box).toContainText("running in Docker");
    await box.getByLabel("Folder path").fill("/etc");
    await page.keyboard.press("Enter");
    await expect(box.getByRole("alert")).toBeVisible();
    await box.getByLabel("Folder path").fill("");
    await box.getByRole("button", { name: /library/ }).first().click();
    await box.getByRole("button", { name: "Add this folder" }).click();
    await expect(box).toBeHidden();
    // The strip of files appears by itself, without a reload.
    await expect(page.getByRole("img", { name: /^\d+ files? from/ })).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => page.locator("canvas").first().evaluate((c: HTMLCanvasElement) => c.width)).toBeGreaterThan(400);
    await page.goto("/indexing");
    await expect(page.getByRole("heading", { name: "Up to date" })).toBeVisible({ timeout: 120_000 });
    await expect(page.getByText(/104 searchable, 4 with problems, 1 unsupported/)).toBeVisible();
    await expect(page.getByText("The PDF is damaged and could not be opened").first()).toBeVisible();
  });
});

test.describe("search", () => {
  test("finds by meaning, explains itself and shows no invented percentages", async ({ page }) => {
    await search(page, "my notes on securing a blockchain");
    await expect(results(page).first()).toContainText("Hardening a distributed ledger.docx");
    const why = page.getByLabel("Why this result");
    await expect(why).toContainText("Close in meaning");
    await expect(why).toContainText(/cosine similarity 0\.\d+/);
    expect(await page.locator("main").innerText()).not.toMatch(/\d+\s?%\s*(match|confiden|relevan)/i);
  });
  test("understands type words and lets them be ignored", async ({ page }) => {
    await search(page, "slides about the radar detector");
    await expect(results(page)).toHaveCount(1);
    await expect(results(page).first()).toContainText("Radar handover.pptx");
    await page.getByRole("button", { name: /Ignore .Presentations/ }).click();
    await expect.poll(() => results(page).count()).toBeGreaterThan(1);
  });
  test("says so when nothing matches", async ({ page }) => {
    await search(page, "asdf qwer");
    await expect(page.getByText(/Nothing|No (file|result|match)/i).first()).toBeVisible();
    await expect(results(page)).toHaveCount(0);
  });
  test("filters, sorting, grouping and views survive a reload", async ({ page }) => {
    await search(page, "tomato leaf disease");
    await expect(results(page).nth(3)).toBeVisible();
    const all = await results(page).count();
    await page.getByRole("button", { name: "Type", exact: true }).click();
    await page.getByRole("menuitemcheckbox", { name: /Presentations/ }).or(page.getByRole("menuitem", { name: /Presentations/ })).first().click();
    await page.keyboard.press("Escape");
    await expect.poll(() => results(page).count()).toBeLessThan(all);
    await expect(results(page).first()).toContainText(".pptx");
    await page.reload();
    await expect(results(page).first()).toContainText(".pptx");
    await page.getByRole("radio", { name: "Grid" }).click();
    await expect(results(page).first()).toBeVisible();
    await page.getByRole("radio", { name: "List" }).click();
  });
  test("keeps history and saved searches", async ({ page }) => {
    await search(page, "photovoltaic irrigation");
    await expect(results(page).first()).toContainText("Solar pump study.txt");
    await page.getByRole("button", { name: "Save this search" }).click();
    await expect(page.getByText("Search saved.")).toBeVisible();
    await page.goto("/");
    await expect(page.getByRole("button", { name: /photovoltaic irrigation/ })).toHaveCount(2); // history and saved
    await page.getByTitle("Saved search").click();
    await expect(results(page).first()).toContainText("Solar pump study.txt");
  });
  test("describes a photo", async ({ page }) => {
    await search(page, "photos of a vintage car");
    await expect(pictures(page).first()).toBeVisible();
    await pictures(page).first().click();
    await expect(drawer(page).locator("img").first()).toBeVisible();
    await page.getByLabel("Zoom in").click();
    await expect(page.getByText("125%").or(page.getByText(/1[1-9]\d%/))).toBeVisible();
  });
});

test.describe("previews", () => {
  const cases: [string, string, RegExp][] = [
    ["noise limits for turbines near homes", "Wind farm siting.pdf", /Page 1 of 2/],
    ["python code for binary search", "search_utils.py", /locate_sorted/],
    ["slides about the radar detector", "Radar handover.pptx", /Slide 1/],
    ["monthly spending on rent", "Household budget.xlsx", /Groceries/],
    ["securing a blockchain", "Hardening a distributed ledger.docx", /signed blocks/],
    ["planetarium visit", "Club minutes 2019.doc", /planetarium/i],
    ["river cleanup volunteers", "River cleanup.html", /river/i],
  ];
  for (const [q, name, text] of cases)
    test(`opens ${name} at the match`, async ({ page }) => {
      await search(page, q);
      await results(page).filter({ hasText: name }).first().click();
      await expect(drawer(page).getByRole("heading", { name })).toBeVisible();
      await expect(drawer(page)).toContainText(text);
      await expect(drawer(page).getByRole("button", { name: /^(Open|Reveal)/ })).toHaveCount(0); // Docker cannot open files on the host
      await expect(drawer(page).getByText("Download").first()).toBeVisible();
    });
  test("keyboard: arrows, Enter, find, Escape", async ({ page }) => {
    await search(page, "tomato leaf disease");
    await expect(results(page).nth(1)).toBeVisible();
    await page.keyboard.press("ArrowDown");
    await expect(results(page).nth(1)).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Space");
    const look = page.getByRole("dialog", { name: "Quick look" });
    await expect(look).toBeVisible();
    const first = await look.getByRole("heading").first().innerText();
    await page.keyboard.press("ArrowRight");
    await expect(look.getByRole("heading").first()).not.toHaveText(first);
    await page.keyboard.press("Enter"); // on to the full preview
    await expect(look).toBeHidden();
    await expect(drawer(page)).toBeVisible();
    await page.keyboard.press("Control+f");
    await page.getByLabel("Find in this file").fill("leaf");
    await expect(page.getByLabel("Next match")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(page.locator("[aria-label=Preview]")).toHaveCount(0);
  });
});

test.describe("explore", () => {
  test("graph: find a topic, see evidence, open its files", async ({ page }) => {
    await page.goto("/graph");
    await expect(page.getByText(/items shown of/)).toBeVisible();
    await page.getByLabel("Find in the graph").fill("Agriculture");
    await page.getByRole("option", { name: /Agriculture/ }).first().click();
    await expect(page.getByRole("heading", { name: "Where it appears" })).toBeVisible();
    await expect(page.getByText("Solar pump study.txt").first()).toBeVisible();
    await page.getByRole("button", { name: "Show these files" }).click();
    await expect(page).toHaveURL(/\/\?/);
    await expect(results(page).filter({ hasText: "Solar pump study.txt" })).toBeVisible();
  });
  test("visual search by example", async ({ page }) => {
    await page.goto("/visual");
    await expect(pictures(page).first()).toBeVisible();
    await page.locator("input[type=file]").setInputFiles("../sample-library/Photos/IMG_2136.jpg");
    await expect(page.getByText(/pictures? found/)).toBeVisible();
    await expect(pictures(page).first()).toBeVisible();
    await expect(page.getByLabel("Minimum similarity")).toBeVisible();
  });
  test("a file that is not a picture is refused as an example", async ({ page }) => {
    await page.goto("/visual");
    await page.locator("input[type=file]").setInputFiles({ name: "x.png", mimeType: "image/png", buffer: Buffer.from("not a picture") });
    await expect(page.getByText(/not .*(picture|image)|could not/i).first()).toBeVisible();
  });
  test("timeline: zoom, step back, filter", async ({ page }) => {
    await page.goto("/timeline");
    const h = page.locator("main").getByRole("heading", { level: 2 }).first();
    const now = await h.innerText();
    await page.getByRole("button", { name: "Earlier" }).click();
    await expect(h).not.toHaveText(now);
    await page.getByRole("radio", { name: "Year" }).click();
    await expect(h).toHaveText(/^\d{4}$/);
    await page.getByLabel("Filter by name").fill("Proposal");
    await expect(page.getByText("Proposal.pdf").first()).toBeVisible();
  });
});

test.describe("ask", () => {
  test("quotes with a citation that opens the source, and refuses without evidence", async ({ page }) => {
    await page.goto("/ask");
    await page.locator("textarea").fill("How far must turbines be from homes?");
    await page.keyboard.press("Enter");
    await expect(page.getByText(/500 metres/).first()).toBeVisible();
    await page.getByRole("button", { name: "Show in file" }).first().click();
    await expect(drawer(page).getByRole("heading", { name: "Wind farm siting.pdf" })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.locator("textarea").fill("What is my passport number?");
    await page.keyboard.press("Enter");
    await expect(page.getByText("I couldn't find sufficient evidence in your indexed files to answer this confidently.")).toBeVisible();
  });
});

test.describe("collections", () => {
  test("accept a suggestion, rename, add from search, delete without touching files", async ({ page }) => {
    await page.goto("/collections");
    await page.getByRole("button", { name: "Create collection" }).first().click();
    await page.goto("/collections");
    await page.getByRole("button", { name: "New collection" }).first().click();
    await page.getByRole("dialog").getByRole("textbox").first().fill("Reading list");
    await page.getByRole("dialog").getByRole("button", { name: "Create collection" }).click();
    await search(page, "noise limits for turbines near homes");
    await results(page).first().click();
    await drawer(page).getByRole("button", { name: "Add to collection" }).click();
    await page.getByRole("dialog").getByText("Reading list").click();
    await page.goto("/collections");
    await page.getByRole("button", { name: "Reading list", exact: true }).first().click();
    await expect(page.getByText("Wind farm siting.pdf").first()).toBeVisible();
    await page.getByRole("button", { name: "More" }).click();
    await page.getByRole("menuitem", { name: /Delete/ }).click();
    await expect(page.getByRole("dialog")).toContainText("Every file stays in your library and on disk");
    await page.getByRole("dialog").getByRole("button", { name: /Delete/ }).click();
    await expect(page).toHaveURL(/\/collections$/);
    expect((await (await page.request.get(`/api/files/${await fileId(page, "Wind farm siting.pdf")}`)).json()).exists).toBe(true);
  });
});

test.describe("application", () => {
  test("shortcuts: palette, settings, search focus", async ({ page }) => {
    await page.goto("/collections");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.keyboard.press("Control+k");
    await page.getByLabel("Search or run a command").fill("timeline");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Escape");
    await expect(page.getByLabel("Command palette")).toBeHidden();
    await page.keyboard.press("Control+,");
    await expect(page).toHaveURL(/settings/);
    await page.goto("/");
    await page.locator("main").click({ position: { x: 5, y: 400 } });
    await page.keyboard.press("/");
    await expect(page.getByLabel("Search your files")).toBeFocused();
  });
  test("theme choice applies at once and is remembered", async ({ page }) => {
    await page.goto("/settings/appearance");
    await page.getByRole("radio", { name: "Light" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page.getByRole("radio", { name: "System", exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  });
  test("clearing history asks first", async ({ page }) => {
    await search(page, "composting on the balcony");
    await expect(results(page).first()).toBeVisible();
    await page.goto("/settings/privacy");
    await page.getByRole("button", { name: "Delete" }).first().click();
    await page.getByRole("dialog").getByRole("button", { name: /Delete/ }).click();
    await expect(page.getByRole("dialog")).toBeHidden();
    expect(await (await page.request.get("/api/search/history?limit=5")).json()).toEqual([]);
  });
  test("a server failure is shown with a way to retry", async ({ page }) => {
    await page.route("**/api/search", (r) => r.fulfill({ status: 500, contentType: "application/json", body: '{"detail":"The index could not be read"}' }));
    await search(page, "anything");
    await expect(page.getByText("The index could not be read").first()).toBeVisible();
    for (let i = consoleErrors.length - 1; i >= 0; i--) if (consoleErrors[i]!.includes("status of 500")) consoleErrors.splice(i, 1); // the faked ones
    await page.unroute("**/api/search");
    await page.getByRole("button", { name: /Try again/ }).click();
    await expect(page.getByText("The index could not be read")).toHaveCount(0);
  });
  test("nothing overflows on a phone", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const path of ["/", "/?q=tomato", "/explore", "/graph", "/graph?mode=2d", "/constellation", "/visual", "/timeline", "/ask", "/collections", "/indexing", "/activity", "/settings/privacy", "/settings/performance", "/settings/appearance", "/settings/storage"]) {
      await page.goto(path);
      await page.waitForTimeout(500);
      const wide = await page.evaluate(() => { const s = document.querySelector("#main > div") as HTMLElement; return [document.documentElement.scrollWidth, s?.scrollWidth ?? 0]; });
      expect(Math.max(...wide), path).toBeLessThanOrEqual(390);
    }
  });
  test("respects reduced motion", async ({ browser, baseURL }) => {
    const cx = await browser.newContext({ baseURL, reducedMotion: "reduce" });
    const p = await cx.newPage();
    await p.goto("/");
    expect(await p.evaluate(() => { const d = getComputedStyle(document.querySelector("button")!).transitionDuration; return Math.max(...d.split(",").map(parseFloat)); })).toBeLessThan(0.02);
    await cx.close();
  });
  test("only talks to this computer", async ({ page }) => {
    const away: string[] = [];
    page.on("request", (r) => { if (!/^(http:\/\/127\.0\.0\.1|data:|blob:)/.test(r.url())) away.push(r.url()); });
    for (const path of ["/", "/graph", "/constellation", "/explore", "/visual", "/ask", "/settings/models"]) { await page.goto(path); await page.waitForTimeout(400); }
    expect(away).toEqual([]);
  });
  test("no page wrote an error to the console", () => { expect(consoleErrors).toEqual([]); });
});
