import {test,expect} from "@playwright/test";

test("System follows the OS and explicit appearance survives routes and reload",async({page})=>{
  test.setTimeout(240000);
  const html=page.locator("html");
  const choose=async(name:string)=>{
    await page.getByRole("button",{name:/^Theme, /}).first().click();
    const option=page.getByRole("menuitemradio",{name});
    await expect(option).toBeVisible();
    await Promise.all([page.waitForResponse(r=>r.url().endsWith("/api/settings")&&r.request().method()==="PATCH"&&r.ok()),option.click()]);
  };
  await page.goto("/");
  await choose("System");
  await page.emulateMedia({colorScheme:"light"});
  await expect(html).toHaveAttribute("data-theme","light");
  await choose("Dark");
  await page.reload();
  await expect(html).toHaveAttribute("data-theme","dark");
  for(const route of ["/","/?q=solar","/ask","/visual","/explore","/graph","/constellation","/timeline","/library","/collections","/indexing","/activity","/settings/appearance"]){
    await page.goto(route);
    await expect(page.getByRole("main")).toBeVisible();
    for(const name of ["Light","Dark","System"]){
      await choose(name);
      const resolved=name==="Dark"?"dark":"light";
      await expect(html).toHaveAttribute("data-theme",resolved);
      await expect.poll(()=>html.evaluate(el=>getComputedStyle(el).colorScheme)).toBe(resolved);
    }
    await page.emulateMedia({colorScheme:"dark"});
    await expect(html).toHaveAttribute("data-theme","dark");
    await page.emulateMedia({colorScheme:"light"});
  }
  await page.reload();
  await expect(page.getByRole("button",{name:"Theme, system"}).first()).toBeVisible();
});
