import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const base = process.argv[2] || "http://127.0.0.1:4300/";
const shots = process.argv[3];
if (shots) await mkdir(shots, { recursive: true });
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});

try {
  for (const lang of ["en", "ka", "ru"]) {
    for (const width of [1440, 390, 320]) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: "reduce" });
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(new URL(`?tour=east&lang=${lang}`, base).href);
      const days = page.locator("#days .day");
      assert.equal(await days.count(), 5);
      assert.equal(await days.filter({ has: page.locator('[aria-expanded="true"]') }).count(), 0);
      assert.equal(await page.locator("#people [data-profile]").count(), 6);
      assert.equal(await page.locator("#people [data-profile]").last().getAttribute("data-profile"), "exponati-host");
      assert.equal(await page.locator(".route-cover img").getAttribute("src"), "./assets/places/alaverdi.webp");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
      if (shots) await page.screenshot({ path: `${shots}/east-${lang}-${width}.png` });

      await page.locator("#day-3 button[aria-expanded]").click();
      await page.locator('#activity-east-alaverdi [data-place="alaverdi"]').click();
      const place = page.locator("dialog[open]");
      assert.ok(await place.isVisible());
      assert.equal(await place.locator("img").getAttribute("src"), "./assets/places/alaverdi.webp");
      if (shots) await page.screenshot({ path: `${shots}/alaverdi-${lang}-${width}.png` });
      await place.locator('[data-map-place="alaverdi"]').click();
      if (width < 768) assert.equal(await page.locator("#tab-map").getAttribute("aria-selected"), "true");
      const alaverdi = { en: "Alaverdi Monastery", ka: "ალავერდის მონასტერი", ru: "Монастырь Алаверди" }[lang];
      assert.equal(await page.locator(`.leaflet-marker-icon[title^="${alaverdi}"] .pin-dot`).textContent(), "3");

      await page.locator('#people [data-profile="lagvani-marani"]').click();
      assert.equal(await page.locator("dialog[open] .profile-story").count(), 2);
      await page.keyboard.press("Escape");

      if (width < 768) await page.locator("#tab-itinerary").click();
      await page.locator("#day-4 button[aria-expanded]").click();
      await page.locator('#activity-east-brotseula-winery [data-person="brotseula-winery"]').click();
      assert.equal(await page.locator("#detail[open] .profile-host").count(), 1);
      if (shots) await page.screenshot({ path: `${shots}/demi-${lang}-${width}.png` });
      await page.keyboard.press("Escape");
      await page.locator("#day-5 button[aria-expanded]").click();
      await page.locator('#activity-east-exponati [data-person="exponati-host"]').click();
      assert.equal(await page.locator("#detail[open] .profile-host").count(), 1);
      assert.equal(await page.locator("#detail[open] .profile-portrait").getAttribute("src"), "./assets/hosts/exponati-gvantsa-portrait.webp");
      await page.locator("#detail[open] .profile-portrait").evaluate((img) => img.decode());
      if (shots) await page.screenshot({ path: `${shots}/exponati-${lang}-${width}.png` });
      await page.keyboard.press("Escape");

      for (const [id, hasWinery] of [
        ["kardanakhi-estate", false],
        ["terrace-zinobiani", true],
        ["lagvani-marani", false],
        ["babaneuris-marani", true],
        ["brotseula-winery", true],
        ["exponati-host", false],
      ]) {
        const assetPrefix = { "exponati-host": "exponati", "brotseula-winery": "demis-marani" }[id] || id;
        const card = page.locator(`#people [data-profile="${id}"]`);
        const logo = card.locator(".profile-card-logo img");
        assert.equal(await logo.getAttribute("src"), `./assets/hosts/${assetPrefix}-logo.webp`);
        await logo.evaluate((img) => img.decode());
        await card.click();
        const profile = page.locator("#detail[open]").filter({
          has: page.locator(`.profile-gallery img[src*="/${assetPrefix}-"]`),
        });
        const images = profile.locator(".profile-portrait, .profile-gallery img");
        const expectedImages = 4;
        assert.equal(await images.count(), expectedImages);
        await page.waitForFunction(({ prefix, count }) => {
          const items = [...document.querySelectorAll("#detail[open] .profile-portrait, #detail[open] .profile-gallery img")];
          return items.length === count && items.every((img) =>
            img.src.includes(`/${prefix}-`) && img.complete && img.naturalWidth > 0);
        }, { prefix: assetPrefix, count: expectedImages });
        assert.equal(await profile.locator(".profile-gallery-winery").count(), Number(hasWinery));
        const thumbnail = profile.locator("[data-profile-photo]").first();
        const src = await thumbnail.locator("img").evaluate((img) => img.src);
        await thumbnail.click();
        assert.equal(await page.locator("#profile-photo-view[open] img").getAttribute("src"), src);
        await page.locator("#profile-photo-close").click();
        await page.keyboard.press("Escape");
      }
      assert.deepEqual(errors, []);
      console.log(`PASS Eastern itinerary, profile and place navigation · ${lang.toUpperCase()} ${width}`);
      await page.close();
    }
  }
} finally {
  await browser.close();
}
