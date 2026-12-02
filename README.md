# Reviewa

Host a built prototype (a static site, a Vite/React build, a single self-contained HTML export)
and get back a link where anyone can view it and leave comments **pinned to the actual element on
the page** — like commenting in a doc, but on a running app instead of a static mock.

Runs entirely on [Cloudflare Workers](https://workers.cloudflare.com/), [R2](https://developers.cloudflare.com/r2/)
(file storage) and [D1](https://developers.cloudflare.com/d1/) (comment threads). No servers to
manage, and the whole thing fits in Cloudflare's free tier for light/moderate use.

This is the self-hostable, generic version of the tool — bring your own domain, your own gate (or
none at all), your own retention window.

## How it works

- You drop a built prototype (folder or single `.html` file) on the upload page, or run the CLI
  (`cli.mjs`) against a project folder.
- The Worker stores it in R2 under a short random (or custom) id and hands back a link:
  `https://<your-host>/p/<id>/`.
- Opening that link serves the prototype from R2 and injects a small comment overlay
  (`public/embed.js`) into the page before `</body>`. The overlay is same-origin, so it talks to
  the comment API with no CORS setup.
- Comments are threads anchored to a CSS selector + fractional offset within the element, scoped
  by prototype id, stored in D1 (`schema.sql`).
- A daily cron job deletes prototypes (and their comments) past a configurable retention window
  (60 days by default).

See [AGENTS.md](AGENTS.md) for the file-by-file architecture if you're going to work on the code.

## Prerequisites

- A [Cloudflare account](https://dash.cloudflare.com/sign-up) (the free plan works)
- [Node.js](https://nodejs.org/) 18+
- The [`wrangler` CLI](https://developers.cloudflare.com/workers/wrangler/) — installed as a dev
  dependency below, or globally with `npm install -g wrangler`

## Setup

### 1. Clone and install

```bash
git clone https://github.com/Marc4211/reviewa-public.git reviewa
cd reviewa
npm install
```

### 2. Log in to Cloudflare

```bash
npx wrangler login
```

### 3. Create the R2 bucket

This is where uploaded prototype files live.

```bash
npx wrangler r2 bucket create reviewa-prototypes
```

If this is the first time your account has used R2, the Cloudflare dashboard may ask you to
enable the R2 product first (one-time, still free-tier eligible) before the command above works.

### 4. Create the D1 database

This is where comment threads live.

```bash
npx wrangler d1 create reviewa-proto
```

The command prints a `database_id`. Open [`wrangler.jsonc`](wrangler.jsonc) and paste it in,
replacing `REPLACE-WITH-YOUR-D1-DATABASE-ID`:

```jsonc
"d1_databases": [
  { "binding": "DB", "database_name": "reviewa-proto", "database_id": "<paste-it-here>" }
],
```

Then load the schema:

```bash
npm run db:init:remote
```

(`npm run db:init` — no `:remote` — runs it against the **local** D1 used by `npm run dev`
instead, which you'll also want for local development.)

### 5. Local development

```bash
npm run dev
```

This starts `wrangler dev --local` on `http://localhost:8787`. Uploads, hosting, serving, overlay
injection and commenting all work fully offline — nothing above needs to hit real Cloudflare
infrastructure except the one-time `r2 bucket create` / `d1 create` calls.

### 6. Deploy

```bash
npm run deploy
```

`wrangler deploy` prints a `https://reviewa.<your-subdomain>.workers.dev` URL. That's a fully
working deployment — the rest of this README is optional polish.

## Optional: custom domain

By default Reviewa deploys to the free `*.workers.dev` subdomain. To put it on your own domain
(it must already be a domain or subdomain on this Cloudflare account):

1. Uncomment the `routes` block in `wrangler.jsonc` and set `pattern` to your domain, e.g.
   `"reviewa.yourcompany.com"`.
2. Make sure that hostname has a DNS record in this Cloudflare account (even a placeholder one —
   `wrangler deploy` with a `custom_domain: true` route will create/attach the route for you on
   first deploy, but the zone itself has to already be on your account).
3. Redeploy: `npm run deploy`.

## Optional: gate the site to your own email domain

By default `EMAIL_GATE` is `"off"` in `wrangler.jsonc` — anyone with a prototype link can open it
and comment, no login. If you want to restrict that to people with an email on your own domain
(an honor-system check — it confirms the *domain* of the typed address, not that the person
actually owns it; see the comment at the top of [`src/gate.js`](src/gate.js) for why that's a
deliberate tradeoff, and what to use instead if you need real auth):

1. Set a session-signing secret. Generate one with `openssl rand -hex 32`, then:
   ```bash
   npx wrangler secret put GATE_SESSION_SECRET
   ```
   (paste the generated value when prompted). For local dev, copy
   [`.dev.vars.example`](.dev.vars.example) to `.dev.vars` and put the same value there —
   `wrangler dev` loads it automatically, and it's gitignored.
2. In `wrangler.jsonc`, set:
   ```jsonc
   "vars": { "EMAIL_GATE": "on", "ALLOWED_EMAIL_DOMAIN": "yourcompany.com" }
   ```
   (`ALLOWED_EMAIL_DOMAIN` takes a comma-separated list if you need more than one domain; leave it
   empty to accept any well-formed email while still requiring one to be typed.)
3. Redeploy.

If you need real authentication (actual proof of identity, SSO, 2FA), don't use this gate as your
only line of defense — put Reviewa behind [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/policies/access/),
your own SSO provider, or a reverse proxy that handles auth before traffic reaches the Worker, and
leave `EMAIL_GATE` off (it would otherwise double-prompt).

## Securing uploads

`POST /api/upload` has no auth by default — this is appropriate for an internal tool or a gated
instance (where the email gate or Cloudflare Access already covers it, since `gateApplies()` in
`src/gate.js` always lets uploads through so headless/CLI deploys keep working), but if you're
running a public, ungated instance, think about what stops a stranger from uploading content. The
cheapest option is an API key checked in `handleUpload()` ([`src/worker.js`](src/worker.js)); the
CLI (`public/cli.mjs`) already supports sending arbitrary headers via `REVIEWA_UPLOAD_HEADERS` so
it can carry one.

## Configuration reference

All of these live in [`wrangler.jsonc`](wrangler.jsonc) unless noted:

| Setting | Default | What it does |
|---|---|---|
| `vars.EMAIL_GATE` | `"off"` | Turn on the built-in email-domain gate (see above). |
| `vars.ALLOWED_EMAIL_DOMAIN` | `""` (any) | Comma-separated domain(s) the gate accepts. |
| `routes` | commented out | Custom domain instead of `*.workers.dev`. |
| `triggers.crons` | `0 3 * * *` | When the daily expiry sweep runs. |
| `PROTOTYPE_TTL_DAYS` (in `src/worker.js`) | `60` | How long a prototype lives before the sweep deletes it. |
| `MAX_FILES` / `MAX_FILE_BYTES` / `MAX_TOTAL_BYTES` (in `src/worker.js`) | 300 files / 15 MB / 40 MB | Upload limits. |

## Limits of what gets hosted

Reviewa hosts **static files only** — no server-side code runs for a prototype. A Vite/React/plain
HTML build works great. A prototype that expects its own backend (an API server, SSR) will upload
fine but any server-dependent content won't load; the upload page warns about this when it detects
likely server calls.

## License

MIT — see [LICENSE](LICENSE).
