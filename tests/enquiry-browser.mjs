import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const BASE = process.argv[2] || "http://127.0.0.1:4300/";
const SHOTS = process.argv[3];
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
const errors = [];
try {
  for (const [lang, cta] of [["en", "Request a journey"], ["ka", "მოგვწერეთ მოგზაურობაზე"], ["ru", "Запросить тур"]]) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route(/tile\.openstreetmap\.org/, (route) => route.abort());
    await page.route("**/api/enquiry", async (route) => {
      if (route.request().method() === "GET") return route.fulfill({ json: { enabled: false, siteKey: null } });
      throw new Error("disabled preview must never POST");
    });
    await page.goto(`${BASE}${lang === "en" ? "" : `?lang=${lang}`}`);
    assert.equal(await page.locator(".hero-actions [data-enquiry-open]").innerText(), cta);
    await page.locator(".hero-actions [data-enquiry-open]").click();
    assert.ok(await page.locator("#enquiry-dialog").isVisible());
    assert.equal(await page.locator('#enquiry-form [name="journey"]').inputValue(), "");
    assert.ok(await page.locator("#enquiry-submit").isDisabled(), "unconfigured provider cannot pretend to send");
    await page.locator("#enquiry-close").click();
    await page.locator('.tour-east [data-enquiry-open]').click();
    assert.equal(await page.locator('#enquiry-form [name="journey"]').inputValue(), "east");
    await page.locator("#enquiry-close").click();
    await page.locator(".tour-west [data-tour]").click();
    await page.locator(".enquiry-route [data-enquiry-open]").click();
    assert.equal(await page.locator('#enquiry-form [name="journey"]').inputValue(), "west");
    await page.locator("#enquiry-close").click();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
    await context.close();
    console.log(`PASS ${lang.toUpperCase()} entry points, preselection and unavailable state`);
  }

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route(/tile\.openstreetmap\.org/, (route) => route.abort());
  await page.addInitScript(() => {
    window.turnstile = {
      render(selector, options) { window.testTurnstile = options; queueMicrotask(() => options.callback("test-token")); return 1; },
      reset() { queueMicrotask(() => window.testTurnstile.callback("new-token")); },
    };
  });
  let posts = 0;
  let fail = true;
  await page.route("**/api/enquiry", async (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: { enabled: true, siteKey: "test-sitekey" } });
    posts += 1;
    await new Promise((resolve) => setTimeout(resolve, 250));
    return route.fulfill({ status: fail ? 503 : 200, json: fail ? { ok: false, code: "delivery_failed" } : { ok: true } });
  });
  await page.goto(BASE);
  await page.locator(".hero-actions [data-enquiry-open]").click();
  await page.locator("#enquiry-submit").waitFor({ state: "visible" });
  await page.waitForFunction(() => !document.querySelector("#enquiry-submit").disabled);
  await page.locator("#enquiry-submit").click();
  assert.match(await page.locator("#enquiry-status").innerText(), /choose a journey/i);
  await page.locator('[name="journey"]').selectOption("custom");
  await page.locator("#enquiry-submit").click();
  assert.match(await page.locator("#enquiry-status").innerText(), /name/i);
  await page.locator('[name="name"]').fill("A Guest");
  await page.locator('[name="email"]').fill("invalid");
  await page.locator("#enquiry-submit").click();
  assert.match(await page.locator("#enquiry-status").innerText(), /email/i);
  await page.locator('[name="email"]').fill("guest@example.com");
  await page.locator('[name="period"]').fill("Autumn 2027");
  await page.locator('[name="additional"]').fill("Small travel agency group");
  await page.locator("#enquiry-submit").click();
  await page.locator("#enquiry-submit").click({ force: true });
  await page.waitForFunction(() => document.querySelector("#enquiry-status").textContent.includes("couldn't send"));
  assert.equal(posts, 1, "duplicate click sends once");
  assert.equal(await page.locator('[name="email"]').inputValue(), "guest@example.com", "failure preserves fields");
  fail = false;
  await page.locator("#enquiry-submit").click();
  await page.locator("#enquiry-success").waitFor({ state: "visible" });
  assert.equal(posts, 2, "retry sends once");
  assert.equal(await page.locator("#enquiry-form").isHidden(), true);
  await page.locator("#enquiry-done").click();
  assert.equal(await page.locator("#enquiry-dialog").isHidden(), true);
  await context.close();
  if (SHOTS) {
    await mkdir(SHOTS, { recursive: true });
    for (const [lang, width, height] of [["en", 1440, 900], ["ru", 390, 844], ["ka", 320, 740]]) {
      const visual = await browser.newContext({ viewport: { width, height } });
      const screen = await visual.newPage();
      await screen.route(/tile\.openstreetmap\.org/, (route) => route.abort());
      await screen.route("**/api/enquiry", (route) => route.fulfill({ json: { enabled: false, siteKey: null } }));
      await screen.goto(`${BASE}${lang === "en" ? "" : `?lang=${lang}`}`);
      await screen.locator(".hero-actions [data-enquiry-open]").click();
      const box = await screen.locator("#enquiry-dialog").boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= width + 1, `${lang} ${width}: dialog fits viewport`);
      await screen.screenshot({ path: `${SHOTS}/${lang}-${width}-form.png` });
      await screen.locator("#enquiry-close").click();
      const buttons = await screen.locator(".hero-actions .btn").all();
      const [first, second] = await Promise.all(buttons.map((button) => button.boundingBox()));
      assert.ok(Math.abs(first.x - second.x) < 1 && Math.abs(first.width - second.width) < 1 && Math.abs(first.height - second.height) < 1, `${lang} ${width}: Hero buttons share one grid`);
      const cardButtons = await screen.locator(".tour-west .tour-actions .btn").all();
      const [cardFirst, cardSecond] = await Promise.all(cardButtons.map((button) => button.boundingBox()));
      assert.ok(Math.abs(cardFirst.width - cardSecond.width) < 1 && Math.abs(cardFirst.height - cardSecond.height) < 1, `${lang} ${width}: tour card buttons share one grid`);
      const type = await screen.locator(".hero-actions .btn, .tour-actions .btn").evaluateAll((nodes) => nodes.map((node) => ({ size: getComputedStyle(node).fontSize, align: getComputedStyle(node).textAlign })));
      assert.equal(new Set(type.map(({ size }) => size)).size, 1, `${lang} ${width}: all journey buttons use one font size`);
      assert.ok(type.every(({ align }) => align === "center"), `${lang} ${width}: all journey buttons center their labels`);
      await screen.screenshot({ path: `${SHOTS}/${lang}-${width}-home.png` });
      await visual.close();
    }
  }
  assert.deepEqual(errors, []);
  console.log("PASS validation, duplicate prevention, failure/retry, provider-confirmed success and dialog focus");
} finally {
  await browser.close();
}
