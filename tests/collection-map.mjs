import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const base = process.argv[2] || "http://127.0.0.1:4300/";
const shots = process.argv[3];
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
const fixture = `window.WIWI_DATA.tours.find((tour) => tour.id === "east").status = "in-development";`;

async function open(width, lang = "en", withFixture = false) {
  const context = await browser.newContext({ viewport: { width, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route(/tile\.openstreetmap\.org/, (route) => route.abort());
  if (withFixture) await page.route(/data\.js(?:\?.*)?$/, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: `${await response.text()}\n${fixture}` });
  });
  await page.goto(`${base}${lang === "en" ? "" : `?lang=${lang}`}`);
  return { context, page, errors };
}

try {
  if (shots) await mkdir(shots, { recursive: true });
  for (const [lang, width] of [["en", 1440], ["ka", 1920], ["ru", 390], ["en", 320]]) {
    const { context, page, errors } = await open(width, lang, true);
    assert.equal(await page.locator("#heroLegend button").count(), 1, "only approved Western coverage appears");
    assert.equal(await page.locator("#heroRegions [data-region=kakheti]").count(), 0);
    assert.equal(await page.locator('.tour-east.has-hero-map').count(), 0, "in-development coverage is hidden");
    assert.equal(await page.locator("#heroPins .hero-pin").count(), 8);
    assert.equal(await page.locator("#heroPins .pin-dot:not(:empty)").count(), 0, "Hero has no day numbers");
    assert.equal(await page.locator("#heroPins [aria-label*=Day]").count(), 0);
    assert.equal(await page.locator("#heroRegions path.is-covered").count(), 6);
    assert.equal(await page.locator("#heroLegend button").getAttribute("style"), "--journey-color:#E8D8A7");
    assert.equal(await page.locator('.hero-pin[data-hero-place="batumi"] .pin-dot').evaluate((node) => getComputedStyle(node).backgroundColor), "rgb(232, 216, 167)");
    assert.equal(await page.locator('.tour-west').evaluate((node) => getComputedStyle(node).borderTopColor), "rgb(232, 216, 167)");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
    if (shots) await page.screenshot({ path: `${shots}/${lang}-${width}-${width > 560 ? "default" : "mobile"}.png` });
    if (width > 560) {
      await page.locator('.hero-pin[data-hero-place="obcha"]').hover();
      assert.equal(await page.locator("#heroRegionLabel").innerText(), ({ en: "Imereti", ka: "იმერეთი" })[lang]);
      assert.equal(await page.locator("#heroRegions path.is-region").count(), 1);
      if (shots) await page.screenshot({ path: `${shots}/${lang}-${width}-point.png` });
      await page.mouse.move(2, 2);
      await page.locator("#heroLegend button").focus();
      assert.equal(await page.locator("#heroRegions path.is-journey").count(), 6);
      await page.locator("#heroLegend button").click();
      assert.equal(await page.locator("#heroLegend button").getAttribute("aria-pressed"), "true");
      await page.locator("#heroLegend button").click();
      assert.equal(await page.locator("#heroLegend button").getAttribute("aria-pressed"), "false");
      await page.locator('#heroRegions path[data-region="samegrelo"]').focus();
      await page.keyboard.press("Enter");
      assert.equal(await page.locator("#heroJourneyChoices button").count(), 1);
      await page.keyboard.press("Escape");
      assert.ok(await page.locator("#heroJourneyChoices").isHidden());
      assert.equal(await page.locator('#heroRegions path[data-region="samegrelo"]').evaluate((node) => document.activeElement === node), true, "Escape returns focus to the region");
    }
    assert.deepEqual(errors, []);
    await context.close();
    console.log(`PASS ${lang.toUpperCase()} ${width}: approved-only map, interaction and layout`);
  }

  const { context, page, errors } = await open(1440, "en");
  assert.equal(await page.locator("#heroLegend button").count(), 2, "both routes use the same rendering path");
  assert.equal(await page.locator('#heroLegend [data-hero-journey="east"]').getAttribute("style"), "--journey-color:#C68A43");
  assert.equal(await page.locator('#heroRegions [data-region="kakheti"]').count(), 1);
  assert.equal(await page.locator('#heroRegions [data-region="kakheti"]').evaluate((node) => getComputedStyle(node).fill), "rgb(198, 138, 67)");
  assert.equal(await page.locator('#heroPins [data-hero-place="kardanakhi-estate"]').count(), 1);
  assert.deepEqual(await page.locator("#heroPins .hero-pin").evaluateAll((pins) => pins.filter((pin) => {
    const rect = pin.getBoundingClientRect();
    return !pin.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
  }).map((pin) => pin.dataset.heroPlace)), [], "all pins can be clicked at their centres");
  assert.equal(await page.locator('#heroPins [data-hero-place="tbilisi"]').count(), 1, "shared coordinate has one marker");
  assert.equal(await page.locator('#heroRegions [data-region="tbilisi"].is-shared').count(), 1);
  assert.equal(await page.locator('#heroRegions [data-region="tbilisi"].is-covered').count(), 0, "shared region defaults to neutral");
  if (shots) await page.screenshot({ path: `${shots}/two-journeys.png` });
  await page.locator('#heroLegend [data-hero-journey="east"]').hover();
  assert.equal(await page.locator('#heroRegions [data-region="kakheti"].is-journey').count(), 1);
  assert.equal(await page.locator('#heroRegions [data-region="adjara"].is-softened').count(), 1);
  if (shots) await page.screenshot({ path: `${shots}/east-highlight.png` });
  await page.locator('#heroLegend [data-hero-journey="east"]').click();
  assert.equal(await page.locator('#heroRegions [data-region="tbilisi"].is-journey').count(), 1);
  await page.locator('#heroPins [data-hero-place="tbilisi"]').click();
  assert.equal(await page.locator("#heroJourneyChoices button").count(), 2);
  await page.locator('#heroJourneyChoices [data-hero-choice="east"]').click();
  assert.equal(new URL(page.url()).searchParams.get("tour"), "east");
  assert.equal(await page.locator("#activity-east-arrival.is-active").count(), 1);
  assert.deepEqual(errors, []);
  await context.close();
  console.log("PASS Eastern route, both layers and shared Tbilisi");
} finally {
  await browser.close();
}
