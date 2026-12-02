#!/usr/bin/env node
// Reviewa deploy — self-contained, zero-dependency.
// Served from <your-host>/cli.mjs
// Run:  curl -fsSL <your-host>/cli.mjs -o /tmp/reviewa.mjs && node /tmp/reviewa.mjs deploy <folder>
// Builds a source project if needed (or uses a built folder / single .html file), uploads it, prints the link.
//
// Set REVIEWA_URL to point this at your own deployment (defaults to http://localhost:8787 for local dev).
// If your instance's gate is on and you've added your own auth in front of /api/upload, set whatever
// headers it expects via REVIEWA_UPLOAD_HEADERS (a JSON object string), e.g.:
//   REVIEWA_UPLOAD_HEADERS='{"Authorization":"Bearer ..."}' node reviewa.mjs deploy .

import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";

const API = process.env.REVIEWA_URL || "http://localhost:8787";
let UPLOAD_HEADERS = {};
try { if (process.env.REVIEWA_UPLOAD_HEADERS) UPLOAD_HEADERS = JSON.parse(process.env.REVIEWA_UPLOAD_HEADERS); } catch { /* ignore malformed */ }
const c = { dim: (s) => `\x1b[2m${s}\x1b[0m`, b: (s) => `\x1b[1m${s}\x1b[0m`, g: (s) => `\x1b[32m${s}\x1b[0m`, r: (s) => `\x1b[31m${s}\x1b[0m`, p: (s) => `\x1b[35m${s}\x1b[0m` };
const log = (s) => console.log(c.p("›") + " " + s);
const die = (s) => { console.error(c.r("✖ " + s)); process.exit(1); };

const readJSON = (p) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; } };
const run = (cmd, cwd) => execSync(cmd, { cwd, stdio: "inherit" });
function walk(root, base = root, out = []) {
  for (const n of fs.readdirSync(root)) {
    if (n === "node_modules" || n === ".git" || n === ".DS_Store") continue;
    const f = path.join(root, n), st = fs.statSync(f);
    if (st.isDirectory()) walk(f, base, out); else out.push({ rel: path.relative(base, f).split(path.sep).join("/"), full: f, size: st.size });
  }
  return out;
}

const args = process.argv.slice(2);
if (args[0] !== "deploy") die("usage: node reviewa.mjs deploy [folder-or-html-file] [--id <slug>]");
// Optional stable slug: `--id my-name` (or `--id=my-name`) publishes to a fixed /p/<slug>/ URL and
// overwrites it on re-run (comments preserved). Without it, each deploy gets a fresh random id.
let slug = null;
const rest = [];
for (let i = 1; i < args.length; i++) {
  const a = args[i];
  if ((a === "--id" || a === "--slug") && args[i + 1]) slug = args[++i];
  else if (a.startsWith("--id=")) slug = a.slice(5);
  else if (a.startsWith("--slug=")) slug = a.slice(7);
  else rest.push(a);
}
const target = path.resolve(rest[0] || ".");
if (!fs.existsSync(target)) die("not found: " + target);

try {
  let files;
  if (fs.statSync(target).isFile()) {
    if (!target.toLowerCase().endsWith(".html")) die("point me at a project folder or an .html file.");
    log("Single HTML file — hosting as-is (no build).");
    files = [{ rel: "index.html", full: target, size: fs.statSync(target).size }];
  } else {
    const pkg = readJSON(path.join(target, "package.json"));
    let publishDir = target;
    if (pkg && pkg.scripts && pkg.scripts.build) {
      const peers = pkg.peerDependencies || {}, deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
      log(`Detected a ${deps.vite ? "Vite" : "buildable"} project. Installing dependencies…`);
      run("npm install --no-audit --no-fund", target);
      if (peers.react && !deps.react) { log("Adding react/react-dom (listed as optional peers)…"); run(`npm install react@${peers.react} react-dom@${peers["react-dom"] || peers.react} --no-audit --no-fund`, target); }
      log("Building…"); run("npm run build", target);
      publishDir = ["dist", "build", "out", "public"].map((d) => path.join(target, d)).find((d) => fs.existsSync(path.join(d, "index.html")));
      if (!publishDir) die("build finished but no output folder with index.html (looked in dist/, build/, out/).");
      log(`Built → ${path.relative(target, publishDir) || "."}/`);
    } else if (fs.existsSync(path.join(target, "index.html"))) {
      log("Already built (index.html at the root) — no build needed.");
    } else {
      die("no build script and no index.html at the folder root — point me at a project or a built site.");
    }
    files = walk(publishDir);
  }

  if (!files.length) die("nothing to upload.");
  const bytes = files.reduce((a, f) => a + f.size, 0);
  log(`Uploading ${files.length} file(s) (${(bytes / 1048576).toFixed(1)} MB) to ${API}…`);
  const form = new FormData();
  for (const f of files) form.append(f.rel, new Blob([fs.readFileSync(f.full)]), path.basename(f.rel));
  const uploadUrl = `${API}/api/upload${slug ? `?id=${encodeURIComponent(slug)}` : ""}`;
  const res = await fetch(uploadUrl, { method: "POST", body: form, headers: UPLOAD_HEADERS });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 || res.status === 403) die(`upload rejected (${res.status}) — this instance may require auth in front of /api/upload. Set REVIEWA_UPLOAD_HEADERS if your operator gave you one.`);
  if (!res.ok) die(data.error || `upload failed (${res.status})`);

  console.log("\n" + c.g("✔") + " " + c.b(data.updated ? "Your prototype was updated (same link):" : "Your prototype is live and ready for comments:"));
  console.log("\n    " + c.b(data.url) + "\n");
  console.log(c.dim("  Manage & export:  " + data.manageUrl));
  console.log(c.dim("  Re-run with the same --id to update in place."));
} catch (e) {
  die(e.message);
}
