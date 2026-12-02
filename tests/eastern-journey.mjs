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
      assert.equal(await days.count(), 4);
      assert.equal(await days.filter({ has: page.locator('[aria-expanded="true"]') }).count(), 0);
      assert.equal(await page.locator("#people [data-profile]").count(), 5);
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

      for (const [id, hasLogo, hasWinery] of [
        ["kardanakhi-estate", true, false],
        ["terrace-zinobiani", true, true],
        ["lagvani-marani", false, false],
        ["babaneuris-marani", true, true],
      ]) {
        const card = page.locator(`#people [data-profile="${id}"]`);
        assert.equal(await card.locator("img").count(), Number(hasLogo));
        await card.click();
        const profile = page.locator("#detail[open]").filter({
          has: page.locator(`.profile-portrait[src$="/${id}-portrait.webp"]`),
        });
        const images = profile.locator(".profile-portrait, .profile-gallery img");
        assert.equal(await images.count(), 4);
        await page.waitForFunction((prefix) => {
          const items = [...document.querySelectorAll("#detail[open] .profile-portrait, #detail[open] .profile-gallery img")];
          return items.length === 4 && items.every((img) =>
            img.src.includes(`/${prefix}-`) && img.complete && img.naturalWidth > 0);
        }, id);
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
