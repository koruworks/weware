# weware.ai - waitlist site

A simple "join the waitlist" landing page for **weware.ai** that runs only on Cloudflare:

- **Cloudflare Worker** (`weware-waitlist`) serves the landing page and the API
- **D1** (`weware-waitlist`) stores signups
- **Fastmail JMAP** sends the double opt-in confirmation email

The landing page and early access screen follow the designs in `weware.pen`. The workspace on the landing page is an interactive example. Both forms join the waitlist.

## Architecture

```
browser --> weware.ai (Worker custom domain)
              GET  /                 landing page (src/page.html)
              GET  /login            early access screen (src/login.html)
              POST /api/join         validate email -> rate limit -> insert in D1 -> send confirm email
              GET  /api/confirm?token=...   marks the signup confirmed (double opt-in)
              GET  /api/health       {"ok":true}
            www.weware.ai --> 301 to https://weware.ai
```

- The Worker bundles both HTML templates as text modules. Wrangler serves the styles, client script, and design assets from `public/` in the same deployment.
- Duplicate emails get a polite "you're already on the list". If the earlier signup is still unconfirmed, the confirmation email is re-sent.
- Rate limit: `RATE_LIMIT_PER_HOUR` join attempts per hashed IP per hour (default 10), tracked in the `join_attempts` table.
- IPs are never stored in clear, only `sha256(IP_SALT:ip)`.
- Emails are sent in `ctx.waitUntil`, so the response does not wait for Fastmail. If `FASTMAIL_API_TOKEN` is missing, the signup is still stored with `email_status = 'skipped'`. Other values are `sent` and `error` (check the Worker logs).

## PostHog analytics

On weware.ai, visitors can opt in to analytics and change their choice on the privacy page. The public project token and US ingestion host are in `public/posthog-config.js`. Local and preview sites do not send events.

PostHog Web Analytics shows pageviews, referring sites, campaign tags, device types and Core Web Vitals. For a signup funnel, use `$pageview` followed by `waitlist_joined` and break down the first step by referring domain or UTM source. Compare `waitlist_submitted` and `waitlist_joined` by `form_location` for the homepage and login forms. A new D1 row triggers a join. A first confirmation triggers `waitlist_confirmed` when the confirming browser has opted in. For total confirmations across all browsers and consent choices, use D1.

## Cloudflare resources

| Resource | Value |
|---|---|
| Account | sliechti (`ad9d7b05085e114d7143fe7966d48e62`) |
| Zone | weware.ai (`e50728e977f61fee403be4066818d0a9`), nameservers `ivy.ns.cloudflare.com`, `titan.ns.cloudflare.com` |
| Worker | `weware-waitlist` (also at https://weware-waitlist.sliechti.workers.dev) |
| Custom domains | `weware.ai`, `www.weware.ai` |
| D1 | `weware-waitlist` (`41cd24f5-80c9-40a8-80bd-db91f4991fd0`) |

The domain is registered at Namecheap, with its nameservers pointed at Cloudflare.

## Configuration

Plain vars (in `wrangler.jsonc`): `SITE_URL`, `FROM_EMAIL` (default `hello@weware.ai`), `FROM_NAME`, `RATE_LIMIT_PER_HOUR`.

Secrets (never commit them; set with `npx wrangler secret put NAME`):

| Secret | Status | Notes |
|---|---|---|
| `IP_SALT` | set | random salt for IP hashing |
| `FASTMAIL_API_TOKEN` | **missing** | Fastmail API token with **Email** and **Email submission** scopes |

## Setup / development

```bash
npm install
cp .dev.vars.example .dev.vars      # local secrets
npm run db:init:local               # create tables in the local D1
npm run dev                         # http://localhost:8787
```

## Deploy

```bash
npx wrangler login                  # once
npm run deploy                      # wrangler deploy
npm run db:init                     # only if the schema changed (statements are IF NOT EXISTS)
```

The Worker in production was first deployed through the Cloudflare API with the same code and bindings as `wrangler.jsonc`. The next `wrangler deploy` takes over. Secrets are kept across deploys.

## Export the waitlist

```bash
npm run export > waitlist.json
# or CSV-style:
npx wrangler d1 execute weware-waitlist --remote --command "SELECT email, created_at, confirmed FROM waitlist ORDER BY created_at"
# counts:
npx wrangler d1 execute weware-waitlist --remote --command "SELECT COUNT(*) total, SUM(confirmed) confirmed FROM waitlist"
```

You can also browse the table in the Cloudflare dashboard under Storage & Databases > D1 > weware-waitlist.

## Email (Fastmail) setup - pending

1. DONE (Nov 19, 2026): Fastmail DNS is in the Cloudflare zone, all DNS only: MX us1-smtp.messagingengine.com (10) and us2-smtp.messagingengine.com (20), DKIM CNAMEs fm1/fm2/fm3._domainkey -> fmN.weware.ai.dkim.fmhosted.com, SPF `v=spf1 include:spf.messagingengine.com ~all`, and DMARC `v=DMARC1; p=none; adkim=s; aspf=s`. Make sure weware.ai is added under Fastmail Settings > Domains. Tighten DMARC and add rua once reports have a mailbox.
2. Create the address or alias `hello@weware.ai` (or change `FROM_EMAIL`). It must be a sending identity on the Fastmail account.
3. Under Settings > Privacy & Security > API tokens, create a token with **Email** and **Email submission** access, then run `npx wrangler secret put FASTMAIL_API_TOKEN`.
4. Test with a real signup, then check `email_status` in D1.
