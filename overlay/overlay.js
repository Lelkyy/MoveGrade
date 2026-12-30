// The coach's window: grades the game the site is showing, says what each move
// did in plain words, and offers hints, a second try and the engine's line.

import { Chess } from "../lib/chess.js";
import { Engine } from "./engine.js";
import { RemoteEngine } from "./remote-engine.js";
import { classify, CATEGORIES, fmtEval, lineToCp, winPct } from "./classify.js";
import { lookupOpening } from "./book.js";
import { comment, hints, threat, passTurn, playLine, idea, review, accuracy, standing, speakable, isBad } from "./coach.js";
import { PATHS, MARK, svg, drawMark } from "./icons.js";
import { Board } from "./board.js";

const $ = (id) => document.getElementById(id);
const root = document.documentElement;
const PIECE_SETS = ["cburnett", "merida", "alpha"];

// Runs as an extension page normally; falls back gracefully when opened over
// plain http for development (no chrome.* APIs there).
const isExt = typeof chrome !== "undefined" && !!chrome.storage;
const storage = isExt
  ? chrome.storage.local
  : { get: (_k, cb) => setTimeout(() => cb({}), 0), set: () => {} };
const assetUrl = (p) => (isExt ? chrome.runtime.getURL(p) : new URL("../" + p, location.href).href);
const tell = (msg) => parent.postMessage(msg, "*");
const sideName = (c) => (c === "w" ? "White" : "Black");

for (const b of document.querySelectorAll("[data-icon]")) b.append(svg(PATHS[b.dataset.icon]));

// ----------------------------------------------------------------- settings
const settings = {
  thinkMs: 1000, backfill: true, showBoard: false, pieceSet: "cburnett", boardTheme: "green",
  theme: "auto", side: "auto", size: "40", folded: false,
};
let site = { dark: matchMedia("(prefers-color-scheme: dark)").matches, w: 0, h: 0 };

for (const s of PIECE_SETS) $("pieceSet").append(new Option(s[0].toUpperCase() + s.slice(1), s));

function applySettings() {
  $("think").value = settings.thinkMs;
  $("thinkVal").textContent = (settings.thinkMs / 1000).toFixed(1) + " s";
  for (const k of ["pieceSet", "boardTheme", "theme", "side", "size"]) $(k).value = settings[k];
  for (const k of ["backfill", "showBoard"]) $(k).checked = settings[k];
  root.dataset.board = settings.boardTheme;
  root.dataset.theme = settings.theme === "auto" ? (site.dark ? "dark" : "light") : settings.theme;
  // Never taller or wider than the page: the board gives way first.
  const fit = site.h ? Math.min((site.h - 330) / 8, (site.w - 64) / 8) : 99;
  root.style.setProperty("--sq", Math.max(30, Math.floor(Math.min(+settings.size, fit))) + "px");
  $("panel").classList.toggle("folded", settings.folded);
  const fold = $("fold"), label = settings.folded ? "Make bigger" : "Make smaller";
  fold.title = label;
  fold.setAttribute("aria-label", label);
  fold.replaceChildren(svg(settings.folded ? PATHS.larger : PATHS.smaller));
}
function save(k, v) {
  settings[k] = v;
  storage.set({ [k]: v });
  applySettings();
  render();
}
storage.get(Object.keys(settings), (v) => {
  Object.assign(settings, v);
  applySettings();
  render();
});
$("think").addEventListener("input", (e) => save("thinkMs", +e.target.value));
$("think").addEventListener("change", () => run());
for (const k of ["pieceSet", "boardTheme", "theme", "side", "size"]) $(k).addEventListener("change", (e) => save(k, e.target.value));
for (const k of ["backfill", "showBoard"]) $(k).addEventListener("change", (e) => { save(k, e.target.checked); if (k === "backfill") run(); });
$("fold").addEventListener("click", () => save("folded", !settings.folded));
$("close").addEventListener("click", () => tell({ type: "movegrade:hide" }));

let showSettings = false;
function toggleSettings(on) {
  showSettings = on;
  if (on && settings.folded) save("folded", false);
  render();
  (on ? $("side") : $("gear")).focus();
}
$("gear").addEventListener("click", () => toggleSettings(!showSettings));
$("settings").addEventListener("submit", (e) => { e.preventDefault(); toggleSettings(false); });

// ----------------------------------------------------------------- dragging
{
  const bar = $("bar");
  let from = null;
  // Screen coordinates: the window moves under the pointer while dragging.
  bar.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button") || e.button) return;
    from = [e.screenX, e.screenY];
    bar.setPointerCapture(e.pointerId);
    bar.classList.add("held");
  });
  bar.addEventListener("pointermove", (e) => {
    if (!from) return;
    tell({ type: "movegrade:drag", dx: e.screenX - from[0], dy: e.screenY - from[1] });
    from = [e.screenX, e.screenY];
  });
  const drop = () => { if (from) tell({ type: "movegrade:dragend" }); from = null; bar.classList.remove("held"); };
  bar.addEventListener("pointerup", drop);
  bar.addEventListener("pointercancel", drop);
}

function reportSize() {
  const r = $("panel").getBoundingClientRect();
  tell({ type: "movegrade:resize", height: Math.ceil(r.height), width: Math.ceil(r.width) });
}
new ResizeObserver(reportSize).observe($("panel"));

// ----------------------------------------------------------------- engine
let engine, engineError = null;
function startEngine() {
  engineError = null;
  const opts = {
    onError: (msg) => { console.error("[MoveGrade]", msg); engineError = { msg, checks: [] }; diagnose(); render(); },
    onLog: (line) => console.debug("[MoveGrade engine]", line),
    // ?nonnue runs the classical evaluation (for hosts that do not ship the 40 MB net)
    nnue: !/[?&]nonnue\b/.test(location.search),
  };
  engine = isExt ? new RemoteEngine(opts) : new Engine(assetUrl("engine/stockfish-nnue-16-single.js"), opts);
  engine.readyPromise.then(render, () => {});
}

/** Check each file of the loading chain, for the "Details" part of the error. */
async function diagnose() {
  const e = engineError;
  for (const f of ["stockfish-nnue-16-single.js", "stockfish-nnue-16-single.wasm", "nn-5af11540bbfe.nnue"]) {
    try {
      const r = await fetch(assetUrl("engine/" + f), { method: isExt ? "GET" : "HEAD" });
      e.checks.push(`${f}: ${r.ok ? "found" : "HTTP " + r.status}`);
    } catch (x) { e.checks.push(`${f}: ${x.message}`); }
  }
  render();
}

// ----------------------------------------------------------------- game state
let sans = [];            // the whole game as the site lists it
let fens = [new Chess().fen()]; // fens[i] = position after i plies
let grades = [];          // grades[i] = classification of sans[i] (or undefined)
let here = -1;            // the ply the site's board is showing
let selected = -1;        // a ply picked in this window (-1 = follow the site)
let mode = { name: "comment" };
let context = "none", paused = "", unreadable = false, flipped = false, heard = false;
let generation = 0;
let asking = 0;
let progress = "";
const evalCache = new Map(); // fen -> analysis result

const QUICK_MS = 150;
const BACKFILL_MS = 400;
const cur = () => (selected >= 0 ? selected : here);
const me = () => (settings.side === "auto" ? (flipped ? "b" : "w") : settings.side);
const mover = (i) => (i % 2 ? "b" : "w");
const label = (i) => `${Math.floor(i / 2) + 1}${i % 2 ? "…" : "."} ${sans[i]}`;
const lastMove = (i) => (i > 0 ? playedMove(i - 1) : null);
function playedMove(i) {
  try { return new Chess(fens[i]).move(sans[i]); } catch { return null; }
}

/** Take the site's move list. Returns how many plies are unchanged, or -1 if it will not parse. */
function rebuild(next) {
  const chess = new Chess();
  const f = [chess.fen()];
  for (const san of next) {
    try { if (!chess.move(san)) return -1; } catch { return -1; }
    f.push(chess.fen());
  }
  let keep = 0;
  while (keep < next.length && keep < sans.length && next[keep] === sans[keep]) keep++;
  grades = grades.slice(0, keep);
  sans = next;
  fens = f;
  return keep;
}

/** Analyse `fen` for at least `ms`; cached results count. Null when superseded. */
async function analyseFen(fen, gen, ms) {
  for (let tries = 0; tries < 4; tries++) {
    const cached = evalCache.get(fen);
    if (cached && (cached.terminal || cached.ms >= ms)) return cached;
    if (new Chess(fen).isGameOver()) {
      const r = { bestMove: null, lines: [], depth: 0, ms, terminal: true };
      evalCache.set(fen, r);
      return r;
    }
    try { await engine.readyPromise; } catch { return null; }
    if (gen !== generation) return null;
    const r = await engine.analyse(fen, ms);
    if (r && r.lines.length && !r.stopped) {
      evalCache.set(fen, r);
      return r;
    }
    if (gen !== generation || engineError) return null;
  }
  return null;
}

function buildGrade(i, before, after, provisional, ms) {
  return { ...classify(before, after, fens[i], sans[i], i), before, after, san: sans[i], ply: i, provisional, ms };
}

/** Theory needs no search, so a book move is named at once. */
function bookGrade(i) {
  if (!lookupOpening(fens[i + 1]) || (i > 0 && !lookupOpening(fens[i]))) return null;
  const empty = { bestMove: null, lines: [], depth: 0, ms: 0 };
  return { cat: "book", loss: 0, move: playedMove(i), san: sans[i], ply: i, before: empty, after: empty,
    cpBest: 0, cpAfter: 0, isEngineBest: false, opening: lookupOpening(fens[i + 1]), provisional: true, fromBook: true, ms: 0 };
}

async function gradePly(i, gen, ms, live) {
  const have = grades[i];
  if (have && !have.provisional && have.ms >= ms) return;
  const put = (g) => { grades[i] = g; if (i === here) postGrade(); render(); };
  if (live && !have) {
    const b = bookGrade(i);
    if (b) put(b);
    // A quick look first, so the board's badge does not keep anyone waiting.
    if (ms > QUICK_MS) {
      const b0 = await analyseFen(fens[i], gen, QUICK_MS);
      const a0 = b0 && await analyseFen(fens[i + 1], gen, QUICK_MS);
      if (gen !== generation) return;
      if (a0) put(buildGrade(i, b0, a0, true, QUICK_MS));
    }
  }
  const before = await analyseFen(fens[i], gen, ms);
  const after = before && await analyseFen(fens[i + 1], gen, ms);
  if (!after || gen !== generation) return;
  put(buildGrade(i, before, after, false, ms));
}

/** Grade the move being looked at, then the rest of the game. */
async function run() {
  const gen = ++generation;
  progress = "";
  if (paused || unreadable || !sans.length) return render();
  if (cur() >= 0) await gradePly(cur(), gen, settings.thinkMs, true);
  if (gen !== generation || !settings.backfill) return;
  const todo = [];
  for (let i = here; i >= 0; i--) todo.push(i);
  for (let i = here + 1; i < sans.length; i++) todo.push(i);
  for (const i of todo) {
    if (gen !== generation) return;
    if (grades[i] && !grades[i].provisional) continue;
    const done = grades.filter((g) => g && !g.provisional).length;
    progress = `Checking move ${done + 1} of ${sans.length}`;
    renderGame();
    await gradePly(i, gen, Math.min(BACKFILL_MS, settings.thinkMs), false);
  }
  if (gen !== generation) return;
  progress = "";
  render();
}

/** Search positions for the reader, ahead of the background checking. */
async function ask(fensToSearch, use) {
  const gen = ++generation, mine = ++asking, m = mode;
  render();
  const out = [];
  for (const f of fensToSearch) out.push(await analyseFen(f, gen, settings.thinkMs));
  if (mine === asking) asking = 0;
  if (gen !== generation) { render(); return; }
  if (m === mode && out.every(Boolean)) use(...out);
  render();
  run();
}

// ----------------------------------------------------------------- modes
function setMode(m) {
  mode = m;
  render();
}
const back = () => setMode({ name: "comment" });

function startHint(fen, from) {
  const last = from === "try" ? lastMove(mode.i) : lastMove(cur() + 1);
  const prev = mode;
  mode = { name: "hint", fen, steps: null, step: 0, prev };
  ask([fen], (a) => { mode.steps = hints(fen, a, last); });
}

function startThreat(fen) {
  mode = { name: "threat", fen, found: null, done: false };
  const free = passTurn(fen);
  if (!free) return setMode({ ...mode, found: threat(fen), done: true });
  ask([fen, free], (now, other) => { mode.found = threat(fen, now, other); mode.done = true; });
}

/** Let the reader look for a move in `fen`, which is position number `i`. */
function startTry(i, lead) {
  mode = { name: "try", i, fen: fens[i], lead, tried: null };
  render();
  if (!evalCache.has(fens[i])) ask([fens[i]], () => {});
  board.el.querySelector('[tabindex="0"]')?.focus({ preventScroll: true });
}

function tried(m) {
  const t = mode;
  if (t.name !== "try") return;
  t.tried = { move: m, g: null };
  t.shown = null;
  ask([t.fen, m.after], (before, after) => {
    const g = { ...classify(before, after, t.fen, m.san, t.i), before, after, san: m.san };
    t.tried = { move: m, g, c: comment(g, t.fen, m.color, lastMove(t.i)) };
    if (g.cat === "mate") t.tried.c.text = "That ends the game.";
  });
}

function startLine(title, fen, pv, prev) {
  const moves = playLine(fen, pv, 6);
  if (moves.length) setMode({ name: "line", title, fen, moves, step: 0, prev });
}

function goTo(i) {
  selected = i === here ? -1 : i;
  mode = { name: "comment" };
  render();
  if (!grades[cur()] || grades[cur()].provisional) run();
}

// ----------------------------------------------------------------- what to show
const say = (title, text = "", rest = {}) => ({ title, text, mark: null, actions: [], ...rest });

function view() {
  const i = cur();
  const base = { fen: fens[i + 1], last: i >= 0 ? playedMove(i) : null };
  if (engineError) return say("The engine didn't start", "Without it I can't check moves. Trying again usually fixes this.", {
    details: [engineError.msg, ...engineError.checks],
    actions: [{ text: "Try again", primary: true, run: () => { startEngine(); render(); run(); } }],
  });
  if (paused) return say(paused, "I don't help during games against people. When this one ends, we can go through it together.");
  if (unreadable) return say("I can't follow this game", "It may have started from a custom position. I can only coach games from the normal starting position.");
  if (!heard || !sans.length || i < 0) return say(engine.ready ? "Ready when you are" : "Starting the engine",
    "Make a move against the computer or step through a game, and I'll explain what each move does.");

  if (mode.name === "review") return reviewView();
  if (mode.name === "line") return lineView();
  if (mode.name === "try") return tryView(base);
  if (mode.name === "hint") return hintView(base);
  if (mode.name === "threat") {
    const t = mode.found;
    return say("What are they threatening?", mode.done ? (t ? t.text : "I can't see a threat here.") : "Let me look.", {
      board: { ...base, squares: t?.squares, arrows: t?.arrows }, marks: t,
      actions: [{ text: "Hint", run: () => startHint(mode.fen) }, { text: "Back", run: back }],
    });
  }
  return commentView(i, base);
}

function commentView(i, base) {
  const g = grades[i], myMove = mover(i) === me(), fen = fens[i + 1];
  const over = new Chess(fen).isGameOver();
  // Wait for the full search before judging: a verdict that changes while you
  // read it teaches nothing. Book moves are known at once.
  if (!g || (g.provisional && !g.fromBook)) return say(`Looking at ${sans[i]}`, "", { board: base, meta: true, quiet: true });
  const c = comment(g, fens[i], me(), lastMove(i));
  const actions = [];
  const canAsk = !over && (context === "analysis" || !myMove);
  const better = () => startLine("The better move", fens[i], g.before.lines[0].pv, mode);
  if (c.bad && myMove) {
    actions.push({ text: "Try again", primary: true, run: () => startTry(i, `You played ${sans[i]}. What's better?`) });
    if (c.line) actions.push({ text: "See why", run: () => startLine(`What happens after ${sans[i]}`, c.line.fen, c.line.pv, mode) });
    actions.push({ text: "Better move", run: better });
  } else if (c.bad && !over) {
    actions.push({ text: "Find the best reply", primary: true, run: () => startTry(i + 1, `${sans[i]} was a slip. How do you punish it?`) });
    actions.push({ text: "Hint", run: () => startHint(fen) });
  } else if (canAsk) {
    actions.push({ text: "Hint", primary: true, run: () => startHint(fen) });
    actions.push({ text: "What's the threat?", run: () => startThreat(fen) });
    if (g.cat === "good" && myMove) actions.push({ text: "Better move", run: better });
  }
  if (over) actions.push({ text: "Review game", primary: !actions.length, run: startReview });
  return say(c.title, c.text, { mark: g.cat, board: { ...base, cat: g.cat }, actions, meta: true });
}

function hintView(base) {
  const { steps, step, prev, fen } = mode;
  const open = prev.name === "try", from = open ? { fen, last: null } : base;
  const leave = { text: "Back", run: () => setMode(prev) };
  if (!steps) return say("Hint", "Let me think.", { open, board: from, actions: [leave] });
  if (!steps.length) return say("Hint", "There's nothing to find here.", { board: from, actions: [leave] });
  const s = steps[step], left = steps.length - 1 - step;
  const actions = left ? [{ text: left > 1 ? "Another hint" : "Show the move", primary: true, run: () => setMode({ ...mode, step: step + 1 }) }] : [];
  return say(`Hint ${step + 1} of ${steps.length}`, s.text, {
    board: { ...from, squares: s.squares, arrows: s.arrows }, open, marks: from === base ? s : null, actions: [...actions, leave],
  });
}

function tryView() {
  const { fen, lead, tried: t, i } = mode, m = mode;
  const color = fen.split(" ")[1];
  const tools = [
    { text: "Hint", run: () => startHint(fen, "try") },
    { text: "Show me", run: () => ask([fen], (a) => startLine("The best move", fen, a.lines[0].pv, { name: "comment" })) },
    { text: "Stop", run: back },
  ];
  if (!t) return say(lead, `Move a ${sideName(color)} piece on the board.`, { board: { fen, play: true }, open: true, actions: tools });
  const shown = { fen: t.move.after, last: { from: t.move.from, to: t.move.to } };
  if (!t.g) return say(`Checking ${t.move.san}`, "", { board: shown, open: true, actions: tools.slice(2) });
  const again = { text: "Try another", primary: true, run: () => { m.tried = null; render(); board.el.querySelector('[tabindex="0"]')?.focus({ preventScroll: true }); } };
  if (isBad(t.g.cat)) return say(`${t.move.san} isn't it`, t.c.text, { mark: t.g.cat, board: { ...shown, cat: t.g.cat }, open: true, actions: [again, ...tools] });
  const best = t.g.isEngineBest || t.g.cat === "mate";
  return say(best ? `Yes, ${t.move.san}` : `${t.move.san} works`, t.c.text + (best || t.g.loss < 2 ? "" : " There's something even stronger, if you want to keep looking."), {
    mark: t.g.cat, board: { ...shown, cat: t.g.cat }, open: true,
    actions: [
      { text: "Back to the game", primary: true, run: back },
      ...(best ? [] : [{ ...again, primary: false }]),
      ...(t.g.after.lines[0] ? [{ text: "What comes next", run: () => startLine(`After ${t.move.san}`, t.move.after, t.g.after.lines[0].pv, m) }] : []),
    ],
  });
}

function lineView() {
  const { title, moves, step, fen, prev } = mode;
  const m = moves[step], before = step ? moves[step - 1].fen : fen;
  const it = idea(before, m.lan || m.from + m.to + (m.promotion || ""), moves.slice(step).map((x) => x.lan), moves[step - 1]);
  const no = +before.split(" ")[5];
  return say(title, `${no}${m.color === "w" ? "." : "…"} ${m.san}${it && it.does ? ` ${it.does}` : ""}.`.replace(/([+#])\.$/, "$1"), {
    board: { fen: m.fen, last: { from: m.from, to: m.to } }, open: true,
    actions: [
      { text: "Previous", disabled: !step, run: () => setMode({ ...mode, step: step - 1 }) },
      { text: `Next, ${step + 1} of ${moves.length}`, key: "Next", primary: step < moves.length - 1, disabled: step === moves.length - 1, run: () => setMode({ ...mode, step: step + 1 }) },
      { text: "Done", primary: step === moves.length - 1, run: () => setMode(prev) },
    ],
  });
}

function startReview() {
  selected = -1;
  setMode({ name: "review" });
}

function reviewView() {
  const r = review(grades, fens, me());
  const done = grades.filter((g) => g && !g.provisional).length;
  const mine = accuracy(grades, me()), theirs = accuracy(grades, me() === "w" ? "b" : "w");
  let text = mine === null ? "" : `Your accuracy was ${mine}%.` + (theirs === null ? "" : ` ${sideName(me() === "w" ? "b" : "w")}'s was ${theirs}%.`);
  if (done < sans.length) text += ` I've checked ${done} of ${sans.length} moves so far.`;
  else if (r.total) text += r.moments.length > 1 ? " These moves cost you the most. Pick one and try it again." : " One move cost you. Pick it and try again.";
  else text += " I didn't find a move worth correcting.";
  return say(`Your game as ${sideName(me())}`, text, {
    review: r, actions: [{ text: "Back", run: back }], board: null,
  });
}

// ----------------------------------------------------------------- drawing
const board = new Board($("board"), {
  pieceUrl: (p) => assetUrl(`pieces/${settings.pieceSet}/${p.color}${p.type.toUpperCase()}.svg`),
  onMove: tried,
});
const setText = (el, t) => { if (el.textContent !== t) el.textContent = t; };
let actions = [];
let spoken = "";

function render() {
  if (!engine) return;
  const v = view(), i = cur();
  const live = !paused && !unreadable && !engineError && sans.length > 0;
  $("gear").setAttribute("aria-expanded", showSettings);
  $("settings").hidden = !showSettings;
  $("coach").hidden = showSettings;

  setText($("title"), v.title);
  setText($("text"), v.text);
  $("text").hidden = !v.text;
  $("mark").hidden = !v.mark;
  if (v.mark && $("mark").dataset.cat !== v.mark) { drawMark($("mark"), v.mark); $("mark").dataset.cat = v.mark; }
  setText($("name"), settings.folded && live ? v.title : "MoveGrade");
  spoken = `${v.title}. ${v.text}`;
  $("speak").hidden = !v.text || !("speechSynthesis" in window);

  // Keep the same buttons when only their meaning changes, so focus survives.
  actions = v.actions;
  const key = JSON.stringify(actions.map((a) => a.key || a.text));
  if ($("actions").dataset.key !== key) {
    const had = $("actions").contains(document.activeElement);
    $("actions").dataset.key = key;
    $("actions").replaceChildren(...actions.map((_, n) => {
      const b = document.createElement("button");
      b.type = "button";
      b.addEventListener("click", () => actions[n].run());
      return b;
    }));
    if (had) queueMicrotask(() => { if (document.activeElement === document.body) $("actions").querySelector("button:not(:disabled)")?.focus(); });
  }
  [...$("actions").children].forEach((b, n) => {
    setText(b, actions[n].text);
    b.className = "act" + (actions[n].primary ? " primary" : "");
    b.disabled = !!actions[n].disabled || (asking > 0 && !/^(Back|Stop|Done)$/.test(actions[n].text));
  });

  renderExtra(v);
  renderMeta(v, i);

  const b = v.board && live && !showSettings && (settings.showBoard || v.open) ? v.board : null;
  $("boardWrap").hidden = !b;
  if (b) {
    const last = b.last ? { from: b.last.from, to: b.last.to } : null;
    board.show({ fen: b.fen, last, cat: b.cat, squares: b.squares || [], arrows: b.arrows || [], play: !!b.play, flipped, set: settings.pieceSet });
    const a = evalCache.get(b.fen), w = b.fen.split(" ")[1] === "w";
    const cp = a && a.lines[0] ? lineToCp(a.lines[0]) * (w ? 1 : -1) : a && a.terminal && new Chess(b.fen).isCheckmate() ? (w ? -1600 : 1600) : null;
    if (cp !== null) $("evalfill").style.transform = `scaleY(${(winPct(cp) / 100).toFixed(3)})`;
    $("evalbar").style.transform = flipped ? "scaleY(-1)" : "";
  }
  // The site's own board gets the same arrows, when it shows the same position.
  const same = v.marks && i === here && !showSettings;
  tell({ type: "movegrade:marks", squares: same ? v.marks.squares : [], arrows: same ? v.marks.arrows : [] });
  renderGame();
}

let extraKey = "";
function renderExtra(v) {
  const key = v.review ? JSON.stringify([v.review.moments.map((m) => [m.ply, m.c.text]), v.review.themes.slice(0, 1)]) : (v.details || []).join("\n");
  if (key === extraKey) return;
  extraKey = key;
  const box = $("extra");
  box.replaceChildren();
  if (v.details) {
    const d = document.createElement("details"), s = document.createElement("summary"), ul = document.createElement("ul");
    s.textContent = "Details";
    for (const line of v.details) { const li = document.createElement("li"); li.textContent = line; ul.append(li); }
    d.append(s, ul);
    box.append(d);
  }
  if (!v.review) return;
  const { moments, themes } = v.review;
  if (moments.length) {
    const ul = document.createElement("ul");
    ul.className = "moments";
    for (const m of moments) {
      const li = document.createElement("li"), b = document.createElement("button");
      const mark = document.createElement("span"), mv = document.createElement("b"), why = document.createElement("span");
      drawMark(mark, m.g.cat);
      mv.textContent = label(m.ply);
      why.textContent = themeName(m.c.theme);
      b.type = "button";
      b.append(mark, mv, why);
      b.addEventListener("click", () => goTo(m.ply));
      li.append(b);
      ul.append(li);
    }
    box.append(ul);
  }
  if (themes.length) {
    const p = document.createElement("p"), b = document.createElement("b");
    p.className = "tip";
    b.textContent = "To work on: ";
    p.append(b, themes[0].tip);
    box.append(p);
  }
}
const themeName = (k) => ({ hung: "Left a piece to be taken", unguarded: "Moved a defender away", ignored: "Missed a piece in danger",
  fork: "Allowed a double attack", mated: "Allowed a checkmate", missedMate: "Missed a checkmate", missedWin: "Missed a chance to win material",
  tactic: "Lost material by force", position: "Gave up some ground" }[k] || "");

function renderMeta(v, i) {
  const g = grades[i], show = !!v.meta && g;
  let name = "", left = false;
  if (show) for (let k = i; k >= 0 && !name; k--) {
    const o = lookupOpening(fens[k + 1]);
    if (o) { name = o; left = k < i; }
  }
  $("opening").hidden = !name;
  setText($("opening"), name && left ? `Opening: ${name} (left behind)` : `Opening: ${name}`);
  const a = show && !g.fromBook ? g.after : null;
  const whiteNext = i % 2 === 1;
  const text = a ? standing(a.lines[0], whiteNext, a.terminal ? (g.cat === "mate" ? "mate" : "draw") : null) : "";
  $("standing").hidden = !text || (a && a.terminal);
  setText($("standing"), text && a.lines[0] ? `${text} (${fmtEval(a.lines[0], whiteNext)})` : text);
}

let plotKey = "";
function renderGame() {
  const i = cur(), n = sans.length;
  const show = n > 1 && !paused && !unreadable && !engineError && !showSettings;
  $("game").hidden = !show;
  if (!show) return;
  const scrub = $("scrub");
  scrub.max = n - 1;
  scrub.value = Math.max(0, i);
  const g = grades[i];
  scrub.setAttribute("aria-valuetext", i < 0 ? "Start" : label(i) + (g ? ", " + CATEGORIES[g.cat].label : ""));
  setText($("where"), i < 0 ? "Start" : label(i));
  $("prev").disabled = i <= 0;
  $("next").disabled = i >= n - 1;
  setText($("status"), progress);
  $("reviewBtn").hidden = n < 10 || mode.name === "review";

  const W = $("graph").clientWidth, H = 44;
  const x = (k) => (n === 1 ? W / 2 : 6 + (k / (n - 1)) * (W - 12));
  const y = (k) => {
    const q = grades[k];
    if (!q || q.fromBook || q.cpAfter === undefined) return q && q.cat === "mate" ? (k % 2 ? H : 0) : null;
    return H - (winPct(k % 2 ? -q.cpAfter : q.cpAfter) / 100) * H;
  };
  const key = JSON.stringify([W, i, me(), grades.map((q, k) => q && [q.cat, y(k)])]);
  if (key === plotKey) return;
  plotKey = key;
  let prev = H / 2;
  const pts = sans.map((_, k) => { const v = y(k); if (v !== null) prev = v; return [x(k), prev]; });
  const dots = sans.map((_, k) => grades[k] && !grades[k].provisional && isBad(grades[k].cat) && mover(k) === me()
    ? `<circle class="cat-${grades[k].cat}" cx="${pts[k][0].toFixed(1)}" cy="${Math.min(H - 5, Math.max(5, pts[k][1])).toFixed(1)}" r="4.5"/>` : "").join("");
  const now = i < 0 ? "" : `<line class="now" x1="${x(i).toFixed(1)}" x2="${x(i).toFixed(1)}" y1="0" y2="${H}"/>`;
  // Numbers and fixed class names only; nothing from the page reaches this markup.
  $("plot").innerHTML = `<path class="area" d="M0 ${H}L0 ${pts[0][1].toFixed(1)}${pts.map(([a, b]) => `L${a.toFixed(1)} ${b.toFixed(1)}`).join("")}L${W} ${prev.toFixed(1)}L${W} ${H}z"/>` +
    `<line class="mid" x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}"/>${now}${dots}`;
}

$("scrub").addEventListener("input", (e) => goTo(+e.target.value));
$("prev").addEventListener("click", () => goTo(cur() - 1));
$("next").addEventListener("click", () => goTo(cur() + 1));
$("reviewBtn").addEventListener("click", startReview);
$("speak").addEventListener("click", () => {
  if (speechSynthesis.speaking) return speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(speakable(spoken));
  u.lang = "en-GB";
  speechSynthesis.speak(u);
});
window.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (showSettings) toggleSettings(false);
  else if (mode.name !== "comment") back();
});

/** Tell the content script what to draw on the site's board. */
function postGrade() {
  const g = !paused && !unreadable && here >= 0 ? grades[here] : null;
  if (!g || !g.move || g.cat === "none") return tell({ type: "movegrade:grade", cat: null });
  const m = MARK[g.cat];
  tell({ type: "movegrade:grade", cat: g.cat, glyph: m.text || "", path: m.path || "", label: CATEGORIES[g.cat].label,
    from: g.move.from, to: g.move.to, ply: g.ply, provisional: !!g.provisional });
}

// ----------------------------------------------------------------- messages
window.addEventListener("message", (ev) => {
  const d = ev.data;
  if (ev.source !== parent || !d || typeof d !== "object") return;
  if (d.type === "movegrade:site") {
    site = { dark: !!d.dark, w: +d.w || 0, h: +d.h || 0 };
    applySettings();
    render();
    return;
  }
  if (d.type !== "movegrade:moves") return;
  heard = true;
  context = d.mode;
  paused = d.allowed ? "" : d.reason || "Paused";
  flipped = !!d.flipped;
  const shown = d.sans || [];
  const was = here, oldLength = sans.length;
  // `full` is the whole game; `sans` stops at the move on the site's board.
  const keep = rebuild(paused ? [] : d.full || shown);
  unreadable = keep < 0;
  if (unreadable) { sans = []; fens = fens.slice(0, 1); grades = []; }
  here = Math.min(shown.length, sans.length) - 1;
  if (paused || unreadable) { selected = -1; mode = { name: "comment" }; }
  else if (here !== was || keep < oldLength) {
    selected = -1;
    // Someone in the middle of an exercise should not lose it to a reply.
    const busy = ["try", "line", "review"].includes(mode.name) || (mode.name === "hint" && mode.prev.name === "try");
    if (!busy || keep < Math.min(oldLength, was + 1)) mode = { name: "comment" };
  }
  postGrade();
  render();
  run();
});

window.__movegrade = { get sans() { return sans; }, get grades() { return grades; }, get mode() { return mode; }, evalCache };

startEngine();
applySettings();
render();
tell({ type: "movegrade:ready" });
reportSize();
