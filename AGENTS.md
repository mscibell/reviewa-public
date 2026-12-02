# AGENTS.md — working in this repo

This file briefs an AI coding agent (or a human contributor) on how Reviewa is put together, so you
can make changes confidently without re-deriving the architecture from scratch. For *using* a
running instance, see [README.md](README.md) instead — this file is about editing the code.

## The one load-bearing idea

**One host, path-based, no per-prototype subdomains.** Every prototype lives at
`<host>/p/<id>/`, served by the same Worker that serves the landing page and handles uploads. This
is what lets a single optional gate (or none) cover every link uniformly, and it's why you should
never reach for `<id>.<host>` as a routing scheme — it would need its own wildcard DNS/TLS and
defeats the point.

## File map

```
src/worker.js     Routing, upload handling, prototype serving, comment API, the expiry cron.
src/gate.js       Optional email-domain gate (cookie session, unlock page). Self-contained.
schema.sql        D1 schema: threads (a pin) -> comments.
public/index.html Landing page.
public/prototype.html  Drop-to-upload page + inline upload JS + privacy copy.
public/embed.js   The comment overlay injected into every served prototype. Shadow-DOM isolated.
public/cli.mjs    Zero-dependency Node script a user (or an agent) runs to build+upload a project.
                  Served live at <host>/cli.mjs so `curl <host>/cli.mjs | node -` style use works.
wrangler.jsonc    Cloudflare bindings (R2, D1, assets, cron, vars) + the `EMAIL_GATE` toggle.
.claude/launch.json  Dev-server config for Claude Code's browser preview tooling, if you use it.
```

There is no build step and no framework — everything is hand-written HTML/CSS/vanilla JS and a
single Worker module. Keep it that way; this project's whole value proposition is "clone it,
point two bindings at your account, deploy" with nothing to compile.

## How a prototype gets served

1. `POST /api/upload` (handled in `src/worker.js`) validates the multipart form, writes each file
   to R2 under `<projectId>/<relpath>`, and writes a `<projectId>/_meta.json` (creation time,
   manage token, file count). A `?id=<slug>` query param makes the upload idempotent at a stable
   URL instead of minting a random id — re-uploading the same slug overwrites in place.
2. `GET /p/:id/*` reads the matching R2 object. If the response is HTML, `injectOverlay()` splices
   a `<script>` tag for `embed.js` right before `</body>` (or appends it if there's no `</body>` —
   some exports omit it).
3. The injected script points `data-api` at `/p/:id/__reviewa/api`, which `handleRoute()` routes to
   `handleCommentApi()` — same-origin, so no CORS headers are needed anywhere in this codebase.
4. `scheduled()` runs daily, reads every prototype's `_meta.json`, and deletes anything older than
   `PROTOTYPE_TTL_DAYS` (R2 objects + its D1 `threads`/`comments` rows).

If you add a new route, put it in `handleRoute()` (after the gate, if any — see below), not
directly in the top-level `fetch()`, so the email gate (when enabled) covers it automatically.
`gateApplies()` in `gate.js` is the one place that carves out exceptions (currently `/ai`,
`/ai.txt` and `/api/upload`, so headless/CLI flows keep working even when the gate is on).

## Testing locally

```bash
npm run dev
```

`wrangler dev --local` runs the whole stack (Worker, R2, D1) against local emulated storage — no
real Cloudflare account calls happen except the one-time `wrangler r2 bucket create` /
`wrangler d1 create` from the README's setup. Upload a test prototype at
`http://localhost:8787/prototype.html`, confirm the overlay appears on the hosted page, leave a
comment, reload and confirm it persisted. If you touched `schema.sql`, re-run
`npm run db:init` (no `:remote`) to apply it to the local D1.

There's no automated test suite. When changing `src/worker.js` or `src/gate.js`, manually exercise:
upload → view → comment → reply, and (if you touched the gate) the unlock flow with an allowed and
a rejected email.

## Conventions worth keeping

- **No monospace as UI chrome.** Labels, badges, nav, metric readouts — all system sans
  (`system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`), with
  `font-variant-numeric: tabular-nums` where numbers need to align. The *only* legitimate use of a
  monospace face in this codebase is an actual code snippet shown as code (the CLI command blocks
  in `prototype.html`). Reach for uppercase + letter-spacing on the sans face instead of mono when
  you want something to read as a "label."
- **No build tooling.** Don't introduce a bundler, TypeScript, or a frontend framework. If a page
  needs a few more interactions, write a few more lines of vanilla JS in its own `<script>` block.
- **Comments explain *why*, not *what.*** The existing code is sparse on comments; where one
  exists, it's because something is non-obvious (a security tradeoff, a Workers-runtime quirk, an
  ordering requirement). Match that density — don't add comments restating what a line already
  says.
- **Keep the Worker dependency-free.** `src/worker.js` and `src/gate.js` use only Workers-runtime
  globals (`crypto.subtle`, `fetch`, R2/D1 bindings) — no `npm install`-ed runtime dependencies.
  `public/cli.mjs` is similarly zero-dependency Node (uses only `node:fs`, `node:path`,
  `node:child_process`, and global `fetch`/`FormData`/`Blob`).
- **Large-file edits:** if you're regenerating a big file (`public/embed.js` or `public/prototype.html`
  are the two over ~300 lines), prefer small targeted edits over rewriting the whole file in one
  shot — easier to review, and avoids accidentally dropping unrelated functionality.

## What's intentionally not built

- **`/pm/:token`** (prototype management — view/export/delete your own prototype by its manage
  token) is a reserved route; `handleUpload()` already returns a `manageUrl` for it, but there's no
  handler yet.
- **A "snapshot a live URL" flow** (as opposed to uploading a built prototype) isn't implemented —
  there's no Browser Rendering binding wired up. If you add one, it needs its own KV/D1 and won't
  work in local dev (Browser Rendering doesn't run under `wrangler dev --local`).
- **No automated tests, no CI config.** Keep changes manually verified (see "Testing locally")
  until someone adds one.

## If you're setting up *your own* deployment, not just reading the code

Don't edit this file for that — see [README.md](README.md). This file is for people changing the
software itself.
