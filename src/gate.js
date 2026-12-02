// Optional self-hosted email-domain gate.
//
// Flow: an ungated visitor gets the unlock page; they type an email on an allowed domain; we set
// a signed, sliding session cookie and let them in. No code sent, no password, no seats. This is
// an honor-system domain check (we confirm the typed address's domain matches; we do NOT prove
// ownership) — deliberately, so it needs no email provider. If you need real authentication, put
// Reviewa behind Cloudflare Access, your own SSO, or a reverse proxy instead, and leave EMAIL_GATE
// "off".
//
// Enabled by the EMAIL_GATE="on" var; configure with ALLOWED_EMAIL_DOMAIN (comma-separated, e.g.
// "example.com,example.org" — leave empty to accept any well-formed email). Requires the
// GATE_SESSION_SECRET secret (HMAC key).

const COOKIE = "reviewa_session";
const SESSION_TTL_MS = 60 * 24 * 60 * 60 * 1000;   // 60 days
const SLIDE_AFTER_MS = 24 * 60 * 60 * 1000;         // re-issue the cookie at most ~once/day

const enc = new TextEncoder();
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const b64urlStr = (s) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64urlStr = (s) => decodeURIComponent(escape(atob(s.replace(/-/g, "+").replace(/_/g, "/"))));

async function hmacKey(secret) {
  return crypto.subtle.importKey("raw", enc.encode(secret || ""), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
}
async function sign(body, secret) {
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(body));
  return b64url(sig);
}

// Which paths the gate protects. /ai (agent bootstrap) and /api/upload stay open so a CLI or
// agent can still deploy headlessly; put real auth on /api/upload yourself if you need it (see
// README: "Securing uploads"). /healthz is already answered before the gate runs.
export function gateApplies(pathname) {
  if (pathname === "/ai" || pathname === "/ai.txt") return false;
  if (pathname === "/api/upload") return false;
  return true;
}

// Honor-system domain check: the address must be a well-formed email whose domain matches one of
// `allowedDomains` (or any domain, if none are configured). Guards against spoofs like
// foo@example.com.evil.com when a domain is configured.
export function isAllowedEmail(email, allowedDomains) {
  const m = String(email || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(m)) return false;
  const domains = String(allowedDomains || "").split(",").map((d) => d.trim().toLowerCase()).filter(Boolean);
  if (!domains.length) return true;   // no domain configured — any well-formed email is accepted
  const domain = m.slice(m.lastIndexOf("@") + 1);
  return domains.some((d) => domain === d || domain.endsWith("." + d));
}

async function makeToken(email, env) {
  const now = Date.now();
  const body = b64urlStr(JSON.stringify({ e: email, iat: now, exp: now + SESSION_TTL_MS }));
  return body + "." + (await sign(body, env.GATE_SESSION_SECRET));
}

// Returns { email, iat, exp } for a valid unexpired cookie, else null.
export async function readSession(request, env) {
  const raw = (request.headers.get("cookie") || "").split(/;\s*/).find((c) => c.startsWith(COOKIE + "="));
  if (!raw) return null;
  const token = raw.slice(COOKIE.length + 1);
  const dot = token.lastIndexOf(".");
  if (dot < 1) return null;
  const body = token.slice(0, dot), sig = token.slice(dot + 1);
  if (sig !== (await sign(body, env.GATE_SESSION_SECRET))) return null;   // tamper check
  let p; try { p = JSON.parse(unb64urlStr(body)); } catch { return null; }
  if (!p || !p.exp || Date.now() > p.exp) return null;
  return { email: p.e, iat: p.iat || 0, exp: p.exp };
}

function cookieHeader(token) {
  return `${COOKIE}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`;
}

// Sliding window: if the session is older than a day, re-issue it so active reviewers never lapse.
export async function refreshSession(resp, sess, env) {
  if (Date.now() - (sess.iat || 0) < SLIDE_AFTER_MS) return resp;
  const h = new Headers(resp.headers);
  h.append("Set-Cookie", cookieHeader(await makeToken(sess.email, env)));
  return new Response(resp.body, { status: resp.status, statusText: resp.statusText, headers: h });
}

// POST /gate/enter — validate the typed email, set the cookie, send them back where they came from.
export async function gateEnter(request, env) {
  let form; try { form = await request.formData(); } catch { form = null; }
  const email = form && form.get("email");
  let back = (form && form.get("r")) || "/";
  if (typeof back !== "string" || !back.startsWith("/") || back.startsWith("//")) back = "/";   // same-origin only
  if (!isAllowedEmail(email, env.ALLOWED_EMAIL_DOMAIN)) {
    const hint = env.ALLOWED_EMAIL_DOMAIN ? ` Access is limited to @${String(env.ALLOWED_EMAIL_DOMAIN).split(",")[0].trim()} email.` : "";
    return gatePage(back, "That doesn't look like a valid email address." + hint);
  }
  const token = await makeToken(String(email).trim().toLowerCase(), env);
  return new Response(null, { status: 302, headers: { Location: back, "Set-Cookie": cookieHeader(token) } });
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// The unlock page. System sans only (no monospace), dark to match the tool.
export function gatePage(returnPath, error, allowedDomain) {
  const domainHint = allowedDomain ? `your @${String(allowedDomain).split(",")[0].trim()} email` : "your email";
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Reviewa</title>
<style>
  :root{color-scheme:dark}
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;
    background:#0b0d10;color:#e8eaed;font-family:system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;padding:24px}
  .card{width:100%;max-width:400px;background:#15181d;border:1px solid #262b33;border-radius:16px;padding:32px}
  h1{font-size:18px;margin:0 0 6px;font-weight:650}
  p.sub{margin:0 0 22px;color:#9aa3ad;font-size:14px;line-height:1.5}
  label{display:block;font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:#9aa3ad;margin:0 0 8px}
  input{width:100%;padding:12px 14px;border-radius:10px;border:1px solid #2d333c;background:#0e1115;color:#e8eaed;font-size:15px;font-family:inherit}
  input:focus{outline:none;border-color:#5b8cff}
  button{width:100%;margin-top:16px;padding:12px 14px;border:none;border-radius:10px;background:#3b6cf6;color:#fff;font-size:15px;font-weight:600;font-family:inherit;cursor:pointer}
  button:hover{background:#2f5de0}
  .err{margin:14px 0 0;padding:10px 12px;border-radius:9px;background:#2a1618;border:1px solid #5a2b2f;color:#f3b5b8;font-size:13px}
  .foot{margin-top:18px;color:#6b7580;font-size:12px;line-height:1.5}
</style></head><body>
  <form class="card" method="POST" action="/gate/enter">
    <h1>Reviewa</h1>
    <p class="sub">Enter ${esc(domainHint)} to view this prototype and leave comments.</p>
    <label for="email">Email</label>
    <input id="email" name="email" type="email" inputmode="email" autocomplete="email"
      placeholder="you@example.com" autofocus required>
    <input type="hidden" name="r" value="${esc(returnPath || "/")}">
    <button type="submit">Continue</button>
    ${error ? `<div class="err">${esc(error)}</div>` : ""}
    <p class="foot">You won't need to do this again on this browser for 60 days.</p>
  </form>
</body></html>`;
  return new Response(html, { status: error ? 403 : 401, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}
