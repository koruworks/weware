// weware.ai waitlist Worker: serves the landing page and the waitlist API.
import PAGE from "./page.html";
import LOGIN from "./login.html";
import { analyticsId, analyticsOrigin, ingestHost, projectToken } from "../public/posthog-config.js";

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{2,63}$/;
const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-frame-options": "DENY",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
};

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // www -> apex
    if (url.hostname === "www.weware.ai") {
      url.hostname = "weware.ai";
      return Response.redirect(url.toString(), 301);
    }

    try {
      if (url.pathname === "/api/join") {
        if (request.method !== "POST") return json({ ok: false, error: "Method not allowed" }, 405);
        return await handleJoin(request, env, ctx);
      }
      if (url.pathname === "/api/confirm") return await handleConfirm(request, env, ctx);
      if (url.pathname === "/api/health") return json({ ok: true });
      if (["/", "/index.html", "/login", "/login/"].includes(url.pathname)) {
        if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405 });
        return html(url.pathname.startsWith("/login") ? LOGIN : PAGE);
      }
      if (url.pathname === "/robots.txt") {
        return new Response("User-agent: *\nAllow: /\nDisallow: /api/\n", { headers: { "content-type": "text/plain" } });
      }
      return html(PAGE, 404);
    } catch (err) {
      console.error("unhandled", err && err.stack ? err.stack : String(err));
      return json({ ok: false, error: "Something went wrong. Please try again." }, 500);
    }
  },
};

async function handleJoin(request, env, ctx) {
  let body;
  const ct = request.headers.get("content-type") || "";
  if (ct.includes("application/json")) body = await request.json().catch(() => ({}));
  else body = Object.fromEntries(await request.formData().catch(() => new FormData()));

  const email = String(body.email || "").trim().toLowerCase();
  const source = clip(body.source, 100);
  const referrer = clip(body.referrer || request.headers.get("referer"), 500);
  const ip = request.headers.get("cf-connecting-ip") || "";
  const ua = clip(request.headers.get("user-agent"), 300);

  if (!EMAIL_RE.test(email) || email.length > 254) {
    return json({ ok: false, error: "Please enter a valid email address." }, 400);
  }

  // Basic per-IP rate limit (D1 backed)
  const ipHash = await sha256Hex(`${env.IP_SALT || "weware"}:${ip}`);
  const limit = parseInt(env.RATE_LIMIT_PER_HOUR || "10", 10);
  const recent = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM join_attempts WHERE ip_hash = ? AND created_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 hour')"
  ).bind(ipHash).first();
  if (recent && recent.n >= limit) {
    return json({ ok: false, error: "Too many attempts. Please try again later." }, 429);
  }
  await env.DB.prepare("INSERT INTO join_attempts (ip_hash) VALUES (?)").bind(ipHash).run();

  const existing = await env.DB.prepare("SELECT id, confirmed, confirm_token FROM waitlist WHERE email = ?").bind(email).first();
  if (existing) {
    if (!existing.confirmed && existing.confirm_token) {
      ctx.waitUntil(sendAndRecord(env, email, existing.confirm_token));
      return json({ ok: true, status: "pending", message: "You're already on the list. We re-sent your confirmation email." });
    }
    return json({ ok: true, status: "exists", message: "You're already on the list. Thanks!" });
  }

  const confirmToken = randomHex(32);
  try {
    await env.DB.prepare(
      "INSERT INTO waitlist (email, source, referrer, confirm_token, ip_hash, user_agent) VALUES (?, ?, ?, ?, ?, ?)"
    ).bind(email, source, referrer, confirmToken, ipHash, ua).run();
  } catch (err) {
    if (String(err).includes("UNIQUE")) return json({ ok: true, status: "exists", message: "You're already on the list. Thanks!" });
    throw err;
  }

  ctx.waitUntil(sendAndRecord(env, email, confirmToken));
  const form = body.form_location;
  trackConversion(request, ctx, "waitlist_joined", {
    form_location: form === "homepage" || form === "login" ? form : "unknown",
    ...(typeof body.session_id === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(body.session_id)
      ? { $session_id: body.session_id } : {}),
  });
  return json({ ok: true, status: "created", message: "You're on the list! Check your inbox to confirm your spot." });
}

async function handleConfirm(request, env, ctx) {
  const url = new URL(request.url);
  const token = url.searchParams.get("token") || "";
  if (!/^[a-f0-9]{64}$/.test(token)) return html(messagePage("Invalid link", "This confirmation link is not valid."), 400);
  const row = await env.DB.prepare("SELECT id, confirmed FROM waitlist WHERE confirm_token = ?").bind(token).first();
  if (!row) return html(messagePage("Link expired", "This confirmation link is not valid anymore."), 404);
  if (!row.confirmed) {
    const result = await env.DB.prepare(
      "UPDATE waitlist SET confirmed = 1, confirmed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND confirmed = 0"
    ).bind(row.id).run();
    if (result.meta.changes === 1) trackConversion(request, ctx, "waitlist_confirmed");
  }
  return html(messagePage("You're confirmed", "Thanks for confirming. We'll be in touch when weware.ai is ready."));
}

function trackConversion(request, ctx, event, properties = {}) {
  if (new URL(request.url).origin !== analyticsOrigin) return;
  const id = analyticsId(request.headers.get("cookie"));
  if (!id) return;
  ctx.waitUntil(fetch(ingestHost + "/capture/", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      api_key: projectToken, event,
      properties: { distinct_id: id, $process_person_profile: false, $geoip_disable: true, ...properties },
    }),
  }).then(response => {
    if (!response.ok) console.warn("PostHog capture failed", response.status);
  }).catch(() => console.warn("PostHog unavailable")));
}

async function sendAndRecord(env, email, confirmToken) {
  let status;
  try {
    status = await sendConfirmationEmail(env, email, confirmToken);
  } catch (err) {
    console.error("email send failed", String(err));
    status = "error";
  }
  await env.DB.prepare("UPDATE waitlist SET email_status = ? WHERE email = ?").bind(status, email).run();
}

// ---- Fastmail JMAP ----------------------------------------------------------
// Needs FASTMAIL_API_TOKEN (scopes: Email + Email submission) and FROM_EMAIL to
// be an address/identity on that Fastmail account. Without the token the signup
// is still stored and email_status is set to "skipped".
async function sendConfirmationEmail(env, to, confirmToken) {
  if (!env.FASTMAIL_API_TOKEN) {
    console.warn("FASTMAIL_API_TOKEN not set, skipping confirmation email");
    return "skipped";
  }
  const auth = { authorization: `Bearer ${env.FASTMAIL_API_TOKEN}` };
  const sr = await fetch("https://api.fastmail.com/jmap/session", { headers: auth });
  if (!sr.ok) throw new Error(`JMAP session ${sr.status}`);
  const session = await sr.json();
  const accountId = session.primaryAccounts["urn:ietf:params:jmap:mail"];
  const using = ["urn:ietf:params:jmap:core", "urn:ietf:params:jmap:mail", "urn:ietf:params:jmap:submission"];
  const call = async (methodCalls) => {
    const r = await fetch(session.apiUrl, {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({ using, methodCalls }),
    });
    if (!r.ok) throw new Error(`JMAP api ${r.status}`);
    return (await r.json()).methodResponses;
  };

  const from = (env.FROM_EMAIL || "").toLowerCase();
  const [[, idents], [, drafts], [, sent]] = await call([
    ["Identity/get", { accountId }, "i"],
    ["Mailbox/query", { accountId, filter: { role: "drafts" } }, "d"],
    ["Mailbox/query", { accountId, filter: { role: "sent" } }, "s"],
  ]);
  const identity = (idents.list || []).find((x) => x.email.toLowerCase() === from)
    || (idents.list || []).find((x) => x.email.startsWith("*@") && from.endsWith(x.email.slice(1)));
  if (!identity) throw new Error("No Fastmail identity matches FROM_EMAIL");
  const draftsId = drafts.ids[0];
  const sentId = sent.ids[0];

  const link = `${env.SITE_URL || "https://weware.ai"}/api/confirm?token=${confirmToken}`;
  const subject = "Confirm your spot on the weware.ai waitlist";
  const text = `Hi,\n\nThanks for joining the weware.ai waitlist. Please confirm your email address:\n\n${link}\n\nIf you didn't sign up, you can ignore this email.\n\n- The weware.ai team\n`;
  const htmlBody = `<p>Hi,</p><p>Thanks for joining the <strong>weware.ai</strong> waitlist. Please confirm your email address:</p><p><a href="${link}" style="display:inline-block;padding:12px 20px;background:#111;color:#fff;border-radius:8px;text-decoration:none">Confirm my spot</a></p><p style="color:#666;font-size:13px">Or paste this link into your browser:<br>${link}</p><p style="color:#666;font-size:13px">If you didn't sign up, you can ignore this email.</p>`;

  const responses = await call([
    ["Email/set", {
      accountId,
      create: {
        msg: {
          mailboxIds: { [draftsId]: true },
          keywords: { $draft: true, $seen: true },
          from: [{ name: env.FROM_NAME || "weware.ai", email: identity.email.startsWith("*@") ? from : identity.email }],
          to: [{ email: to }],
          subject,
          textBody: [{ partId: "t", type: "text/plain" }],
          htmlBody: [{ partId: "h", type: "text/html" }],
          bodyValues: { t: { value: text }, h: { value: htmlBody } },
        },
      },
    }, "c"],
    ["EmailSubmission/set", {
      accountId,
      create: { sub: { identityId: identity.id, emailId: "#msg" } },
      onSuccessUpdateEmail: {
        "#sub": { [`mailboxIds/${draftsId}`]: null, ...(sentId ? { [`mailboxIds/${sentId}`]: true } : {}), "keywords/$draft": null },
      },
    }, "e"],
  ]);
  const sub = responses.find((r) => r[0] === "EmailSubmission/set");
  if (!sub || !sub[1].created || !sub[1].created.sub) {
    throw new Error(`JMAP submission failed: ${JSON.stringify(responses.map((r) => [r[0], r[1].notCreated || r[1].type || null]))}`);
  }
  return "sent";
}

// ---- helpers ----------------------------------------------------------------
function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { ...JSON_HEADERS, ...SECURITY_HEADERS } });
}
function html(body, status = 200) {
  return new Response(body, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300", ...SECURITY_HEADERS },
  });
}
function clip(v, n) {
  if (v === undefined || v === null || v === "") return null;
  return String(v).slice(0, n);
}
function randomHex(bytes) {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function sha256Hex(s) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function messagePage(title, text) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)} - weware.ai</title><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Figtree:wght@400;500;600;700&family=Manrope:wght@600;700;800&display=swap"><style>body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:Figtree,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#0b0b10;color:#f4f4f6}main{max-width:480px;padding:32px;text-align:center}h1{font-family:Manrope,system-ui,sans-serif;font-size:28px;margin:0 0 12px}p{color:#a8a8b3;line-height:1.6}a{color:#c4b5fd}</style></head><body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(text)}</p><p><a href="/">Back to weware.ai</a></p></main></body></html>`;
}
