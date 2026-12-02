// Cloudflare Pages Function. The recipient, sender and provider credential are
// supplied only through this Pages project's environment, never by the browser.
const JOURNEYS = {
  west: "Western Georgia",
  east: "Eastern Georgia",
  custom: "Custom journey / Not sure yet",
};
const MAX_BODY = 8192;
const EMAIL = /^[^\s@<>\x00-\x1f]+@[^\s@<>\x00-\x1f]+\.[^\s@<>\x00-\x1f]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}

function configured(env, hostname) {
  return env.WIWI_ENQUIRY_HOST === hostname
    && env.WIWI_ENQUIRY_ENABLED === "true" && ["WIWI_ENQUIRY_RESEND_API_KEY", "WIWI_ENQUIRY_FROM", "WIWI_ENQUIRY_TO", "WIWI_TURNSTILE_SITE_KEY", "WIWI_TURNSTILE_SECRET"]
    .every((key) => typeof env[key] === "string" && env[key].trim());
}

export function onRequestGet({ request, env }) {
  const enabled = configured(env, new URL(request.url).hostname);
  return json({ enabled, siteKey: enabled ? env.WIWI_TURNSTILE_SITE_KEY : null });
}

async function readJson(request) {
  if (!/^application\/json(?:;|$)/i.test(request.headers.get("Content-Type") || "")) return { error: "content_type", status: 415 };
  const declared = Number(request.headers.get("Content-Length"));
  if (declared > MAX_BODY) return { error: "too_large", status: 413 };
  const reader = request.body?.getReader();
  if (!reader) return { error: "invalid", status: 400 };
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY) {
        await reader.cancel();
        return { error: "too_large", status: 413 };
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    const body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    return { body };
  } catch {
    return { error: "invalid", status: 400 };
  }
}

function clean(value, max, required = false) {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if ((required && !text) || text.length > max || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text)) return null;
  return text;
}

function validate(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { field: "form" };
  if (!Object.hasOwn(JOURNEYS, body.journey)) return { field: "journey" };
  const period = clean(body.period, 160);
  if (period === null) return { field: "period" };
  const guests = body.guests === "" ? "" : String(body.guests);
  if (guests && (!/^[1-9]\d?$/.test(guests) || Number(guests) > 99)) return { field: "guests" };
  const name = clean(body.name, 120, true);
  if (!name || /[\r\n]/.test(name)) return { field: "name" };
  const email = clean(body.email, 254, true);
  if (!email || !EMAIL.test(email)) return { field: "email" };
  const additional = clean(body.additional, 2000);
  if (additional === null) return { field: "additional" };
  if (!["en", "ka", "ru"].includes(body.language)) return { field: "language" };
  if (body.website !== "") return { field: "form" }; // quiet honeypot
  if (typeof body.turnstileToken !== "string" || !body.turnstileToken || body.turnstileToken.length > 2048) return { field: "verification" };
  if (typeof body.requestId !== "string" || !UUID.test(body.requestId)) return { field: "form" };
  const submittedAt = body.submittedAt;
  const time = typeof submittedAt === "string" ? Date.parse(submittedAt) : NaN;
  if (!Number.isFinite(time) || new Date(time).toISOString() !== submittedAt || Math.abs(Date.now() - time) > 24 * 60 * 60 * 1000) return { field: "form" };
  return { value: { journey: body.journey, period, guests, name, email, additional, language: body.language, turnstileToken: body.turnstileToken, requestId: body.requestId, submittedAt } };
}

export async function onRequestPost({ request, env }) {
  const url = new URL(request.url);
  if (!configured(env, url.hostname) || !EMAIL.test(env.WIWI_ENQUIRY_FROM) || !EMAIL.test(env.WIWI_ENQUIRY_TO)) return json({ ok: false, code: "unavailable" }, 503);
  if (request.headers.get("Origin") !== url.origin) return json({ ok: false, code: "forbidden" }, 403);
  const parsed = await readJson(request);
  if (parsed.error) return json({ ok: false, code: parsed.error }, parsed.status);
  const result = validate(parsed.body);
  if (result.field) return json({ ok: false, code: "validation", field: result.field }, 422);
  const data = result.value;

  let verified;
  try {
    const check = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ secret: env.WIWI_TURNSTILE_SECRET, response: data.turnstileToken, remoteip: request.headers.get("CF-Connecting-IP") || "" }),
      signal: AbortSignal.timeout(8000),
    });
    if (!check.ok) return json({ ok: false, code: "verification_unavailable" }, 503);
    verified = await check.json();
  } catch {
    return json({ ok: false, code: "verification_unavailable" }, 503);
  }
  if (verified.success !== true || verified.action !== "wiwi_enquiry" || verified.hostname !== url.hostname) {
    return json({ ok: false, code: "verification" }, 403);
  }

  const emailBody = [
    `Journey: ${JOURNEYS[data.journey]}`,
    `Preferred dates or period: ${data.period || "Not specified"}`,
    `Number of guests: ${data.guests || "Not specified"}`,
    `Name: ${data.name}`,
    `Email: ${data.email}`,
    `Additional information: ${data.additional || "Not specified"}`,
    `Submitted at: ${data.submittedAt}`,
    `Website language: ${data.language}`,
  ].join("\n\n");
  try {
    const sent = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.WIWI_ENQUIRY_RESEND_API_KEY}`,
        "Content-Type": "application/json",
        "Idempotency-Key": `wiwi-enquiry/${data.requestId}`,
      },
      body: JSON.stringify({
        from: `WIWI Tours <${env.WIWI_ENQUIRY_FROM}>`,
        to: [env.WIWI_ENQUIRY_TO],
        reply_to: data.email,
        subject: `[WIWI Tours] New journey enquiry — ${JOURNEYS[data.journey]}`,
        text: emailBody,
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (!sent.ok) return json({ ok: false, code: "delivery_failed" }, 503);
    const receipt = await sent.json();
    if (typeof receipt.id !== "string" || !receipt.id) return json({ ok: false, code: "delivery_failed" }, 503);
    return json({ ok: true });
  } catch {
    return json({ ok: false, code: "delivery_failed" }, 503);
  }
}
