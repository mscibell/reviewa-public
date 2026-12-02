/* Reviewa comment overlay — injected into a hosted prototype, same-origin.
   Pins anchored to elements + route, a comments sidebar, identity, threads. Isolated in a shadow DOM. */
(function () {
  if (window.__reviewaLoaded) return;
  window.__reviewaLoaded = true;

  var TAG = document.currentScript || document.querySelector("script[data-reviewa]");
  var API = (TAG && TAG.dataset.api) || "/__reviewa/api";
  var BASE = API.replace(/\/__reviewa\/api$/, "");        // "/p/:id" — everything is path-based on one host
  function shareUrl() { return location.origin + BASE + "/"; }
  // Project id is injected by the Worker on the overlay <script> tag; fall back to the path segment.
  var PROJECT = (TAG && TAG.dataset.project) || (BASE.split("/")[2] || "export");

  var NAME_KEY = "reviewa_name";
  var getName = function () { try { return localStorage.getItem(NAME_KEY) || ""; } catch (e) { return ""; } };
  var setName = function (n) { try { localStorage.setItem(NAME_KEY, n); } catch (e) {} };
  var page = function () { return location.pathname + location.hash; };
  var initials = function (n) { return (n || "?").trim().split(/\s+/).map(function (w) { return w[0]; }).join("").slice(0, 2).toUpperCase(); };
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]; }); };
  var timeAgo = function (t) { var s = (Date.now() - t) / 1000; if (s < 45) return "just now"; if (s < 90) return "1m ago"; if (s < 3600) return Math.floor(s / 60) + "m ago"; if (s < 86400) return Math.floor(s / 3600) + "h ago"; return Math.floor(s / 86400) + "d ago"; };

  var state = { threads: [], comments: {}, mode: false, pending: null, active: null };

  // ---------- shadow UI ----------
  var host = document.createElement("div");
  host.id = "__reviewa_root";
  // !important so a hosted app's global CSS reset can't restyle our host div.
  host.style.cssText = "position:fixed!important;inset:0!important;z-index:2147483000!important;pointer-events:none!important;margin:0!important;padding:0!important;border:0!important;background:none!important;";
  var root = host.attachShadow({ mode: "open" });
  root.innerHTML =
    '<style>' +
    ':host,*{box-sizing:border-box;} .pe{pointer-events:auto;}' +
    'button,input,textarea{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;}' +
    /* collapsed flag — the only always-on-screen chrome */
    '.flag{position:fixed;right:0;top:50%;transform:translateY(-50%);display:flex;flex-direction:column;align-items:center;gap:6px;background:#4f46e5;color:#fff;border:none;cursor:pointer;padding:10px 6px;border-radius:9px 0 0 9px;box-shadow:-5px 0 18px rgba(79,70,229,.38);pointer-events:auto;transition:background .15s ease,opacity .2s ease,transform .2s ease;}' +
    '.flag:hover{background:#4338ca;} .flag.hide{opacity:0;pointer-events:none;transform:translateY(-50%) translateX(12px);} .flag svg{width:13px;height:13px;display:block;}' +
    '.flag .lbl{writing-mode:vertical-rl;transform:rotate(180deg);font:700 10px/1 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;letter-spacing:.2px;}' +
    '.flag .fdot{position:absolute;top:6px;right:6px;width:6px;height:6px;border-radius:50%;background:#f59e0b;box-shadow:0 0 0 2px #4f46e5;display:none;} .flag.active .fdot{display:block;}' +
    /* expanded compact menu */
    '.menu{position:fixed;right:0;top:50%;transform:translateY(-50%) translateX(12px);width:224px;max-width:86vw;background:#fff;border-radius:14px 0 0 14px;box-shadow:-14px 0 44px rgba(15,23,42,.2);pointer-events:auto;opacity:0;visibility:hidden;transition:opacity .18s ease,transform .18s ease,visibility .18s;overflow:hidden;color:#0f172a;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;}' +
    '.menu.open{opacity:1;visibility:visible;transform:translateY(-50%) translateX(0);}' +
    '.menu .mhead{display:flex;align-items:center;gap:8px;padding:12px 13px 11px;border-bottom:1px solid #eef0f3;}' +
    '.menu .mhead .dot{width:9px;height:9px;border-radius:50%;background:#7c3aed;flex-shrink:0;} .menu .mhead b{font-size:15px;font-weight:800;color:#0f172a;}' +
    '.menu .mhead .mx{margin-left:auto;border:none;background:none;cursor:pointer;color:#94a3b8;font-size:20px;line-height:1;padding:0 2px;} .menu .mhead .mx:hover{color:#475569;}' +
    '.menu .mitem{display:flex;align-items:center;gap:11px;width:100%;border:none;background:none;cursor:pointer;padding:12px 13px;font:600 14px/1.2 inherit;color:#1e293b;text-align:left;border-bottom:1px solid #f1f5f9;}' +
    '.menu .mitem:last-child{border-bottom:none;} .menu .mitem:hover{background:#f8fafc;} .menu .mitem svg{width:18px;height:18px;color:#4f46e5;flex-shrink:0;}' +
    '.menu .mitem.on{color:#b45309;} .menu .mitem.on svg{color:#f59e0b;}' +
    '.menu .mitem .mct{margin-left:auto;background:#eef2ff;color:#4338ca;border-radius:999px;padding:2px 9px;font-size:12px;font-weight:700;}' +
    '.share{position:fixed;right:12px;top:50%;transform:translateY(-50%);width:342px;max-width:min(92vw,calc(100vw - 24px));background:#fff;border:1px solid #e2e8f0;border-radius:12px;box-shadow:0 12px 34px rgba(15,23,42,.22);padding:13px;pointer-events:auto;display:none;color:#0f172a;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;}' +
    '.share.open{display:block;} .share .st{font-weight:700;font-size:13.5px;margin-bottom:8px;}' +
    '.share .srow{display:flex;gap:7px;} .share input{flex:1;min-width:0;border:1px solid #e2e8f0;border-radius:8px;padding:8px 9px;font-size:12px;font-family:ui-monospace,Menlo,monospace;color:#334155;background:#f8fafc;}' +
    '.share input:focus{outline:none;border-color:#4f46e5;} .share .scopy{border:none;background:#4f46e5;color:#fff;border-radius:8px;padding:0 14px;font-weight:600;font-size:13px;cursor:pointer;white-space:nowrap;}' +
    '.share .shint{font-size:11.5px;color:#64748b;margin-top:8px;line-height:1.5;}' +
    '.side{position:fixed;top:0;right:0;bottom:0;width:340px;max-width:88vw;background:#fff;border-left:1px solid #e2e8f0;box-shadow:-10px 0 30px rgba(15,23,42,.08);transform:translateX(360px);transition:transform .25s ease;pointer-events:auto;display:flex;flex-direction:column;color:#0f172a;font:400 14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;}' +
    '.side.open{transform:none;} .side header{display:flex;flex-direction:column;gap:5px;padding:14px 16px;border-bottom:1px solid #e2e8f0;} .side header .hrow{display:flex;align-items:center;gap:8px;} .side header b{font-size:15px;}' +
    '.side header .who{font-size:12px;color:#64748b;cursor:pointer;} .side header .who b{color:#0f172a;} .side header .x{margin-left:6px;border:none;background:none;font-size:20px;color:#94a3b8;cursor:pointer;line-height:1;} .side header .exp{margin-left:auto;border:1px solid #e2e8f0;background:#fff;color:#4f46e5;border-radius:8px;padding:5px 10px;font-size:12px;font-weight:600;cursor:pointer;} .side header .exp:hover{border-color:#4f46e5;background:#eef2ff;}' +
    '.list{flex:1;overflow:auto;padding:12px;display:flex;flex-direction:column;gap:10px;}' +
    '.empty{color:#64748b;font-size:13.5px;text-align:center;margin-top:30px;line-height:1.6;padding:0 20px;}' +
    '.card{border:1px solid #e2e8f0;border-radius:12px;padding:11px 12px;cursor:pointer;} .card.active{border-color:#4f46e5;box-shadow:0 0 0 3px #eef2ff;}' +
    '.card .anch{display:flex;align-items:center;gap:6px;font-size:11.5px;color:#64748b;background:#f8fafc;border:1px solid #e2e8f0;border-radius:7px;padding:4px 8px;margin-bottom:8px;}' +
    '.card .pn{width:16px;height:16px;border-radius:50%;background:#f59e0b;color:#3b2606;font-size:10px;font-weight:800;display:flex;align-items:center;justify-content:center;flex-shrink:0;}' +
    '.card .pg{margin-left:auto;font-family:ui-monospace,Menlo,monospace;font-size:10px;color:#94a3b8;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:120px;}' +
    '.msg{display:flex;gap:8px;margin-top:9px;} .msg .av{width:24px;height:24px;border-radius:50%;background:#4f46e5;color:#fff;font-size:10px;font-weight:700;display:flex;align-items:center;justify-content:center;flex-shrink:0;}' +
    '.msg .nm{font-size:12.5px;font-weight:700;} .msg .tm{font-size:11px;color:#94a3b8;margin-left:6px;} .msg .bd{font-size:13.5px;color:#1e293b;margin-top:1px;white-space:pre-wrap;word-break:break-word;}' +
    '.reply{display:flex;gap:6px;margin-top:9px;} .reply input{flex:1;border:1px solid #e2e8f0;border-radius:8px;padding:7px 9px;font-size:13px;} .reply input:focus{outline:none;border-color:#4f46e5;box-shadow:0 0 0 3px #eef2ff;} .reply button{border:none;background:#4f46e5;color:#fff;border-radius:8px;padding:0 12px;font-weight:600;font-size:13px;cursor:pointer;}' +
    '.pins{position:fixed;inset:0;pointer-events:none;}' +
    '.pin{position:fixed;width:28px;height:28px;border-radius:50% 50% 50% 3px;background:#f59e0b;color:#3b2606;font-weight:800;font-size:13px;display:flex;align-items:center;justify-content:center;box-shadow:0 4px 14px rgba(245,158,11,.5);transform:translate(-4px,-100%);cursor:pointer;pointer-events:auto;}' +
    '.pin.active{background:#4f46e5;color:#fff;transform:translate(-4px,-100%) scale(1.12);}' +
    '.composer{position:fixed;width:280px;background:#fff;border:1px solid #e2e8f0;border-radius:12px;box-shadow:0 10px 30px rgba(15,23,42,.18);padding:11px;pointer-events:auto;display:none;color:#0f172a;}' +
    '.composer textarea{width:100%;border:1px solid #e2e8f0;border-radius:8px;resize:none;min-height:60px;padding:8px 9px;font:400 13.5px/1.5 inherit;} .composer textarea:focus{outline:none;border-color:#4f46e5;box-shadow:0 0 0 3px #eef2ff;}' +
    '.composer .row{display:flex;justify-content:flex-end;gap:7px;margin-top:8px;} .composer .cancel{border:1px solid #e2e8f0;background:#fff;color:#64748b;border-radius:8px;padding:7px 12px;font-weight:600;font-size:13px;cursor:pointer;} .composer .post{border:none;background:#4f46e5;color:#fff;border-radius:8px;padding:7px 15px;font-weight:600;font-size:13px;cursor:pointer;}' +
    '.modal{position:fixed;inset:0;background:rgba(15,23,42,.45);display:none;align-items:center;justify-content:center;pointer-events:auto;} .modal.open{display:flex;}' +
    '.modal .mc{background:#fff;border-radius:16px;padding:22px;width:340px;max-width:90vw;text-align:center;color:#0f172a;box-shadow:0 20px 60px rgba(15,23,42,.3);} .modal h3{font-size:19px;margin:0 0 6px;} .modal p{font-size:13.5px;color:#64748b;margin:0 0 14px;}' +
    '.modal input{width:100%;border:1px solid #e2e8f0;border-radius:10px;padding:11px 13px;font-size:15px;text-align:center;} .modal input:focus{outline:none;border-color:#4f46e5;box-shadow:0 0 0 4px #eef2ff;} .modal button{width:100%;margin-top:12px;border:none;background:#4f46e5;color:#fff;border-radius:10px;padding:11px;font-weight:700;font-size:15px;cursor:pointer;}' +
    '.hint{position:fixed;left:50%;top:18px;transform:translateX(-50%);background:#4f46e5;color:#fff;font:600 12.5px/1 -apple-system,sans-serif;padding:8px 14px;border-radius:999px;box-shadow:0 6px 20px rgba(79,70,229,.4);pointer-events:none;display:none;} .hint.on{display:block;}' +
    '</style>' +
    '<div class="pins" id="pins"></div>' +
    '<button class="flag" id="flag" title="Open Reviewa"><span class="fdot"></span>' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.5 8.5 0 0 1-12.9 7.3L3 21l2.2-5.1A8.5 8.5 0 1 1 21 11.5z"/><circle cx="8.5" cy="12" r="1.1" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.1" fill="currentColor" stroke="none"/><circle cx="15.5" cy="12" r="1.1" fill="currentColor" stroke="none"/></svg>' +
      '<span class="lbl">Reviewa</span></button>' +
    '<div class="menu" id="menu">' +
      '<div class="mhead"><span class="dot"></span><b>Reviewa</b><button class="mx" id="menuClose" title="Close">&times;</button></div>' +
      '<button class="mitem" id="shbtn"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V3"/><path d="m7 8 5-5 5 5"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/></svg><span>Share prototype</span></button>' +
      '<button class="mitem" id="cbtn"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M12 7.5v5M9.5 10h5"/></svg><span id="clbl">Add a comment</span></button>' +
      '<button class="mitem" id="sbtn"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg><span>Comments</span><span class="mct" id="ct">0</span></button>' +
    '</div>' +
    '<div class="share" id="share"><div class="st">Share this prototype for feedback</div>' +
      '<div class="srow"><input id="shurl" readonly/><button class="scopy" id="shcopy">Copy</button></div>' +
      '<div class="shint">Anyone with this link can open it and leave comments. No sign-up.</div></div>' +
    '<div class="hint" id="hint">Comment mode on — click anything on the page. <b>Esc</b> to exit.</div>' +
    '<aside class="side" id="side"><header>' +
      '<div class="hrow"><b>Comments</b>' +
      '<button class="exp" id="exportBtn" title="Download all comments as a Markdown file">Export</button>' +
      '<button class="x" id="closeSide">&times;</button></div>' +
      '<span class="who" id="who"></span></header>' +
      '<div class="list" id="list"></div></aside>' +
    '<div class="composer" id="composer"><textarea id="ctext" placeholder="Add a comment…"></textarea>' +
      '<div class="row"><button class="cancel" id="ccancel">Cancel</button><button class="post" id="cpost">Comment</button></div></div>' +
    '<div class="modal" id="modal"><div class="mc"><h3>What\'s your name?</h3>' +
      '<p>So people know who left the comment. You\'ll only be asked once.</p>' +
      '<input id="nameInput" placeholder="Your name" maxlength="60"/>' +
      '<button id="nameSave">Start commenting →</button></div></div>';
  // Attach to <html>, not <body>: an SPA (e.g. a Claude Design / React export) commonly re-renders
  // document.body on mount, which would destroy an overlay parented to body. As a belt-and-suspenders,
  // re-attach if the app removes it anyway (observe html's direct children + a short mount-time poll).
  function ensureAttached() { if (!host.isConnected) { try { document.documentElement.appendChild(host); } catch (e) {} } }
  ensureAttached();
  try {
    new MutationObserver(ensureAttached).observe(document.documentElement, { childList: true });
  } catch (e) {}
  var _reTries = 0, _reIv = setInterval(function () { ensureAttached(); if (++_reTries > 40) clearInterval(_reIv); }, 250);

  var $ = function (id) { return root.getElementById(id); };
  var flag = $("flag"), menu = $("menu"), cbtn = $("cbtn"), sbtn = $("sbtn"), shbtn = $("shbtn"), sharePop = $("share"), side = $("side"), list = $("list"), pinsEl = $("pins"),
      composer = $("composer"), ctext = $("ctext"), modal = $("modal"), nameInput = $("nameInput"),
      hint = $("hint"), whoChip = $("who"), ctBadge = $("ct");

  // ---------- API ----------
  function loadState() {
    fetch(API + "/state").then(function (r) { return r.json(); }).then(function (d) {
      state.threads = d.threads || [];
      state.comments = {};
      (d.comments || []).forEach(function (c) { (state.comments[c.thread_id] = state.comments[c.thread_id] || []).push(c); });
      render();
    }).catch(function () {});
  }
  function post(path, body) {
    return fetch(API + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then(function (r) { return r.json(); });
  }

  // ---------- anchoring ----------
  function selectorFor(el) {
    if (!el || el.nodeType !== 1) return "body";
    var parts = [], cur = el, depth = 0;
    while (cur && cur.nodeType === 1 && cur !== document.body && depth < 6) {
      if (cur.id) { parts.unshift("#" + (window.CSS && CSS.escape ? CSS.escape(cur.id) : cur.id)); break; }
      var part = cur.tagName.toLowerCase(), p = cur.parentElement;
      if (p) { var sib = Array.prototype.filter.call(p.children, function (c) { return c.tagName === cur.tagName; }); if (sib.length > 1) part += ":nth-of-type(" + (sib.indexOf(cur) + 1) + ")"; }
      parts.unshift(part); cur = p; depth++;
    }
    return parts.join(" > ") || "body";
  }
  function anchorFrom(el, x, y) {
    var r = el.getBoundingClientRect();
    return {
      selector: selectorFor(el),
      fx: r.width ? Math.min(1, Math.max(0, (x - r.left) / r.width)) : 0.5,
      fy: r.height ? Math.min(1, Math.max(0, (y - r.top) / r.height)) : 0.5,
      label: (el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 80) || el.tagName.toLowerCase(),
      page: page(),
    };
  }
  function pointFor(t) {
    var el; try { el = document.querySelector(t.selector); } catch (e) { el = null; }
    if (!el) return null;
    var r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return null;
    return { x: r.left + t.fx * r.width, y: r.top + t.fy * r.height };
  }

  // ---------- render ----------
  function visibleThreads() { var pg = page(); return state.threads.filter(function (t) { return (t.page || "/") === pg; }); }
  function render() {
    ctBadge.textContent = state.threads.length;
    renderPins();
    renderList();
    var n = getName(); whoChip.innerHTML = n ? "as <b>" + esc(n) + "</b> ✎" : ""; whoChip.style.display = n ? "" : "none";
  }
  function renderPins() {
    pinsEl.innerHTML = "";
    var pg = page();
    state.threads.forEach(function (t, i) {         // global index so pin # == sidebar #
      if ((t.page || "/") !== pg) return;           // only pin threads made on this page/route
      // Always create the pin — even if its element isn't in the DOM yet. The tick below shows &
      // positions it once the element mounts (SPAs mount async), and hides it if the element goes away.
      var pin = document.createElement("div");
      pin.className = "pin" + (state.active === t.id ? " active" : "");
      pin.textContent = i + 1;
      pin.style.display = "none";
      pin._t = t; pin._el = null;
      pin.onclick = function (e) { e.stopPropagation(); focusThread(t.id); };
      pinsEl.appendChild(pin);
    });
    positionPins();
    startTick();
  }

  // Keep pins glued to their element even when it moves with NO scroll/resize event — e.g. a prototype
  // that pans/zooms its canvas via CSS transform (React Flow, d3-zoom) or animates layout. A cheap rAF
  // tick re-reads each anchored element's rect; the element ref is cached and only re-queried if detached.
  function elFor(pin) {
    if (pin._el && pin._el.isConnected) return pin._el;
    var now = Date.now();
    if (pin._nextQ && now < pin._nextQ) return null;   // throttle re-querying a not-yet-found element to ~3/s
    pin._nextQ = now + 300;
    var el = null; try { el = document.querySelector(pin._t.selector); } catch (e) {}
    pin._el = el; return el;
  }
  function positionPins() {
    var kids = pinsEl.children;
    for (var i = 0; i < kids.length; i++) {
      var pin = kids[i], el = elFor(pin);
      if (!el) { pin.style.display = "none"; continue; }
      var r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) { pin.style.display = "none"; continue; }
      pin.style.display = "";
      pin.style.left = (r.left + pin._t.fx * r.width) + "px";
      pin.style.top = (r.top + pin._t.fy * r.height) + "px";
    }
  }
  var _tickRaf = null;
  function tick() { if (pinsEl.children.length) { positionPins(); _tickRaf = requestAnimationFrame(tick); } else { _tickRaf = null; } }
  function startTick() { if (!_tickRaf && pinsEl.children.length) _tickRaf = requestAnimationFrame(tick); }
  // Reliability floor: rAF is paused in a backgrounded tab, so a slow interval guarantees a late-mounting
  // pin still appears and stays roughly placed. The rAF tick above adds 60fps smoothness while visible.
  setInterval(function () { if (pinsEl.children.length) positionPins(); }, 300);
  addEventListener("visibilitychange", function () { if (!document.hidden) { positionPins(); startTick(); } });
  function renderList() {
    var ts = state.threads;
    if (!ts.length) { list.innerHTML = '<div class="empty">No comments yet.<br>Hit <b>Comment</b>, then click anything on the page to leave one.</div>'; return; }
    list.innerHTML = "";
    var pg = page();
    ts.forEach(function (t, i) {
      var msgs = (state.comments[t.id] || []);
      var card = document.createElement("div");
      card.className = "card" + (state.active === t.id ? " active" : "");
      var onPage = (t.page || "/") === pg;
      card.innerHTML =
        '<div class="anch"><span class="pn">' + (i + 1) + '</span> ' + esc(t.label || "on the page") +
        '<span class="pg">' + esc(t.page || "/") + '</span></div>' +
        msgs.map(function (c) {
          return '<div class="msg"><div class="av">' + esc(initials(c.author)) + '</div><div><span class="nm">' + esc(c.author) + '</span><span class="tm">' + timeAgo(c.created_at) + '</span><div class="bd">' + esc(c.body) + "</div></div></div>";
        }).join("") +
        '<div class="reply"><input placeholder="Reply…" maxlength="4000"/><button>Send</button></div>';
      card.onclick = function (e) { if (e.target.tagName === "INPUT" || e.target.tagName === "BUTTON") return; focusThread(t.id); };
      var inp = card.querySelector(".reply input"), btn = card.querySelector(".reply button");
      var send = function () { var v = inp.value.trim(); if (!v) return; ensureName(function () { post("/reply", { threadId: t.id, author: getName(), body: v }).then(loadState); inp.value = ""; }); };
      btn.onclick = send; inp.onkeydown = function (e) { if (e.key === "Enter") send(); };
      list.appendChild(card);
    });
  }
  function focusThread(id) {
    state.active = id; openSide();
    var t = state.threads.filter(function (x) { return x.id === id; })[0];
    if (t) { var el; try { el = document.querySelector(t.selector); } catch (e) {} if (el) el.scrollIntoView({ behavior: "smooth", block: "center" }); }
    render();
    setTimeout(function () { var c = list.querySelector(".card.active"); if (c) c.scrollIntoView({ block: "nearest" }); }, 30);
  }

  // ---------- flag ⇄ compact menu ----------
  // Default state is just the slim flag. Clicking it reveals a small action menu; only "Comments"
  // expands into the full sidebar, so the overlay's resting footprint stays tiny.
  function openMenu() { menu.classList.add("open"); flag.classList.add("hide"); toggleShare(false); }
  function closeMenu() { menu.classList.remove("open"); flag.classList.remove("hide"); }
  flag.onclick = function (e) { e.stopPropagation(); if (menu.classList.contains("open")) closeMenu(); else openMenu(); };
  $("menuClose").onclick = function (e) { e.stopPropagation(); closeMenu(); };
  document.addEventListener("click", function (e) {   // click outside the menu collapses it back to the flag
    if (!menu.classList.contains("open")) return;
    var path = e.composedPath ? e.composedPath() : [];
    if (path.indexOf(menu) === -1 && path.indexOf(flag) === -1) closeMenu();
  }, true);

  // ---------- comment mode ----------
  function setMode(on) {
    if (on && !getName()) { ensureName(function () { setMode(true); }); return; }
    state.mode = on; cbtn.classList.toggle("on", on);
    var cl = $("clbl"); if (cl) cl.textContent = on ? "Stop commenting" : "Add a comment";
    flag.classList.toggle("active", on);         // amber dot on the flag signals comment mode is live
    hint.classList.toggle("on", on);
    if (on) closeMenu(); else closeComposer();   // collapse the menu so the page is clear for clicking
  }
  cbtn.onclick = function () { setMode(!state.mode); };

  document.addEventListener("click", function (e) {
    if (!state.mode) return;
    if (e.composedPath && e.composedPath().indexOf(host) !== -1) return; // clicks on our own UI
    e.preventDefault(); e.stopPropagation();
    var el = e.target; if (!el || el === document.documentElement || el === document.body) el = document.body;
    state.pending = anchorFrom(el, e.clientX, e.clientY);
    openComposer(e.clientX, e.clientY);
  }, true);

  function openComposer(x, y) {
    var w = 280, vw = innerWidth, vh = innerHeight;
    var left = Math.min(Math.max(8, x - w / 2), vw - w - 8);
    var top = y + 12; if (top + 130 > vh) top = y - 142;
    composer.style.left = left + "px"; composer.style.top = Math.max(8, top) + "px"; composer.style.display = "block";
    ctext.value = ""; setTimeout(function () { ctext.focus(); }, 0);
  }
  function closeComposer() { composer.style.display = "none"; state.pending = null; }
  $("ccancel").onclick = closeComposer;
  $("cpost").onclick = function () {
    var v = ctext.value.trim(); if (!v || !state.pending) return;
    var a = state.pending; a.author = getName(); a.body = v;
    post("/thread", a).then(function () { closeComposer(); loadState(); });
  };
  ctext.addEventListener("keydown", function (e) { if ((e.metaKey || e.ctrlKey) && e.key === "Enter") $("cpost").onclick(); });

  // ---------- sidebar + name ----------
  // The full sidebar is the one large surface — opening it collapses the compact menu behind it.
  function openSide() { side.classList.add("open"); closeMenu(); } function closeSide() { side.classList.remove("open"); }
  sbtn.onclick = function () { if (side.classList.contains("open")) closeSide(); else openSide(); };
  $("closeSide").onclick = closeSide;

  // Share: copy the prototype's link. Everyone on the page already has this URL, so it's not gated.
  function toggleShare(open) {
    var show = open === undefined ? !sharePop.classList.contains("open") : open;
    sharePop.classList.toggle("open", show);
    if (show) { $("shurl").value = shareUrl(); setTimeout(function () { $("shurl").focus(); $("shurl").select(); }, 0); }
  }
  shbtn.onclick = function (e) { e.stopPropagation(); closeMenu(); toggleShare(true); };
  $("shcopy").onclick = function () {
    var b = $("shcopy"); navigator.clipboard.writeText(shareUrl()).then(function () { b.textContent = "Copied"; setTimeout(function () { b.textContent = "Copy"; }, 1400); });
  };
  document.addEventListener("click", function (e) {   // click outside the popover closes it
    if (!sharePop.classList.contains("open")) return;
    var path = e.composedPath ? e.composedPath() : [];
    if (path.indexOf(sharePop) === -1 && path.indexOf(shbtn) === -1) toggleShare(false);
  }, true);
  whoChip.onclick = function () { ensureName(function () { render(); }, true); };

  // Export all comments as a Markdown file (built client-side from loaded state; open to everyone).
  function fmtDate(ms) { try { return new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }); } catch (e) { return ""; } }
  function buildMarkdown() {
    var threads = state.threads.slice().sort(function (a, b) { return (a.created_at || 0) - (b.created_at || 0); });
    var total = 0; threads.forEach(function (t) { total += (state.comments[t.id] || []).length; });
    var L = ["# Design Review feedback", "", "Prototype: " + shareUrl(), "Exported: " + fmtDate(Date.now()),
             "Threads: " + threads.length + " · Comments: " + total, ""];
    if (!threads.length) { L.push("_No comments yet._"); return L.join("\n"); }
    var num = {}; threads.forEach(function (t, i) { num[t.id] = i + 1; });
    var pages = {}, order = [];
    threads.forEach(function (t) { var p = t.page || "/"; if (!pages[p]) { pages[p] = []; order.push(p); } pages[p].push(t); });
    order.forEach(function (pg) {
      L.push("## Page: " + pg, "");
      pages[pg].forEach(function (t) {
        L.push("### #" + num[t.id] + (t.label ? " · " + t.label : ""));
        if (t.selector) L.push("`" + t.selector + "`");
        L.push("");
        (state.comments[t.id] || []).slice().sort(function (a, b) { return (a.created_at || 0) - (b.created_at || 0); })
          .forEach(function (c, ci) {
            L.push((ci === 0 ? "- **" : "  - **") + (c.author || "Guest") + "** (" + fmtDate(c.created_at) + "): " + String(c.body || "").replace(/\s*\n\s*/g, " "));
          });
        L.push("");
      });
    });
    return L.join("\n");
  }
  $("exportBtn").onclick = function () {
    var blob = new Blob([buildMarkdown()], { type: "text/markdown;charset=utf-8" });
    var url = URL.createObjectURL(blob), a = document.createElement("a");
    a.href = url; a.download = "reviewa-comments-" + PROJECT + ".md";
    document.documentElement.appendChild(a); a.click();
    setTimeout(function () { a.remove(); URL.revokeObjectURL(url); }, 100);
  };

  var namePromise = null;
  function ensureName(cb, force) {
    if (!force && getName()) return cb && cb();
    namePromise = cb || function () {};
    nameInput.value = getName(); modal.classList.add("open"); setTimeout(function () { nameInput.focus(); nameInput.select(); }, 0);
  }
  function saveName() { var v = nameInput.value.trim(); if (!v) { nameInput.focus(); return; } setName(v); modal.classList.remove("open"); var cb = namePromise; namePromise = null; render(); if (cb) cb(); }
  $("nameSave").onclick = saveName;
  nameInput.addEventListener("keydown", function (e) { if (e.key === "Enter") saveName(); });

  document.addEventListener("keydown", function (e) { if (e.key === "Escape") { if (sharePop.classList.contains("open")) toggleShare(false); else if (composer.style.display === "block") closeComposer(); else if (modal.classList.contains("open")) modal.classList.remove("open"); else if (state.mode) setMode(false); else if (menu.classList.contains("open")) closeMenu(); } });

  // ---------- reposition on scroll/resize + route changes ----------
  var raf; function reposition() { if (raf) return; raf = requestAnimationFrame(function () { raf = null; renderPins(); }); }
  addEventListener("scroll", reposition, true); addEventListener("resize", reposition);
  ["pushState", "replaceState"].forEach(function (m) { var o = history[m]; history[m] = function () { var r = o.apply(this, arguments); setTimeout(render, 40); return r; }; });
  addEventListener("popstate", function () { setTimeout(render, 40); });
  addEventListener("hashchange", function () { setTimeout(render, 40); });

  loadState();
})();
