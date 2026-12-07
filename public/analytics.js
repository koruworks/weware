import { analyticsId, analyticsOrigin, ingestHost, preferenceCookie, projectToken } from "./posthog-config.js";

// The Worker also serves the homepage template on unknown routes. Those URLs
// and email confirmation links must never be sent to analytics.
const pages = new Set(["/", "/index.html", "/login", "/login/", "/privacy", "/privacy/", "/terms", "/terms/"]);
if (pages.has(location.pathname)) setupAnalytics();

function setupAnalytics() {
  const notice = document.createElement("aside");
  notice.className = "analytics-choice";
  notice.setAttribute("aria-label", "Analytics preferences");
  notice.innerHTML = `<p>May we use optional analytics to measure site performance and waitlist signups? <a href="/privacy">Privacy policy</a></p>
    <div><button type="button" data-choice="allow">Allow analytics</button><button type="button" data-choice="decline">Decline</button></div>`;
  const settings = document.querySelector("#analytics-settings");
  if (settings) {
    settings.hidden = false;
    settings.addEventListener("click", () => {
      notice.hidden = false;
      notice.querySelector("button").focus();
    });
  }
  notice.hidden = Boolean(analyticsId(document.cookie)) || document.cookie.split(/;\s*/).includes(preferenceCookie + "=declined");
  document.body.append(notice);

  let client;
  let sdk;
  function start() {
    const id = analyticsId(document.cookie);
    if (location.origin !== analyticsOrigin || !id) return;
    client ??= loadClient(id).then(instance => (sdk = instance));
  }
  start();

  notice.addEventListener("click", event => {
    const choice = event.target.dataset.choice;
    if (!choice) return;
    const value = choice === "allow" ? analyticsId(document.cookie) || crypto.randomUUID() : "declined";
    document.cookie = preferenceCookie + "=" + value + "; Path=/; Max-Age=15552000; SameSite=Lax" +
      (location.protocol === "https:" ? "; Secure" : "");
    notice.hidden = true;
    settings?.focus();
    if (choice === "allow") start();
    else if (client) {
      window.posthog?.opt_out_capturing?.();
      location.reload();
    }
  });

  const form = document.querySelector(".waitlist");
  form?.addEventListener("waitlist-submit", ({ detail }) => {
    if (!analyticsId(document.cookie)) return;
    const { form_location } = detail;
    if (sdk) detail.session_id = sdk.get_session_id();
    const timestamp = new Date();
    client?.then(instance => instance?.capture("waitlist_submitted", { form_location }, { timestamp }));
  });
}

async function loadClient(id) {
  try {
    await new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://us-assets.i.posthog.com/static/array.js";
      script.referrerPolicy = "no-referrer";
      script.onload = resolve;
      script.onerror = reject;
      document.head.append(script);
    });
    if (analyticsId(document.cookie) !== id) return;
    const sdk = window.posthog.init(projectToken, {
      api_host: ingestHost,
      bootstrap: { distinctID: id, isIdentifiedID: false },
      persistence: "sessionStorage",
      person_profiles: "never",
      autocapture: false,
      capture_pageview: false,
      capture_pageleave: false,
      capture_performance: { web_vitals: true, network_timing: false, web_vitals_attribution: false },
      disable_session_recording: true,
      disable_surveys: true,
      advanced_disable_flags: true,
      capture_dead_clicks: false,
      capture_exceptions: false,
      capture_heatmaps: false,
      save_campaign_params: false,
      save_referrer: false,
      before_send: event => analyticsId(document.cookie) === id ? publicEvent(event) : null,
    });
    if (sdk.has_opted_out_capturing()) sdk.opt_in_capturing();
    sdk.capture("$pageview");
    return sdk;
  } catch {
    // Tracking blockers and unavailable analytics must not affect the waitlist.
  }
}

// Allow only the values used in web analytics and the waitlist funnel. In
// particular, drop SDK-generated nested objects that can contain complete URLs.
function publicEvent(event) {
  if (!["$pageview", "$web_vitals", "waitlist_submitted"].includes(event?.event)) return null;
  const properties = {};
  const allowed = ["token", "distinct_id", "$device_id", "$session_id", "$window_id", "$lib", "$lib_version",
    "$browser", "$browser_version", "$os", "$os_version", "$device_type", "$screen_height", "$screen_width",
    "$viewport_height", "$viewport_width", "$host", "$process_person_profile", "form_location"];
  for (const key of allowed) {
    if (key in event.properties) properties[key] = event.properties[key];
  }
  for (const [key, value] of Object.entries(event.properties)) {
    if (/^\$web_vitals_(LCP|INP|CLS|FCP|TTFB)_value$/.test(key) && Number.isFinite(value)) properties[key] = value;
  }
  properties.$pathname = location.pathname;
  properties.$current_url = location.origin + location.pathname;
  if (/^https?:\/\//i.test(document.referrer)) {
    const referrer = new URL(document.referrer);
    properties.$referrer = referrer.origin;
    properties.$referring_domain = referrer.hostname;
  }
  const params = new URLSearchParams(location.search);
  for (const key of ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"]) {
    const value = params.get(key);
    if (value && /^[a-z0-9_-]{1,60}$/i.test(value)) properties[key] = value;
  }
  return { ...event, properties, $set: undefined, $set_once: undefined };
}
