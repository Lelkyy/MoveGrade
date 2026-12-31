// MoveGrade content script (lichess.org + chess.com).
//
// Responsibilities:
//   1. Work out what kind of page this is and whether grading is allowed
//      (never during a live game against a human -- that's engine assistance).
//   2. Scrape the mainline move list (SAN) up to the currently selected move.
//   3. Mount the overlay iframe and push it move-list updates.
//   4. Draw the move-quality icons on the site's own board.
//
// Both sites obfuscate or frequently change their markup, so the scraper is
// structural rather than selector-based: it finds the element that contains
// the most SAN-looking leaf nodes and treats that as the move list.
// All chess/engine logic lives in the overlay page.

(() => {
  if (window.__movegradeLoaded) return;
  window.__movegradeLoaded = true;

  const SITE = /chess\.com$/.test(location.hostname) ? "chesscom" : "lichess";
  const SAN_RE = /^(?:[NBRQK][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x?[a-h]?[1-8](?:=[NBRQ])?|O-O(?:-O)?)[+#]?$/;
  const VARIATION_SEL = "interrupt, line, lines, comment, .variation, .sub-line, .sub-variation, .variation-component";
  const ACTIVE_SEL = ".a1t, .active, .selected, .current, .node-highlight-content.selected";
  const FIGURINE = { "♔": "K", "♕": "Q", "♖": "R", "♗": "B", "♘": "N", "♙": "" };

  // Lets the panel page be opened directly (for debugging) without knowing the extension id.
  document.documentElement.dataset.movegradeUrl = chrome.runtime.getURL("overlay/overlay.html");

  let frame = null;
  let visible = true;
  let lastPayload = "";
  let pos = null; // where the reader dragged the window, if they did
  let size = { width: 360, height: 200 };

  // ---------------------------------------------------------------- board badge
  const SVG = "http://www.w3.org/2000/svg";
  let icons = [];          // what the panel asked for
  const badges = [];       // one element per icon

  /** The site's 8x8 board element and which colour sits at the bottom. */
  function findBoard() {
    if (SITE === "chesscom") {
      const b = document.querySelector("wc-chess-board, chess-board");
      if (!b) return null;
      return { el: b, flipped: b.classList.contains("flipped") };
    }
    const b = document.querySelector(".round__app cg-board, .analyse__board cg-board, .main-board cg-board, cg-board");
    if (!b) return null;
    const wrap = b.closest(".cg-wrap");
    return { el: b, flipped: !!(wrap && wrap.classList.contains("orientation-black")) };
  }

  /**
   * Screen rectangle of a square ("e4"). Prefers the site's own square-bound
   * elements (exact), falling back to dividing the board box by 8.
   */
  function squareRect(sqName) {
    const file = sqName.charCodeAt(0) - 97;
    const rank = +sqName[1];
    const board = findBoard();
    if (!board) return null;

    if (SITE === "chesscom") {
      // chess.com tags pieces and highlights with square-<file><rank>, 1-based
      const el = board.el.querySelector(`.piece.square-${file + 1}${rank}, .highlight.square-${file + 1}${rank}`);
      if (el) {
        const r = el.getBoundingClientRect();
        if (r.width > 5) return r;
      }
    }

    const r = board.el.getBoundingClientRect();
    if (r.width < 50) return null;
    const sq = r.width / 8;
    const col = board.flipped ? 7 - file : file;
    const row = board.flipped ? rank - 1 : 8 - rank;
    const calc = { left: r.left + col * sq, top: r.top + row * sq, width: sq, height: sq };
    calc.right = calc.left + sq;
    calc.bottom = calc.top + sq;

    if (SITE === "lichess") {
      // lichess draws <square class="last-move"> under both squares of the last
      // move; snap to whichever one our computed square overlaps.
      let best = null, bestDist = Infinity;
      for (const s of board.el.querySelectorAll("square.last-move")) {
        const sr = s.getBoundingClientRect();
        const d = Math.hypot(sr.left + sr.width / 2 - (calc.left + sq / 2), sr.top + sr.height / 2 - (calc.top + sq / 2));
        if (d < bestDist) { bestDist = d; best = sr; }
      }
      if (best && bestDist < sq * 0.6) return best;
    }
    return calc;
  }

  /** A move-quality icon, from the drawing data in overlay/icons.js. */
  function drawIcon(q) {
    const make = (name, attrs, parent) => {
      const el = document.createElementNS(SVG, name);
      for (const k in attrs) el.setAttribute(k, attrs[k]);
      if (parent) parent.appendChild(el);
      return el;
    };
    const s = make("svg", { viewBox: "0 0 24 24" });
    s.style.display = "block";
    make("circle", { cx: 12, cy: 12, r: 12, fill: q.color }, s);
    const k = q.scale || 1;
    for (const [color, dy, opacity] of [["#000", 0.9, 0.25], ["#fff", 0, 1]]) {
      const g = make("g", { transform: `translate(${12 - 12 * k} ${12 - 12 * k + dy}) scale(${k})`, opacity }, s);
      if (q.fill) make("path", { d: q.fill, fill: color }, g);
      if (q.line) make("path", { d: q.line, fill: "none", stroke: color, "stroke-width": q.width }, g);
    }
    return s;
  }

  function redraw() {
    while (badges.length < icons.length) {
      const b = document.createElement("div");
      b.className = "movegrade-badge";
      Object.assign(b.style, { position: "fixed", zIndex: "2147483646", pointerEvents: "none", borderRadius: "50%", boxShadow: "0 1px 4px rgba(0,0,0,0.4)" });
      document.documentElement.appendChild(b);
      badges.push(b);
    }
    badges.forEach((b, n) => {
      const q = icons[n], r = q && squareRect(q.to);
      if (!r) { b.style.display = "none"; return; }
      const size = Math.max(20, Math.min(44, r.width * 0.46));
      Object.assign(b.style, {
        display: "", width: size + "px", height: size + "px",
        // over the square's top-right corner, but never off the screen
        left: Math.min(r.right - size * 0.6, innerWidth - size) + "px",
        top: Math.max(0, r.top - size * 0.4) + "px",
        opacity: q.provisional ? "0.75" : "1",
      });
      const key = q.label;
      if (b.dataset.mark !== key) { b.dataset.mark = key; b.title = q.label; b.replaceChildren(drawIcon(q)); }
    });
  }
  window.addEventListener("resize", () => { redraw(); placeFrame(); lastSite = ""; sendSite(); });
  window.addEventListener("scroll", redraw, true);
  setInterval(redraw, 500);

  // ---------------------------------------------------------------- context
  // Coaching during a game against a person is cheating on both sites. This
  // pauses only when the page shows that the reader is in one; finished games,
  // computer games, games being watched and unclear pages all run. `why` goes in
  // the window, so a wrong pause can be reported. `playing` also pauses other tabs.
  const playingBecause = (why) => ({ mode: "round", allowed: false, playing: true, reason: "Paused while you play", why });
  const NOTHING = { mode: "none", allowed: false, reason: "" };

  /** A lichess player strip that belongs to a computer, not to a person who named themselves after one. */
  function isComputer(ruser) {
    const link = ruser.querySelector("a[href*='/@/']");
    if (!link) return /stockfish/i.test(ruser.textContent || "");
    return [...ruser.querySelectorAll(".utitle")].some((t) => (t.textContent || "").trim() === "BOT");
  }

  function detectLichess() {
    const round = document.querySelector(".round__app");
    const analyse = document.querySelector(".analyse__moves, .tview2, .study__multiboard");
    if (round) {
      const finished = !!round.querySelector(".result, .result-wrap, .status");
      const playing =
        document.body.classList.contains("playing") ||
        !!round.querySelector(".rcontrols .ricons");
      const vsEngine = [...round.querySelectorAll(".ruser")].some(isComputer);
      if (playing && !finished && !vsEngine) return playingBecause("lichess says you are playing, and the opponent has no Stockfish or BOT label");
      return { mode: finished ? "analysis" : "round", over: finished, mine: playing && !finished, allowed: true, reason: "", root: round };
    }
    if (analyse) return { mode: "analysis", allowed: true, reason: "", root: analyse.closest("main") || analyse.parentElement || analyse };
    return NOTHING;
  }

  const RESULT_RE = /^\s*(1-0|0-1|½-½|1\/2-1\/2)\s*$/;
  const seen = (e) => e.getClientRects().length > 0;

  function detectChesscom() {
    const path = location.pathname;
    const board = document.querySelector("wc-chess-board, chess-board, .board");
    // Puzzles and lessons are rated or already have their own help.
    if (!board || !/^\/(analysis|events|watch|play|game|games|live|openings|explorer|endgames|practice)\b/.test(path)) return NOTHING;
    // The dedicated move-list element keeps chess.com's own engine lines
    // (which also contain SAN) out of the scrape.
    const list = document.querySelector("wc-move-list, wc-simple-move-list, .move-list, [class*='move-list-component']");
    const root = list || document.querySelector(".board-layout-sidebar, .sidebar-component, #board-layout-sidebar") || document.body;

    const finished = [...document.querySelectorAll(".game-over-modal-content, .game-result, .game-over-header-component, [class*='game-over']")].some(seen) ||
      !!(list && [...list.querySelectorAll("*")].some((e) => !e.children.length && RESULT_RE.test(e.textContent || "")));
    // A visible Resign button means the reader is in a running game. Bots have
    // one too, so the address must also be one where people meet.
    const resign = [...document.querySelectorAll(".resign-button-component, button[aria-label='Resign'], [data-cy='resign']")].some(seen);
    const people = path.match(/^\/(play\/online|live|game\/live|game\/daily|game\/\d+)\b/);
    if (people && resign && !finished) return playingBecause(`the address is ${people[0].replace(/\d+$/, "…")} and there is a Resign button`);
    const vsComputer = /^\/(play|game)\/(computer|coach)\b/.test(path);
    return { mode: vsComputer && !finished ? "round" : "analysis", over: finished, mine: vsComputer && !finished, allowed: true, reason: "", root };
  }

  // A game in one tab locks the coach in all of them, so an analysis board in a
  // second tab is no way around it. The entry expires in case a tab crashes.
  // The tab keeps one entry across reloads, so it can clear its own.
  const LIVE_KEY = (() => {
    const fresh = "live:" + Math.random().toString(36).slice(2);
    try {
      const had = sessionStorage.getItem("movegrade");
      if (had) return had;
      sessionStorage.setItem("movegrade", fresh);
    } catch { /* storage blocked: a fresh key works, it just expires instead */ }
    return fresh;
  })();
  const LIVE_FOR = 90 * 1000;
  let liveSaid = 1; // so the first "not playing" clears what a reload left behind
  let liveTabs = {};
  chrome.storage.local.get(null, (all) => {
    for (const k in all) if (k.startsWith("live:")) liveTabs[k] = all[k];
    update();
  });
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area !== "local") return;
    let any = false;
    for (const k in ch) if (k.startsWith("live:")) { any = true; if (ch[k].newValue) liveTabs[k] = ch[k].newValue; else delete liveTabs[k]; }
    if (any) update();
  });
  function sayLive(playing) {
    const now = Date.now();
    if (playing && now - liveSaid > 20000) { liveSaid = now; chrome.storage.local.set({ [LIVE_KEY]: now }); }
    if (!playing && liveSaid) { liveSaid = 0; chrome.storage.local.remove(LIVE_KEY); }
  }
  window.addEventListener("pagehide", () => sayLive(false));
  const liveElsewhere = () => Object.keys(liveTabs).some((k) => k !== LIVE_KEY && Date.now() - liveTabs[k] < LIVE_FOR);

  const detectSite = SITE === "chesscom" ? detectChesscom : detectLichess;
  let running = null;  // the last look at the reader's own running game
  let runningAt = 0;
  let ended = false;   // that game has ended on this page
  function detectContext() {
    let ctx = detectSite();
    if (ctx.playing || ctx.mine) {
      running = ctx;
      runningAt = Date.now();
      ended = false;
    } else if (running && ctx.over) {
      running = null;
      ended = true;
    } else if (running && running.playing && ctx.mode !== "none") {
      // The Resign button can vanish for a moment, say behind "Are you sure?".
      // Stay paused until there is a result, or it has been gone for a while.
      if (Date.now() - runningAt < 10000) ctx = running;
      else { running = null; ended = true; }
    } else if (ctx.mode === "none") {
      running = null;
      ended = false;
    }
    sayLive(!!ctx.playing);
    if (ctx.allowed && liveElsewhere()) return { mode: ctx.mode, allowed: false, reason: "Paused: you have a game open in another tab", why: "another chess tab has a running game against a person" };
    return ctx;
  }

  // ---------------------------------------------------------------- scraping
  function cleanSan(text) {
    return (text || "")
      .trim()
      .replace(/^\d+\.+\s*/, "")
      .replace(/[♔♕♖♗♘♙]/g, (c) => FIGURINE[c])
      .replace(/[!?□⌓∞±∓⩲⩱⨀→↑⇆⇔]/g, "")
      .replace(/[^\w=+#O-]/g, "")
      .trim();
  }

  function elSan(el) {
    const sanEl = el.querySelector("san");
    if (sanEl) return cleanSan(sanEl.textContent);
    const fig = el.querySelector("[data-figurine]");
    const prefix = fig ? fig.dataset.figurine || "" : "";
    return cleanSan(prefix + el.textContent);
  }

  function isSanEl(el) {
    if (!SAN_RE.test(elSan(el))) return false;
    // deepest match only: no child should itself be a SAN element
    for (const c of el.children) if (SAN_RE.test(elSan(c))) return false;
    return true;
  }

  /** Find the element that contains the most SAN nodes; return its SAN nodes in order. */
  function findMoveNodes(root) {
    const all = root.querySelectorAll("*");
    const candidates = [];
    for (const el of all) {
      if (el.children.length > 3) continue;
      if (el.closest(VARIATION_SEL)) continue;
      if (isSanEl(el)) candidates.push(el);
    }
    if (candidates.length < 2) return candidates.length ? candidates : [];

    const counts = new Map();
    for (const el of candidates) {
      let a = el.parentElement;
      for (let i = 0; i < 6 && a && a !== root.parentElement; i++, a = a.parentElement) {
        counts.set(a, (counts.get(a) || 0) + 1);
      }
    }
    let best = null, bestCount = 0;
    for (const [el, c] of counts) {
      // prefer the highest count; on ties prefer the deeper (inner) element
      if (c > bestCount || (c === bestCount && best && best.contains(el))) {
        best = el;
        bestCount = c;
      }
    }
    return candidates.filter((el) => best.contains(el));
  }

  function scrapeMoves(ctx) {
    const nodes = findMoveNodes(ctx.root || document.body);
    const sans = [];
    let activeIndex = -1;
    for (const el of nodes) {
      const san = elSan(el);
      if (!SAN_RE.test(san)) continue;
      let a = el;
      for (let i = 0; i < 3 && a; i++, a = a.parentElement) {
        if (a.matches(ACTIVE_SEL)) { activeIndex = sans.length; break; }
      }
      sans.push(san);
    }
    // In analysis the user can step back through the game; grade the move
    // they are currently looking at rather than the last one in the list.
    const cut = activeIndex >= 0 ? activeIndex + 1 : sans.length;
    return { sans: sans.slice(0, cut), full: sans };
  }

  /**
   * Both players' ratings as the page shows them, { w, b }, null where it shows
   * none. What a mistake costs depends on them.
   */
  function scrapeRatings(flipped) {
    const out = { w: null, b: null };
    const number = (e) => {
      const n = +((e.textContent || "").match(/\b\d{3,4}\b/) || [])[0];
      return n >= 100 && n <= 3600 ? n : null;
    };
    if (SITE === "lichess") {
      for (const [c, name] of [["w", "white"], ["b", "black"]]) {
        const e = document.querySelector(`.game__meta .player.color-${name}, .game__meta .player.${name}`);
        // "Anna (1734)" on an analysis page; the name itself may hold digits
        const n = e && +((e.textContent || "").match(/\((\d{3,4})\??\)/) || [])[1];
        if (n) out[c] = n;
      }
    }
    const board = findBoard();
    const box = board && board.el.getBoundingClientRect();
    if (!box || box.width < 50) return out;
    const sel = SITE === "lichess" ? ".ruser rating" : "[data-cy='user-tagline-rating'], .user-tagline-rating, [class*='cc-user-rating']";
    for (const e of document.querySelectorAll(sel)) {
      const at = e.getBoundingClientRect(), n = at.width && number(e);
      if (!n) continue;
      const bottom = at.top + at.height / 2 > box.top + box.height / 2;
      const c = bottom === flipped ? "b" : "w";
      if (!out[c]) out[c] = n;
    }
    return out;
  }

  // ---------------------------------------------------------------- overlay
  function mountFrame() {
    if (frame) return frame;
    frame = document.createElement("iframe");
    frame.id = "movegrade-frame";
    frame.src = chrome.runtime.getURL("overlay/overlay.html");
    Object.assign(frame.style, {
      position: "fixed",
      width: size.width + "px",
      height: size.height + "px",
      border: "0",
      zIndex: "2147483647",
      background: "transparent",
      colorScheme: "normal",
      pointerEvents: "auto",
      boxShadow: "0 3px 14px rgba(0, 0, 0, 0.35)",
    });
    document.documentElement.appendChild(frame);
    placeFrame();
    chrome.storage.local.get("overlayPosTL", (v) => {
      if (v.overlayPosTL) { pos = v.overlayPosTL; placeFrame(); }
    });
    return frame;
  }

  /** Where the reader put it, else beside the board; always fully on screen. */
  function placeFrame() {
    if (!frame) return;
    const W = document.documentElement.clientWidth || innerWidth, H = innerHeight, gap = 12;
    let at = pos;
    if (!at) {
      const b = findBoard(), r = b && b.el.getBoundingClientRect();
      at = r && r.left >= size.width + gap * 2
        ? { left: r.left - size.width - gap, top: Math.max(gap, r.top) }
        : { left: W - size.width - gap, top: H - size.height - gap };
    }
    frame.style.left = Math.max(0, Math.min(W - size.width, at.left)) + "px";
    frame.style.top = Math.max(0, Math.min(H - size.height, at.top)) + "px";
  }

  /** Whether the page is dark, and how much room there is. */
  let lastSite = "";
  function sendSite() {
    if (!frame) return;
    let dark = matchMedia("(prefers-color-scheme: dark)").matches;
    for (const el of [document.body, document.documentElement]) {
      const c = (getComputedStyle(el).backgroundColor.match(/[\d.]+/g) || []).map(Number);
      if (c.length < 3 || c[3] === 0) continue;
      dark = c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11 < 128;
      break;
    }
    const msg = { type: "movegrade:site", dark, w: innerWidth, h: innerHeight };
    if (JSON.stringify(msg) === lastSite) return;
    lastSite = JSON.stringify(msg);
    post(msg);
  }

  function post(msg) {
    if (frame && frame.contentWindow) frame.contentWindow.postMessage(msg, "*");
  }

  function update() {
    const ctx = detectContext();
    if (ctx.mode === "none") {
      if (frame) frame.style.display = "none";
      icons = [];
      redraw();
      return;
    }
    mountFrame();
    frame.style.display = visible ? "" : "none";
    sendSite();
    let moves = { sans: [], full: [] };
    try { if (ctx.allowed) moves = scrapeMoves(ctx); } catch (e) { console.warn("[MoveGrade] scrape failed", e); }
    const board = findBoard();
    const flipped = !!(board && board.flipped);
    const payload = JSON.stringify({ mode: ctx.mode, mine: !!ctx.mine, ended, allowed: ctx.allowed, reason: ctx.reason, why: ctx.why, ...moves, flipped, ratings: ctx.allowed ? scrapeRatings(flipped) : {} });
    if (payload === lastPayload) return;
    lastPayload = payload;
    post({ type: "movegrade:moves", ...JSON.parse(payload) });
  }

  // ---------------------------------------------------------------- wiring
  let timer = null;
  const observer = new MutationObserver((muts) => {
    // ignore mutations we cause ourselves (the iframe)
    const ours = (n) => n === frame || badges.some((b) => b.contains(n));
    if (muts.every((m) => ours(m.target) || (m.target === document.documentElement && [...m.addedNodes].every(ours)))) return;
    clearTimeout(timer);
    timer = setTimeout(update, 150);
  });
  observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });

  window.addEventListener("message", (ev) => {
    const d = ev.data;
    // Only the panel may speak here, not the page around it.
    if (!frame || ev.source !== frame.contentWindow || !d || typeof d !== "object") return;
    if (d.type === "movegrade:ready") {
      lastPayload = lastSite = "";
      update();
    } else if (d.type === "movegrade:drag") {
      const r = frame.getBoundingClientRect();
      pos = { left: r.left + d.dx, top: r.top + d.dy };
      placeFrame();
    } else if (d.type === "movegrade:dragend") {
      const r = frame.getBoundingClientRect();
      pos = { left: r.left, top: r.top };
      chrome.storage.local.set({ overlayPosTL: pos });
    } else if (d.type === "movegrade:resize") {
      size = { width: Math.max(200, Math.min(600, d.width)), height: Math.max(40, Math.min(1200, d.height)) };
      frame.style.width = size.width + "px";
      frame.style.height = size.height + "px";
      placeFrame();
    } else if (d.type === "movegrade:hide") {
      visible = false;
      frame.style.display = "none";
    } else if (d.type === "movegrade:grade") {
      icons = Array.isArray(d.icons) ? d.icons.slice(0, 2) : [];
      redraw();
    }
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === "movegrade:toggle") {
      visible = !visible;
      update();
    }
  });

  update();
  // SPA navigations (both sites) don't reload the page.
  setInterval(update, 2000);
})();
