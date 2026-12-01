// Test-only UVAMO! references. No sample wine is included in production data.js.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const base = process.argv[2] || "http://127.0.0.1:4300/";
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const fixture = `
  const people = window.WIWI_DATA.people;
  people["maka-tedoradze"].uvamo = { wines: [
    { name: { en: "TEST FIXTURE A", ka: "TEST FIXTURE A", ru: "TEST FIXTURE A" }, vintage: "2024", type: { en: "White", ka: "თეთრი", ru: "Белое" }, url: "https://app.uvamo.cc/tasting/${id}/wine/0" },
    { name: { en: "TEST FIXTURE B", ka: "TEST FIXTURE B", ru: "TEST FIXTURE B" }, vintage: "NV", url: "https://app.uvamo.cc/tasting/${id}/wine/1" },
  ] };
  people.sarishvili.uvamo = { set: "https://app.uvamo.cc/tasting/${id}" };
  people["khatia-jakhua"].uvamo = { wines: [{ name: "Invalid host", vintage: "2024", url: "https://uvamo.example/tasting/${id}/wine/0" }], set: "https://uvamo.example/tasting/${id}" };
`;

try {
  if (process.env.CAPTURE) await mkdir("artifacts/uvamo-wines", { recursive: true });
  for (const lang of ["en", "ka", "ru"]) {
    for (const width of [1440, 390, 320]) {
      const context = await browser.newContext({ viewport: { width, height: width === 1440 ? 900 : 844 } });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.route(/tile\.openstreetmap\.org/, (route) => route.abort());
      await page.goto(`${base}?tour=west&lang=${lang}`, { waitUntil: "load" });
      for (const profile of ["maka-tedoradze", "sarishvili", "khatia-jakhua", "nini-chkheidze", "exponati-host"]) {
        await page.locator(`.profile-card[data-profile="${profile}"]`).click();
        assert.equal(await page.locator("#detail .profile-uvamo").count(), 0, "no unverified wine section");
        await page.keyboard.press("Escape");
      }
      await page.route(/data\.js(?:\?.*)?$/, async (route) => {
        const response = await route.fetch();
        await route.fulfill({ response, body: `${await response.text()}\n${fixture}` });
      });
      await page.reload({ waitUntil: "load" });
      await page.locator('.profile-card[data-profile="maka-tedoradze"]').click();
      const section = page.locator("#detail .profile-uvamo");
      assert.equal(await section.locator(".profile-uvamo-wine").count(), 2);
      assert.equal(await section.locator("img").count(), 0, "no invented bottle photo");
      assert.deepEqual(await section.locator(".profile-uvamo-wine").evaluateAll((links) => links.map((a) => a.getAttribute("href"))), [
        `https://app.uvamo.cc/tasting/${id}/wine/0`, `https://app.uvamo.cc/tasting/${id}/wine/1`,
      ]);
      assert.match(await section.innerText(), /2024/);
      assert.match(await section.innerText(), /NV/);
      const titles = { en: "Discover our wines", ka: "აღმოაჩინეთ ჩვენი ღვინოები", ru: "Откройте для себя наши вина" };
      assert.equal((await section.locator("h4").textContent()).trim(), titles[lang]);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, "no horizontal overflow");
      if (process.env.CAPTURE && lang === "en") {
        await section.scrollIntoViewIfNeeded();
        await page.locator("#detail").screenshot({ path: `artifacts/uvamo-wines/fixture-en-${width}.png` });
      }
      await page.keyboard.press("Escape");
      await page.locator('.profile-card[data-profile="sarishvili"]').click();
      assert.equal(await page.locator("#detail .profile-uvamo-wine").count(), 0);
      assert.equal(await page.locator("#detail .profile-uvamo-set").getAttribute("href"), `https://app.uvamo.cc/tasting/${id}`);
      await page.keyboard.press("Escape");
      await page.locator("#day-2 .day-toggle").click();
      await page.locator("#activity-d2-sarishvili .action-see-wine").click();
      assert.equal(await page.locator("#detail .action-wine").getAttribute("href"), `https://app.uvamo.cc/tasting/${id}`, "the itinerary reuses the host's verified set");
      await page.keyboard.press("Escape");
      await page.locator('.profile-card[data-profile="khatia-jakhua"]').click();
      assert.equal(await page.locator("#detail .profile-uvamo").count(), 0, "other hosts cannot inject links");
      assert.deepEqual(errors, []);
      await context.close();
      console.log(`PASS UVAMO profile renderer ${lang} ${width}`);
    }
  }
} finally {
  await browser.close();
}
