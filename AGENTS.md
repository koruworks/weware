# AGENTS.md - working on weware.ai

Read README.md first. This repo is a single Cloudflare Worker plus a D1 database for the weware.ai waitlist.

## Layout
- `src/index.js` - the Worker: routing, `/api/join`, `/api/confirm`, rate limit, Fastmail JMAP send
- `src/page.html` - the landing page, bundled as a text module.
- `schema.sql` - the D1 schema. Keep it idempotent (`IF NOT EXISTS`). Add new columns with a separate `ALTER TABLE` migration file.
- `wrangler.jsonc` - the config and resource IDs (the source of truth for bindings)

## Conventions
- Plain JavaScript (ES modules), no build step, no runtime dependencies. Keep it that way unless there's a strong reason.
- Writing style: straight quotes and apostrophes, regular hyphens, no em dashes.
- Copy marked `PLACEHOLDER COPY` belongs to Steven. Don't invent product claims; ask him.
- Never print, log or commit secrets (`TURNSTILE_SECRET`, `FASTMAIL_API_TOKEN`, `IP_SALT`). Use `wrangler secret put`. `.dev.vars` is gitignored.
- Never log full email addresses or IPs in Worker logs.
- Signups must still be stored when email sending fails. Don't make the email step blocking.
- Don't delete or bulk-modify waitlist rows without Steven's explicit OK. Read-only queries are fine.
- No git push or remote creation without Steven's OK. The project repository is https://github.com/koruworks/weware.git.

## Resource IDs (not secrets)
- Cloudflare account: `ad9d7b05085e114d7143fe7966d48e62` (sliechti)
- Zone weware.ai: `e50728e977f61fee403be4066818d0a9`
- Worker: `weware-waitlist`, custom domains `weware.ai` and `www.weware.ai`, plus `weware-waitlist.sliechti.workers.dev`
- D1 `weware-waitlist`: `41cd24f5-80c9-40a8-80bd-db91f4991fd0`
- Turnstile sitekey: `0x4AAAAAAGJBfIpmiPn5m9lc`
- Registrar: Namecheap (account sliechti), nameservers `ivy.ns.cloudflare.com`, `titan.ns.cloudflare.com`

## Checks before deploying
- `node --check src/index.js`
- `npx wrangler deploy --dry-run`
- After the deploy, run `curl https://weware.ai/api/health` and confirm the landing page loads.
