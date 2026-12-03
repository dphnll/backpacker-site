// Cover the real pilot and failure paths for malformed references.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const base = process.argv[2] || "http://127.0.0.1:4300/";
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const actionLabels = {
  en: "View wine in UVAMO!",
  ka: "ღვინის ნახვა UVAMO!-ში",
  ru: "Посмотреть вино в UVAMO!",
};
const routes = {
  west: [
    [2, "d2-chkhavalley", "maka-tedoradze", 7],
    [2, "d2-sarishvili", "sarishvili", 1],
    [3, "d3-argvani", "khatia-jakhua", 1],
    [4, "d4-simonica", "nini-chkheidze", 5],
    [5, "d5-exponati", "exponati-host", 1],
  ],
  east: [
    [2, "east-kardanakhi-estate", "kardanakhi-estate", 14],
    [2, "east-terrace-zinobiani", "terrace-zinobiani", 1],
    [3, "east-lagvani-marani", "lagvani-marani", 7],
    [3, "east-babaneuris-marani", "babaneuris-marani", 4],
    [4, "east-brotseula-winery", "brotseula-winery", 3],
    [5, "east-exponati", "exponati-host", 1],
  ],
};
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
      const realSet = "https://app.uvamo.cc/tasting/9dc4f91d-35f3-45bd-9772-3c61a5852bd3";
      const openActivity = page.locator("#activity-d2-chkhavalley .action-see-wine");
      const openProfile = page.locator('.profile-card[data-profile="maka-tedoradze"]');
      const section = page.locator("#detail .profile-uvamo");
      const closeDetail = async () => {
        await page.keyboard.press("Escape");
        await page.locator("#detail[open]").waitFor({ state: "hidden", timeout: 5000 });
      };
      const wineActions = section.locator(".profile-uvamo-wine .profile-uvamo-action");
      const wineLinks = () => wineActions.evaluateAll((links) => links.map((a) => a.href));
      await page.locator("#day-2 .day-toggle").click();
      await openActivity.click();
      const activityLinks = await wineLinks();
      assert.equal(activityLinks.length, 7);
      assert.ok(activityLinks.every((url) => url.startsWith(`${realSet}/wine/`)));
      assert.equal(await section.locator(".profile-uvamo-set").getAttribute("href"), realSet);
      assert.equal(await page.locator("#detail iframe").count(), 0);
      const card = section.locator("article.profile-uvamo-wine").first();
      const action = card.locator(".action-strong.action-wine");
      assert.equal(await action.getAttribute("target"), "_blank");
      assert.ok((await action.innerText()).startsWith(actionLabels[lang]));
      assert.equal(await card.locator("a, button, [tabindex]").count(), 1);
      const urlBefore = page.url();
      await card.locator("h5").click();
      assert.equal(page.url(), urlBefore);
      assert.equal(context.pages().length, 1);
      await context.route(activityLinks[0], (route) => route.fulfill({ body: "Public wine card" }));
      await action.focus();
      assert.ok(await action.evaluate((link) => link === document.activeElement));
      const popup = page.waitForEvent("popup");
      await page.keyboard.press("Enter");
      const opened = await popup;
      await opened.waitForURL(activityLinks[0]);
      await opened.close();
      assert.equal(page.url(), urlBefore);
      if (process.env.CAPTURE && lang === "en") {
        await page.locator("#detail").screenshot({ path: `artifacts/uvamo-wines/chkhavalley-final-${width}.png` });
      }
      await closeDetail();
      assert.ok(await openActivity.evaluate((button) => document.activeElement === button));
      await openProfile.click();
      assert.deepEqual(await wineLinks(), activityLinks);
      await closeDetail();
      let sharedExponati;
      for (const [tour, visits] of Object.entries(routes)) {
        await page.goto(`${base}?tour=${tour}&lang=${lang}`);
        for (const [day, activity, host, count] of visits) {
          const toggle = page.locator(`#day-${day} .day-toggle`);
          if (await toggle.getAttribute("aria-expanded") === "false") await toggle.click();
          await page.locator(`#activity-${activity} .action-see-wine`).click();
          const links = await wineLinks();
          const set = await section.locator(".profile-uvamo-set").getAttribute("href");
          assert.equal(links.length, count);
          assert.ok(links.every((url) => url.startsWith(`${set}/wine/`)));
          assert.equal(await page.locator("#detail iframe").count(), 0);
          if (host === "exponati-host") {
            if (sharedExponati) assert.equal(set, sharedExponati);
            sharedExponati = set;
          }
          if (process.env.CAPTURE && lang === "en" && host === "brotseula-winery") {
            await page.locator("#detail").screenshot({ path: `artifacts/uvamo-wines/demi-final-${width}.png` });
          }
          await closeDetail();
          const icon = page.locator(`#activity-${activity} button.activity-tile[data-wine]`);
          await icon.press("Enter");
          await page.locator("#detail[open]").waitFor();
          assert.deepEqual(await wineLinks(), links);
          await closeDetail();
          const activeTile = page.locator(`#activity-${activity} button.activity-tile[data-wine]:focus`);
          await activeTile.waitFor({ state: "attached", timeout: 5000 }).catch(async (error) => {
            const active = await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 160));
            throw new Error(`Focus after closing ${activity} (${lang}, ${width}): ${active}`, { cause: error });
          });
          await page.locator(`.profile-card[data-profile="${host}"]`).click();
          assert.deepEqual(await wineLinks(), links);
          await closeDetail();
        }
      }
      await page.goto(`${base}?tour=west&lang=${lang}`);
      await page.route(/data\.js(?:\?.*)?$/, async (route) => {
        const response = await route.fetch();
        await route.fulfill({ response, body: `${await response.text()}\n${fixture}` });
      });
      await page.reload({ waitUntil: "load" });
      await page.locator('.profile-card[data-profile="maka-tedoradze"]').click();
      assert.equal(await section.locator(".profile-uvamo-wine").count(), 2);
      assert.equal(await section.locator("img").count(), 0, "no invented bottle photo");
      assert.deepEqual(await wineLinks(), [
        `https://app.uvamo.cc/tasting/${id}/wine/0`, `https://app.uvamo.cc/tasting/${id}/wine/1`,
      ]);
      assert.match(await section.innerText(), /2024/);
      assert.match(await section.innerText(), /NV/);
      const titles = { en: "Discover our wines", ka: "აღმოაჩინეთ ჩვენი ღვინოები", ru: "Откройте для себя наши вина" };
      assert.equal((await section.locator("h4").textContent()).trim(), titles[lang]);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, "no horizontal overflow");
      if (process.env.CAPTURE && lang === "en") {
        await section.scrollIntoViewIfNeeded();
        await page.locator("#detail").screenshot({ path: `artifacts/uvamo-wines/fixture-final-en-${width}.png` });
      }
      await page.keyboard.press("Escape");
      await page.locator('.profile-card[data-profile="sarishvili"]').click();
      assert.equal(await page.locator("#detail .profile-uvamo-wine").count(), 0);
      assert.equal(await page.locator("#detail .profile-uvamo-set").getAttribute("href"), `https://app.uvamo.cc/tasting/${id}`);
      await page.keyboard.press("Escape");
      await page.locator("#day-2 .day-toggle").click();
      await page.locator("#activity-d2-sarishvili .action-see-wine").click();
      assert.equal(await section.locator(".profile-uvamo-set").getAttribute("href"), `https://app.uvamo.cc/tasting/${id}`, "the itinerary reuses the host's verified set");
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
