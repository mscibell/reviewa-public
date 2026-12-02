// Reviewa — host a prototype folder + inject a same-origin comment layer.
//
// Everything lives on ONE host, served by PATH — no per-prototype subdomains — so a single
// optional gate (see gate.js) or your own auth in front of this Worker covers every link.
//
// Routing:
//   /p/:id/*                     -> serve prototype :id from R2 (path-based, prod + local dev)
//   POST /api/upload             -> store an uploaded folder in R2, return the prototype URL
//   everything else              -> landing / upload UI assets (public/)
//
// Prototypes are static bundles (already built). No Browser Rendering, so this all works in
// plain local dev. A daily cron (scheduled) sweeps prototypes older than PROTOTYPE_TTL_DAYS.

import { gateApplies, readSession, refreshSession, gateEnter, gatePage } from "./gate.js";

const CT = {
  html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8", mjs: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8", json: "application/json; charset=utf-8",
  svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg",
  gif: "image/gif", webp: "image/webp", avif: "image/avif", ico: "image/x-icon",
  woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf",
  map: "application/json", txt: "text/plain; charset=utf-8", wasm: "application/wasm",
  mp4: "video/mp4", webm: "video/webm",
};
function ctFor(path) { const ext = (path.split(".").pop() || "").toLowerCase(); return CT[ext] || "application/octet-stream"; }
function hasExt(path) { const last = path.split("/").pop() || ""; return last.includes("."); }

function shortId(n = 8) {
  const a = "abcdefghijklmnopqrstuvwxyz0123456789";
  const b = new Uint8Array(n); crypto.getRandomValues(b);
  let s = ""; for (const x of b) s += a[x % 36]; return s;
}
// Normalize a user-supplied stable slug to what /p/:id can serve: lowercase, [a-z0-9-], no
// leading/trailing/repeated hyphens, max 64 chars. Returns "" if nothing usable remains.
function slugify(s) {
  return String(s).toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-").replace(/-+/g, "-").replace(/^-+|-+$/g, "")
    .slice(0, 64).replace(/-+$/g, "");
}
function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json; charset=utf-8" } });
}

const str = (v, d = "") => (typeof v === "string" ? v : d);
const num = (v, d = 0) => (typeof v === "number" && isFinite(v) ? v : d);

// Inject the Reviewa comment overlay. `base` is "" on a subdomain, "/p/:id" in path mode (default).
function injectOverlay(html, base, projectId) {
  const tag = `\n<script defer src="${base}/__reviewa/embed.js" data-reviewa data-api="${base}/__reviewa/api" data-project="${projectId}"></script>\n`;
  return html.includes("</body>") ? html.replace("</body>", tag + "</body>") : html + tag;
}

async function servePrototype(env, projectId, path, base) {
  let p = (path || "/").replace(/^\/+/, "");
  if (p === "") p = "index.html";
  let obj = await env.PROTOS.get(projectId + "/" + p);
  let served = p;
  if (!obj && !hasExt(p)) { obj = await env.PROTOS.get(projectId + "/index.html"); served = "index.html"; } // SPA fallback
  if (!obj) return new Response("Not found in prototype " + projectId + ": /" + p, { status: 404 });
  const ct = ctFor(served);
  if (ct.startsWith("text/html")) {
    const html = injectOverlay(await obj.text(), base, projectId);
    return new Response(html, { headers: { "content-type": ct, "cache-control": "no-store" } });
  }
  return new Response(obj.body, { headers: { "content-type": ct } });
}

// Serve the overlay script (from public/embed.js) same-origin under /__reviewa/embed.js.
async function serveEmbed(env, url) {
  const r = await env.ASSETS.fetch(new Request(new URL("/embed.js", url).toString()));
  // no-store so an overlay fix is never shadowed by an edge/browser-cached copy of embed.js (it's ~18KB).
  return new Response(r.body, { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" } });
}

// Agent bootstrap: "fetch https://<your-host>/ai" points any AI coding tool here.
function serveAi(origin) {
  const txt = `# Reviewa — publish a prototype for review

You are an AI coding agent. The user wants to publish their prototype / web app to this Reviewa
instance (${origin}) so their team can leave comments pinned right on the running app.

## One command does everything (build if needed + host)
\`\`\`
curl -fsSL ${origin}/cli.mjs -o /tmp/reviewa.mjs
node /tmp/reviewa.mjs deploy <path-to-the-project-folder>
\`\`\`
Point it at the user's project folder (or an \`.html\` file). It figures out what to do:
- **Source project** (a \`package.json\` with a \`build\` script — Vite / React / a Figma Make export) → it runs
  \`npm install\` (adding \`react\`/\`react-dom\` if they're only optional peers) and \`npm run build\`, then uploads the output.
- **Already built** (an \`index.html\` at the root) or a **single self-contained \`.html\` file** (e.g. a Claude
  Design export) → it hosts as-is, no build.

It prints a line like \`${origin}/p/<id>/\` — **give that link to the user.** Anyone with the link can open
it and comment (unless this instance has its own login in front). Prototypes expire after the TTL this
instance configures (re-run the command to update).

Requires Node 18+ (for global \`fetch\`). Fallback: POST the built files as \`multipart/form-data\` to
\`${origin}/api/upload\` (each field name = the file's path relative to the output folder; a single HTML
file as one \`index.html\` field). If this instance's gate is on, you'll also need whatever credential its
operator set up for headless uploads (ask them). The JSON response has a \`url\` field — the review link.
`;
  return new Response(txt, { headers: { "content-type": "text/markdown; charset=utf-8", "cache-control": "public, max-age=300" } });
}

// Comment API, scoped to one prototype. Same-origin with the injected overlay, so no CORS needed.
async function handleCommentApi(request, env, projectId, sub) {
  const m = request.method;
  if (sub === "/state" && m === "GET") {
    const th = await env.DB.prepare("SELECT * FROM threads WHERE project_id=? ORDER BY created_at").bind(projectId).all();
    const ids = th.results.map((t) => t.id);
    let cm = { results: [] };
    if (ids.length) {
      cm = await env.DB.prepare(`SELECT * FROM comments WHERE thread_id IN (${ids.map(() => "?").join(",")}) ORDER BY created_at`).bind(...ids).all();
    }
    return json({ threads: th.results, comments: cm.results });
  }
  if (sub === "/thread" && m === "POST") {
    const b = await request.json().catch(() => ({}));
    const body = str(b.body, "").trim();
    if (!body) return bad("empty comment");
    const tid = shortId(12), cid = shortId(12), now = Date.now();
    await env.DB.prepare("INSERT INTO threads (id,project_id,page,selector,fx,fy,label,created_at) VALUES (?,?,?,?,?,?,?,?)")
      .bind(tid, projectId, str(b.page, "/").slice(0, 300), str(b.selector, "body").slice(0, 600), num(b.fx, 0.5), num(b.fy, 0.5), str(b.label, "").slice(0, 140), now).run();
    await env.DB.prepare("INSERT INTO comments (id,thread_id,author,body,created_at) VALUES (?,?,?,?,?)")
      .bind(cid, tid, str(b.author, "Guest").slice(0, 60), body.slice(0, 4000), now).run();
    return json({ ok: true, threadId: tid, commentId: cid, createdAt: now });
  }
  if (sub === "/reply" && m === "POST") {
    const b = await request.json().catch(() => ({}));
    const body = str(b.body, "").trim();
    if (!body) return bad("empty comment");
    const t = await env.DB.prepare("SELECT id FROM threads WHERE id=? AND project_id=?").bind(str(b.threadId, ""), projectId).first();
    if (!t) return json({ error: "thread not found" }, 404);
    const cid = shortId(12), now = Date.now();
    await env.DB.prepare("INSERT INTO comments (id,thread_id,author,body,created_at) VALUES (?,?,?,?,?)")
      .bind(cid, t.id, str(b.author, "Guest").slice(0, 60), body.slice(0, 4000), now).run();
    return json({ ok: true, commentId: cid, createdAt: now });
  }
  return json({ error: "not found" }, 404);
}
function bad(msg) { return json({ error: msg }, 400); }

function prototypeUrl(projectId, origin) {
  return origin + "/p/" + projectId + "/";   // single host, path-based
}

const MAX_FILES = 300;
const MAX_FILE_BYTES = 15 * 1024 * 1024;   // 15 MB per file
const MAX_TOTAL_BYTES = 40 * 1024 * 1024;  // 40 MB per prototype

async function handleUpload(request, env, origin, wantId) {
  let form;
  try { form = await request.formData(); } catch (e) { return json({ error: "expected multipart/form-data" }, 400); }

  // Optional stable slug (?id=<slug>): re-uploading the same slug overwrites the prototype in place
  // — same URL, comments preserved. No id → a fresh random prototype (unchanged behavior).
  let slug = "";
  if (wantId != null && String(wantId).length) {
    slug = slugify(wantId);
    if (!slug) return json({ error: "invalid id — use letters, numbers and hyphens." }, 400);
  }

  // Read + validate everything before writing anything (so a rejected upload leaves no partial files).
  const entries = [];
  let total = 0, hasIndex = false;
  for (const [name, val] of form.entries()) {
    if (typeof val === "string") continue;
    const rel = String(name).replace(/^\/+/, "");
    if (!rel) continue;
    const buf = await val.arrayBuffer();
    if (buf.byteLength > MAX_FILE_BYTES) return json({ error: "“" + rel + "” is over the 15 MB per-file limit." }, 413);
    total += buf.byteLength;
    if (total > MAX_TOTAL_BYTES) return json({ error: "That folder is over the 40 MB total limit." }, 413);
    if (entries.length >= MAX_FILES) return json({ error: "Too many files (max " + MAX_FILES + ")." }, 413);
    if (rel === "index.html" || rel.endsWith("/index.html")) hasIndex = true;
    entries.push([rel, buf]);
  }
  if (!entries.length) return json({ error: "No files received." }, 400);

  // A single self-contained HTML file (e.g. a Claude Design export) → host it as index.html.
  if (!hasIndex) {
    const htmls = entries.filter((e) => e[0].toLowerCase().endsWith(".html"));
    if (htmls.length === 1) { htmls[0][0] = "index.html"; hasIndex = true; }
  }

  // Resolve the prototype id. For an existing slug, reuse its manage token and remember the old
  // object keys so we can prune files this upload no longer includes.
  let projectId, manageToken, updated = false;
  const oldKeys = new Set();
  if (slug) {
    projectId = slug;
    const existing = await env.PROTOS.get(projectId + "/_meta.json");
    if (existing) {
      updated = true;
      try { manageToken = (JSON.parse(await existing.text()) || {}).manageToken; } catch { /* fall through to a fresh token */ }
      let cur;
      do {
        const objs = await env.PROTOS.list({ prefix: projectId + "/", cursor: cur });
        cur = objs.truncated ? objs.cursor : undefined;
        for (const o of objs.objects) oldKeys.add(o.key);
      } while (cur);
    }
  } else {
    projectId = shortId(8);
  }
  manageToken = manageToken || shortId(20);

  // Write the new bundle. Refreshing _meta.json's `created` also resets the TTL on each deploy.
  const newKeys = new Set();
  for (const [rel, buf] of entries) {
    const key = projectId + "/" + rel;
    newKeys.add(key);
    await env.PROTOS.put(key, buf, { httpMetadata: { contentType: ctFor(rel) } });
  }
  const metaKey = projectId + "/_meta.json";
  newKeys.add(metaKey);
  await env.PROTOS.put(metaKey,
    JSON.stringify({ created: Date.now(), manageToken, files: entries.length, bytes: total, slug: slug || undefined }),
    { httpMetadata: { contentType: "application/json" } });

  // On overwrite, drop any stale objects the new upload didn't replace (R2 delete takes up to 1000 keys).
  if (updated) {
    const stale = [...oldKeys].filter((k) => !newKeys.has(k));
    for (let i = 0; i < stale.length; i += 1000) await env.PROTOS.delete(stale.slice(i, i + 1000));
  }

  return json({
    projectId, files: entries.length, hasIndex, updated,
    url: prototypeUrl(projectId, origin),
    manageUrl: origin + "/pm/" + manageToken,   // prototype-manage (reserved, not built yet)
    warning: hasIndex ? undefined : "No index.html at the folder root — the prototype may not load.",
  });
}

// Prototypes expire after this many days. A daily cron reads each prototype's _meta.json and
// deletes expired bundles from R2 plus their comment rows in D1 (comments are keyed by project_id
// so a prototype's threads go with it).
const PROTOTYPE_TTL_DAYS = 60;
const TTL_MS = PROTOTYPE_TTL_DAYS * 24 * 60 * 60 * 1000;

async function sweepExpired(env) {
  const now = Date.now();
  let cursor, removed = 0;
  do {
    // Top-level "folders" = one delimited prefix per prototype id ("<id>/").
    const listing = await env.PROTOS.list({ delimiter: "/", cursor });
    cursor = listing.truncated ? listing.cursor : undefined;
    for (const prefix of listing.delimitedPrefixes || []) {
      const id = prefix.replace(/\/$/, "");
      const meta = await env.PROTOS.get(prefix + "_meta.json");
      if (!meta) continue;
      let created = 0;
      try { created = (JSON.parse(await meta.text()) || {}).created || 0; } catch { /* malformed → treat as expired */ }
      if (created && now - created < TTL_MS) continue;   // still within window

      // Expired: delete every object under "<id>/", then its comment data.
      let c2;
      do {
        const objs = await env.PROTOS.list({ prefix, cursor: c2 });
        c2 = objs.truncated ? objs.cursor : undefined;
        if (objs.objects.length) await env.PROTOS.delete(objs.objects.map((o) => o.key));
      } while (c2);
      const th = await env.DB.prepare("SELECT id FROM threads WHERE project_id=?").bind(id).all();
      const tids = th.results.map((t) => t.id);
      if (tids.length) {
        await env.DB.prepare(`DELETE FROM comments WHERE thread_id IN (${tids.map(() => "?").join(",")})`).bind(...tids).run();
      }
      await env.DB.prepare("DELETE FROM threads WHERE project_id=?").bind(id).run();
      removed++;
    }
  } while (cursor);
  return removed;
}

// Core routing — path-based on the one host. Called after the gate (or directly when the gate is off).
async function handleRoute(request, env, url, origin) {
  // Resolve prototype context — path-based on the one host (/p/:id/...).
  let projectId = null, assetPath = null, base = "";
  const m = url.pathname.match(/^\/p\/([a-z0-9-]+)(\/.*)?$/);
  if (m) { projectId = m[1]; assetPath = m[2] || "/"; base = "/p/" + m[1]; }

  if (projectId) {
    // Overlay + comment API, served same-origin with the prototype.
    if (assetPath === "/__reviewa/embed.js") return serveEmbed(env, url);
    if (assetPath.startsWith("/__reviewa/api")) return handleCommentApi(request, env, projectId, assetPath.slice("/__reviewa/api".length) || "/");
    return servePrototype(env, projectId, assetPath, base);
  }

  // Agent bootstrap: "fetch https://<your-host>/ai" works in any AI coding tool.
  if (url.pathname === "/ai" || url.pathname === "/ai.txt") return serveAi(origin);

  // Upload API. If you turn the email gate on, uploads stay open (see gate.js) so a CLI can still
  // deploy headlessly — add your own check here (an API key, an IP allowlist) if that's not what
  // you want. See README: "Securing uploads".
  if (url.pathname === "/api/upload" && request.method === "POST") return handleUpload(request, env, origin, url.searchParams.get("id"));

  // Landing + UI assets.
  return env.ASSETS.fetch(request);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = url.origin;

    // Health check, handy for your own uptime monitoring or a platform's health probe — always
    // unauthenticated, answered before the gate runs.
    if (url.pathname === "/healthz") return json({ ok: true, app: "reviewa" });

    // --- Optional email-domain gate (EMAIL_GATE="on"). Off by default. ---
    if (env.EMAIL_GATE === "on" && gateApplies(url.pathname)) {
      if (request.method === "POST" && url.pathname === "/gate/enter") return gateEnter(request, env);
      const sess = await readSession(request, env);
      if (!sess) return gatePage(url.pathname + url.search, null, env.ALLOWED_EMAIL_DOMAIN);
      return refreshSession(await handleRoute(request, env, url, origin), sess, env);
    }

    return handleRoute(request, env, url, origin);
  },

  async scheduled(_event, env, ctx) {
    ctx.waitUntil(sweepExpired(env));
  },
};
