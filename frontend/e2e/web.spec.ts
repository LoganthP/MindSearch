import { expect, test, type Page } from "@playwright/test";

/** Web search in the interface, with a stand-in for the search engine (see
 *  search_double.py), so that errors, paging and cancelling can be tested. */
test.skip(!!process.env.MINDSEARCH_TEST_SEARXNG, "these need the stand-in");
const PORT = Number(process.env.MINDSEARCH_E2E_PORT ?? 8099) + 1;
const H = { "X-MindSearch": "1" };
const web = (p: Page) => p.getByRole("region", { name: "Results from the web" });
const cards = (p: Page) => web(p).getByRole("article");
const sent = async (p: Page) => (await (await p.request.get(`http://127.0.0.1:${PORT}/seen`)).json()) as Record<string, any>[];
const history = async (p: Page, q = "") => (await (await p.request.get(`/api/search/history?limit=200${q}`)).json()) as any[];
async function search(p: Page, q: string, where: "The web" | "Both" | "My files" = "The web") {
  await p.goto("/");
  await p.getByRole("radiogroup", { name: "Where to search" }).getByRole("radio", { name: where }).click();
  await p.locator("[data-search]").fill(q); await p.keyboard.press("Enter");
}
test.beforeAll(async ({ request }) => {
  test.setTimeout(300_000);
  // Keep the stand-in isolated. Simulated outages must not send fixture queries to real APIs.
  await request.patch("/api/settings",{headers:H,data:{web_disabled:["open"]}});
  if (!(await (await request.get("/api/folders")).json()).length) { const r = await (await request.get("/api/folders/browse")).json(); await request.post("/api/folders", { headers: H, data: { path: r.folders[0].path } }); }
  await expect.poll(async () => { const s = (await (await request.get("/api/stats")).json()).status; return (s.indexed ?? 0) > 100 && !s.pending; }, { timeout: 280_000, intervals: [1500] }).toBe(true);
});

test("searching my files asks no search engine", async ({ page }) => {
  const n = (await sent(page)).length;
  await search(page, "tomato leaf disease", "My files");
  await expect(page.locator("[role=option][id^=result-]").first()).toBeVisible();
  await expect(web(page)).toHaveCount(0);
  expect((await sent(page)).length).toBe(n);
});

test("results, their reasons, more of them, and no page twice", async ({ page }) => {
  await search(page, "solar pumps");
  await expect(cards(page)).toHaveCount(9);
  await expect(web(page)).toContainText("1 duplicate merged");
  const first = cards(page).first();
  await expect(first).toContainText(/(alpha|beta)\.example\.org|gamma\.example\.net/);
  await expect(first).toContainText("In the title: solar, pumps");
  const link = first.getByRole("link");
  await expect(link).toHaveAttribute("target", "_blank"); await expect(link).toHaveAttribute("rel", /noreferrer/);
  expect(await link.getAttribute("href")).not.toContain("utm_"); // the tracking part is gone
  await page.getByRole("button", { name: "More results" }).click(); await expect(cards(page)).toHaveCount(18);
  await page.getByRole("button", { name: "More results" }).click(); await expect(cards(page)).toHaveCount(27);
  const urls = await cards(page).getByRole("heading").getByRole("link").evaluateAll((l) => l.map((a) => (a as HTMLAnchorElement).href));
  expect(new Set(urls).size).toBe(27);
  await page.getByRole("button", { name: "1 engine did not answer" }).click();
  await expect(page.getByRole("menu")).toContainText("four");
});

test("only the words and choices of a search are sent", async ({ page }) => {
  await search(page, "privacy of notes");
  await expect(cards(page).first()).toBeVisible();
  const last = (await sent(page)).at(-1)!;
  expect(last.q).toBe("privacy of notes");
  expect(Object.keys(last).filter((k) => k !== "headers").sort()).toEqual(["categories", "format", "language", "pageno", "q", "safesearch"]);
  expect(JSON.stringify(last.headers).toLowerCase()).not.toMatch(/cookie|referer|localhost:8099/);
});

test("categories, filters, order and address", async ({ page }) => {
  await search(page, "wind turbines");
  await expect(cards(page).first()).toBeVisible();
  await web(page).getByRole("radio", { name: "Academic" }).click();
  await expect.poll(async () => (await sent(page)).at(-1)!.categories).toBe("science");
  await expect(page).toHaveURL(/academic/);
  await web(page).getByRole("radio", { name: "All" }).click();
  await web(page).getByRole("button", { name: /Any time/ }).click(); await page.getByRole("menuitemcheckbox", { name: "Past week" }).click();
  await expect.poll(async () => (await sent(page)).at(-1)!.time_range).toBe("week");
  await web(page).getByRole("button", { name: "Clear time" }).click();
  await web(page).getByRole("button", { name: /Any language/ }).click(); await page.getByRole("menuitemcheckbox", { name: "Hindi" }).click();
  await expect.poll(async () => (await sent(page)).at(-1)!.language).toBe("hi");
  await web(page).getByRole("button", { name: "Clear language" }).click();
  await web(page).getByRole("button", { name: /Safe search/ }).first().click(); await page.getByRole("menuitemcheckbox", { name: "Strict" }).click();
  await expect.poll(async () => (await sent(page)).at(-1)!.safesearch).toBe("2");
  await web(page).getByRole("button", { name: "Clear safe search" }).click();
  await cards(page).filter({ hasText: "beta.example.org" }).first().getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Search only beta.example.org" }).click();
  await expect.poll(() => cards(page).count()).toBe(3);
  for (const c of await cards(page).all()) await expect(c).toContainText("beta.example.org");
  await web(page).getByRole("button", { name: "Clear websites" }).click();
  await expect(cards(page)).toHaveCount(9);
  await web(page).getByRole("button", { name: "Most relevant" }).click(); await page.getByRole("menuitemcheckbox", { name: "Newest first" }).click();
  await expect(page).toHaveURL(/date/);
  await expect(cards(page)).toHaveCount(9);
  const dates = await cards(page).evaluateAll((l) => l.map((a) => a.textContent!.match(/\d{1,2} (\w{3})\w* 2026/)?.[1] ?? null));
  const months = dates.filter(Boolean).map((m) => "JanFebMarAprMayJunJulAugSepOctNovDec".indexOf(m!));
  expect(months.length).toBeGreaterThan(3); expect(months).toEqual([...months].sort((a, b) => b - a));
  await page.reload(); // everything is in the address
  await expect(web(page).getByRole("button", { name: "Newest first" })).toBeVisible(); await expect(cards(page)).toHaveCount(9);
});

test("a search can be stopped and made again", async ({ page }) => {
  await search(page, "slowly now");
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Search stopped" })).toBeVisible();
  await page.getByRole("button", { name: "Search again" }).click();
  await expect(cards(page).first()).toBeVisible({ timeout: 15_000 });
});

test("problems are told apart, and nothing is made up", async ({ page }) => {
  await search(page, "nothing here"); await expect(page.getByRole("heading", { name: "No pages found" })).toBeVisible();
  await page.goto(`/?q=silent+engines&on=web&w=${encodeURIComponent('{"provider":"searxng"}')}`); await expect(page.getByRole("heading", { name: "The search engines did not answer" })).toBeVisible();
  const provider = async () => { await page.goto(`/?q=${encodeURIComponent("busy engines")}&on=web&w=${encodeURIComponent('{"provider":"searxng"}')}`); };
  await provider(); await expect(page.getByRole("heading", { name: "The search service asks for a pause" })).toBeVisible();
  await page.waitForTimeout(1100); // test server requests a one-second cooldown
  await page.goto(`/?q=broken+engine&on=web&w=${encodeURIComponent('{"provider":"searxng"}')}`); await expect(page.getByRole("heading", { name: "The search service could not be reached" })).toBeVisible();
  await expect(cards(page)).toHaveCount(0);
  await page.goto(`/?q=anything&on=web&w=${encodeURIComponent('{"provider":"brave"}')}`); await expect(page.getByRole("heading", { name: "This search service needs a key" })).toBeVisible();
  await page.getByRole("button", { name: "Open settings" }).click(); await expect(page).toHaveURL(/settings\/web/);
  const failed = (await history(page)).find((h) => h.query === "broken engine"); expect(failed.status).toBe("failed");
});

test("files and web side by side, kept apart, and one entry in the history", async ({ page }) => {
  await search(page, "tomato leaf disease", "Both");
  const mine = page.getByRole("region", { name: "Results from your files" });
  await expect(mine).toContainText("Proposal.pdf"); await expect(mine).not.toContainText("example.org");
  await expect(cards(page).first()).toBeVisible(); await expect(web(page)).not.toContainText("Proposal.pdf");
  const h = (await history(page)).filter((x) => x.query === "tomato leaf disease" && x.scope === "both");
  expect(h).toHaveLength(1); expect(h[0].result_count).toBeGreaterThan(0); expect(h[0].web_count).toBe(9);
  await mine.getByRole("button", { name: /Show (all|only)/ }).click();
  await expect(web(page)).toHaveCount(0);
});

test("save a page, collect it, and find both again", async ({ page }) => {
  await search(page, "rain gauges");
  const c = cards(page).first(), title = (await c.getByRole("heading").innerText()).trim();
  await c.getByRole("button", { name: "Save" }).click();
  await expect(c.getByRole("button", { name: "Saved" })).toBeVisible();
  await c.getByRole("button", { name: "Collect" }).click();
  await page.getByLabel("New collection name").fill("Weather station"); await page.getByRole("button", { name: "Create" }).click(); await expect(page.getByText("Created Weather station")).toBeVisible();
  await page.goto("/collections?view=pages");
  await expect(page.getByRole("region", { name: "Web pages" })).toContainText(title); await expect(page.getByRole("button", { name: "Weather station" })).toBeVisible();
  await page.getByRole("button", { name: "Weather station" }).click();
  await expect(page.getByRole("region", { name: "Web pages" })).toContainText(title);
  await page.getByRole("region", { name: "Web pages" }).getByRole("button", { name: `Actions for ${title}` }).or(page.getByRole("region", { name: "Web pages" }).getByRole("button", { name: "More actions" })).first().click();
  await page.getByRole("menuitem", { name: "Take out of this collection" }).click();
  await expect(page.getByRole("region", { name: "Web pages" })).toHaveCount(0);
  await page.goto("/collections?view=pages"); await expect(page.getByText(title)).toBeVisible(); // still saved
});

test("history: searches come back after a reload, can be found, named, repeated and deleted", async ({ page }) => {
  await search(page, "copper roofs"); await expect(cards(page).first()).toBeVisible();
  await page.goto("/activity");
  const past = page.getByRole("region", { name: "Search history" });
  await past.getByLabel("Find an earlier search").fill("copper");
  await expect(past.getByRole("listitem").filter({ hasText: "copper roofs" })).toHaveCount(1);
  await past.getByText("copper roofs").hover(); await past.getByRole("button", { name: "Rename “copper roofs”" }).click();
  await page.getByLabel("Name for this search").fill("Roof ideas"); await page.keyboard.press("Enter");
  await expect(past.getByText("Roof ideas")).toBeVisible();
  await page.reload();
  await past.getByRole("button", { name: "Everywhere" }).click(); await page.getByRole("menuitemcheckbox", { name: "The web" }).click();
  await past.getByText("Roof ideas").first().click();
  await expect(page).toHaveURL(/q=copper\+roofs&on=web/); await expect(cards(page).first()).toBeVisible();
  await page.goto("/activity"); await past.getByText("Roof ideas").first().hover(); await past.getByRole("button", { name: "Forget “copper roofs”" }).first().click();
  await expect(past.getByText("Roof ideas")).toHaveCount(0);
  expect((await history(page)).some((h) => h.query === "copper roofs")).toBe(false);
});

test("the menu leads back to the search and the conversation that were open", async ({ page }) => {
  await search(page, "paper making"); await expect(cards(page).first()).toBeVisible();
  const at = page.url();
  await page.getByRole("link", { name: "Timeline" }).click(); await page.getByRole("link", { name: "Search", exact: true }).click();
  await expect(page).toHaveURL(at); await expect(cards(page).first()).toBeVisible();
  await page.getByRole("link", { name: "Search", exact: true }).click(); await expect(page).toHaveURL(/\/$/); // once more goes to the start page
  await page.goto("/ask"); await page.getByLabel("Your question").fill("How far must wind turbines be from homes?"); await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/ask\/\d+/); const talk = page.url();
  await page.getByRole("link", { name: "Timeline" }).click(); // leaves while it is being answered
  await page.getByRole("link", { name: "Ask", exact: true }).click(); await expect(page).toHaveURL(talk);
  await expect(page.getByRole("article")).toHaveCount(1, { timeout: 20_000 });
  await page.reload(); await expect(page.getByRole("article")).toHaveCount(1); await expect(page.getByRole("heading", { name: "How far must wind turbines be from homes?" })).toHaveCount(1);
});

test("watching a topic is something the user starts and stops", async ({ page }) => {
  await page.goto("/collections?view=topics");
  await expect(page.getByRole("heading", { name: "You are not watching anything" })).toBeVisible();
  await page.getByLabel("Topic to watch").fill("harbour cranes"); await page.getByLabel("Look in").selectOption("general"); await page.getByRole("button", { name: "Watch", exact: true }).click();
  await expect(page.getByRole("heading", { name: "harbour cranes" })).toBeVisible();
  await expect(page.getByText(/\d new/)).toHaveCount(0); // what is there now is not news
  await page.getByRole("button", { name: /Show \d+ pages/ }).click(); await expect(page.getByText(/Harbour cranes explained/).first()).toBeVisible();
  await page.getByRole("button", { name: "Look now" }).click(); await expect(page.getByText("Nothing new")).toBeVisible();
  await page.getByRole("button", { name: "Stop watching" }).click(); await expect(page.getByRole("heading", { name: "You are not watching anything" })).toBeVisible();
});

test("switched off, nothing is asked and the page says so", async ({ page }) => {
  await page.goto("/settings/web"); await page.getByRole("switch", { name: "Allow web search" }).click();
  await expect(page.getByRole("switch", { name: "Allow web search" })).toHaveAttribute("aria-checked", "false");
  const n = (await sent(page)).length;
  try {
    await page.goto("/?q=harbour&on=web"); await expect(page.getByRole("heading", { name: "Searching the web is switched off" })).toBeVisible();
    expect((await sent(page)).length).toBe(n);
  } finally { await page.request.patch("/api/settings", { headers: H, data: { web_enabled: true } }); }
});

test("addresses inside this computer or network cannot be read", async ({ page }) => {
  for (const url of ["http://127.0.0.1:8099/api/stats", "http://localhost/", "http://169.254.169.254/latest/meta-data", "http://192.168.1.1/", "file:///etc/passwd", "http://[::1]/"]) {
    const r = await page.request.post("/api/web/page", { headers: H, data: { url } });
    expect(r.status(), url).toBeGreaterThanOrEqual(400); expect(JSON.stringify(await r.json())).not.toMatch(/indexed|root:/);
  }
});

test("no field is off the page on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ["/?q=solar+pumps&on=web", "/?q=tomato&on=both", "/collections?view=pages", "/collections?view=topics", "/settings/web", "/ask?on=web", "/activity", "/indexing"]) {
    await page.goto(path); await page.waitForTimeout(700);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), path).toBeLessThanOrEqual(0);
    expect(await page.evaluate(() => { const m = document.querySelector("main .overflow-y-auto") as HTMLElement | null; return m ? m.scrollWidth - m.clientWidth : 0; }), path).toBeLessThanOrEqual(1);
  }
});

test.afterAll(async ({request})=>{ await request.patch("/api/settings",{headers:H,data:{web_disabled:[]}}); });
