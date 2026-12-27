import { expect, test } from "@playwright/test";

/** The same interface with real search engines and real websites. Runs only
 *  when MINDSEARCH_TEST_SEARXNG points to a SearXNG that allows JSON. */
test.skip(!process.env.MINDSEARCH_TEST_SEARXNG, "needs a SearXNG and the internet");
test.setTimeout(90_000);
const web = (p: import("@playwright/test").Page) => p.getByRole("region", { name: "Results from the web" });

test("finds real pages and reads one", async ({ page }) => {
  await page.goto("/?q=knowledge+graph+wikipedia&on=web");
  await expect(web(page).getByRole("article").first()).toBeVisible({ timeout: 30_000 });
  const wiki = web(page).getByRole("article").filter({ hasText: "wikipedia.org" }).first();
  await wiki.getByRole("button", { name: "Read here" }).click();
  const page_ = page.getByRole("complementary", { name: "Web page" });
  await expect(page_).toContainText("From the web"); await expect(page_).toContainText(/graph-structured|entities/, { timeout: 30_000 });
  expect(await page_.locator("script, iframe, form").count()).toBe(0);
  await page.keyboard.press("Escape"); await expect(page_).toHaveCount(0);
});
test("pictures come through MindSearch, not from other websites", async ({ page }) => {
  const outside: string[] = [];
  page.on("request", (r) => { if (!r.url().startsWith("http://127.0.0.1") && !r.url().startsWith("data:") && !r.url().startsWith("blob:")) outside.push(r.url()); });
  await page.goto(`/?q=tomato+leaf&on=web&w=${encodeURIComponent('{"category":"images"}')}`);
  await expect.poll(() => web(page).locator("li img").evaluateAll((l) => l.filter((i) => (i as HTMLImageElement).naturalWidth > 0).length), { timeout: 40_000 }).toBeGreaterThan(5);
  expect(outside).toEqual([]);
});
test("answers from websites, with their addresses", async ({ page }) => {
  await page.goto("/ask?on=web"); await page.getByLabel("Your question").fill("What is a knowledge graph?"); await page.keyboard.press("Enter");
  await expect(page.getByRole("article")).toHaveCount(1, { timeout: 60_000 });
  const src = page.getByRole("complementary", { name: "Sources" });
  await expect(src.getByRole("link", { name: "Open website" }).first()).toHaveAttribute("href", /^https?:\/\//);
  await expect(page.getByText(/Read \d+ pages? of \d+ found through/)).toBeVisible();
});
