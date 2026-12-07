// PostHog's public ingest token is also used by the browser SDK.
export const projectToken = "phc_txYLpNjGVcFGKJGtNy35yv37wDsm9iFHfUoR2ejC3qD9";
export const ingestHost = "https://us.i.posthog.com";
export const analyticsOrigin = "https://weware.ai";
export const preferenceCookie = "weware_analytics";

export function analyticsId(cookies) {
  const value = cookies?.split(/;\s*/).find(pair => pair.startsWith(preferenceCookie + "="))?.split("=")[1];
  return /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(value) ? value : null;
}
