import assert from "node:assert/strict";
import { onRequestGet, onRequestPost } from "../functions/api/enquiry.js";

const env = {
  WIWI_ENQUIRY_ENABLED: "true",
  WIWI_ENQUIRY_HOST: "preview.example",
  WIWI_ENQUIRY_RESEND_API_KEY: "test-only-key",
  WIWI_ENQUIRY_FROM: "hello@uvamo.cc",
  WIWI_ENQUIRY_TO: "hello@uvamo.cc",
  WIWI_TURNSTILE_SITE_KEY: "test-only-sitekey",
  WIWI_TURNSTILE_SECRET: "test-only-secret",
};
const data = () => ({
  journey: "west", period: "November 2027", guests: "4", name: "A Guest", email: "guest@example.com",
  additional: "We are a travel agency planning a small group", website: "", language: "en",
  turnstileToken: "test-token", requestId: "9b5c8232-cfa2-4a62-b45c-44b385ea4629",
  submittedAt: new Date().toISOString(),
});
const request = (body, origin = "https://preview.example", host = "preview.example") => new Request(`https://${host}/api/enquiry`, {
  method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify(body),
});
let calls = [];
const originalFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  calls.push({ url, options });
  if (url.includes("siteverify")) return Response.json({ success: true, action: "wiwi_enquiry", hostname: "preview.example" });
  return Response.json({ id: "mail-receipt" });
};

try {
  const get = (config, hostname = "preview.example") => onRequestGet({ request: new Request(`https://${hostname}/api/enquiry`), env: config });
  let result = await get({});
  assert.deepEqual(await result.json(), { enabled: false, siteKey: null });
  result = await get(env);
  assert.deepEqual(await result.json(), { enabled: true, siteKey: env.WIWI_TURNSTILE_SITE_KEY });
  for (const host of ["wiwitours.uvamo.cc", "other.preview.example", "hash.backpacker-site.pages.dev"]) {
    assert.deepEqual(await get(env, host).json(), { enabled: false, siteKey: null });
    result = await onRequestPost({ request: request(data(), `https://${host}`, host), env });
    assert.equal(result.status, 503);
  }
  const { WIWI_ENQUIRY_HOST: _, ...missingHost } = env;
  assert.deepEqual(await get(missingHost).json(), { enabled: false, siteKey: null });
  result = await onRequestPost({ request: request(data()), env: missingHost });
  assert.equal(result.status, 503);
  assert.equal(calls.length, 0, "other hosts and missing host configuration never call either provider");

  result = await onRequestPost({ request: request(data()), env: {} });
  assert.equal(result.status, 503);
  assert.equal(calls.length, 0, "unconfigured endpoint never calls provider");

  result = await onRequestPost({ request: request(data(), "https://other.example"), env });
  assert.equal(result.status, 403);
  assert.equal(calls.length, 0, "cross-origin request never calls provider");

  for (const bad of [
    { name: "" }, { email: "bad\nBcc: other@example.com" }, { journey: "unknown" },
    { guests: "100" }, { website: "spam" }, { additional: "x".repeat(2001) },
    { turnstileToken: "" },
  ]) {
    result = await onRequestPost({ request: request({ ...data(), ...bad }), env });
    assert.equal(result.status, 422, JSON.stringify(Object.keys(bad)));
  }
  assert.equal(calls.length, 0, "invalid fields never call Turnstile or provider");

  const good = data();
  result = await onRequestPost({ request: request(good), env });
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { ok: true });
  assert.equal(calls.length, 2);
  assert.match(calls[0].url, /siteverify/);
  assert.match(calls[1].url, /api\.resend\.com\/emails/);
  const sent = JSON.parse(calls[1].options.body);
  assert.equal(sent.to[0], "hello@uvamo.cc");
  assert.equal(sent.reply_to, good.email);
  assert.equal(sent.subject, "[WIWI Tours] New journey enquiry — Western Georgia");
  assert.match(sent.text, /Website language: en/);
  assert.match(sent.text, /Submitted at: /);
  assert.match(sent.text, /travel agency/);
  assert.equal(calls[1].options.headers["Idempotency-Key"], `wiwi-enquiry/${good.requestId}`);

  calls = [];
  globalThis.fetch = async (url) => {
    calls.push(url);
    return url.includes("siteverify")
      ? Response.json({ success: true, action: "wrong_action", hostname: "preview.example" })
      : Response.json({ id: "should-not-send" });
  };
  result = await onRequestPost({ request: request(data()), env });
  assert.equal(result.status, 403);
  assert.equal(calls.length, 1, "invalid Turnstile action prevents email");

  calls = [];
  globalThis.fetch = async (url) => {
    calls.push(url);
    return url.includes("siteverify")
      ? Response.json({ success: true, action: "wiwi_enquiry", hostname: "other.example" })
      : Response.json({ id: "should-not-send" });
  };
  result = await onRequestPost({ request: request(data()), env });
  assert.equal(result.status, 403);
  assert.equal(calls.length, 1, "wrong Turnstile hostname prevents email");

  globalThis.fetch = async (url) => url.includes("siteverify")
    ? Response.json({ success: true, action: "wiwi_enquiry", hostname: "preview.example" })
    : Response.json({ message: "provider failed" }, { status: 503 });
  result = await onRequestPost({ request: request(data()), env });
  assert.equal(result.status, 503);
  assert.deepEqual(await result.json(), { ok: false, code: "delivery_failed" });
  console.log("enquiry function: configuration, validation, verification, delivery, Reply-To and failure paths passed");
} finally {
  globalThis.fetch = originalFetch;
}
