// The coach's words: turns two engine results and a board into a sentence.
//
// Nothing here guesses. Every claim ("it wins the knight", "that attacks two
// pieces at once") is checked by playing the engine's own line on a board and
// counting, or by asking the board what attacks what. When nothing can be
// shown, the coach says how the evaluation changed and stops there. A coach
// that is wrong now and then teaches bad chess, and a language model writing
// these lines would be wrong now and then.
//
// No DOM and no engine in this file, so tools/check-coach.mjs can test it.

import { Chess } from "../lib/chess.js";
import { lineToCp, winPct } from "./classify.js";

export const NAME = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" };
export const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const BAD = new Set(["inaccuracy", "mistake", "miss", "blunder"]);
export const isBad = (cat) => BAD.has(cat);

const other = (c) => (c === "w" ? "b" : "w");
const side = (c) => (c === "w" ? "White" : "Black");
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const list = (a) => (a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a.at(-1));
const isMate = (line) => line && line.mate !== null && line.mate !== undefined;
const points = (n) => (n === 1 ? "a pawn" : `${n} points of material`);

function play(chess, uci) {
  try { return chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); } catch { return null; }
}

/** Play a line of UCI moves; stops at the first one that does not fit. */
export function playLine(fen, pv, max = 10) {
  const chess = new Chess(fen);
  const out = [];
  for (const uci of (pv || []).slice(0, max)) {
    const m = play(chess, uci);
    if (!m) break;
    out.push({ ...m, fen: chess.fen() });
  }
  return out;
}

/** Pieces of `color` on the board, king included. */
function pieces(chess, color) {
  return chess.board().flat().filter((p) => p && p.color === color);
}

/** The same position with the other side to move, or null if that is illegal. */
export function passTurn(fen) {
  const chess = new Chess(fen);
  if (chess.isCheck() || chess.isGameOver()) return null;
  const f = fen.split(" ");
  f[1] = other(f[1]);
  f[3] = "-";
  try { return new Chess(f.join(" ")).fen(); } catch { return null; }
}

/**
 * What the side to move nets by starting an exchange on `sq`, in pawns.
 * Uses legal moves, so pinned defenders and queues behind a rook count right.
 */
export function exchange(chess, sq) {
  const takes = chess.moves({ verbose: true }).filter((m) => m.to === sq && m.captured);
  if (!takes.length) return 0;
  takes.sort((a, b) => VALUE[a.piece] - VALUE[b.piece] || (a.piece === "k") - (b.piece === "k"));
  const m = chess.move({ from: takes[0].from, to: sq, promotion: takes[0].promotion });
  const net = VALUE[m.captured] - exchange(chess, sq);
  chess.undo();
  return Math.max(0, net);
}

/** Pieces of `color` the other side could win right now by a plain exchange. */
export function loose(fen, color) {
  const chess = new Chess(fen);
  let c = chess;
  if (chess.turn() === color) {
    const f = passTurn(fen);
    if (!f) return [];
    c = new Chess(f);
  }
  return pieces(c, color)
    .filter((p) => p.type !== "k")
    .map((p) => ({ ...p, net: exchange(c, p.square) }))
    .filter((p) => p.net > 0)
    .sort((a, b) => b.net - a.net);
}

/**
 * Material `color` is up at each quiet point of a line, compared with its
 * start. A quiet point is one where the next move is not a capture, so half an
 * exchange never counts as a gain.
 */
function quietPoints(fen, pv, color, max) {
  const moves = playLine(fen, pv, max);
  let net = 0;
  const quiet = [];
  moves.forEach((m, i) => {
    const s = m.color === color ? 1 : -1;
    if (m.captured) net += s * VALUE[m.captured];
    if (m.promotion) net += s * (VALUE[m.promotion] - 1);
    const next = moves[i + 1];
    if (next ? !next.captured && !next.promotion : !m.captured) quiet.push(net);
  });
  return quiet;
}

/** What the exchange starting now wins, if it is still won later in the line. */
export function lineGain(fen, pv, color, max = 10) {
  const q = quietPoints(fen, pv, color, max);
  return q.length ? Math.min(q[0], q.at(-1)) : 0;
}

/** What the line wins within a few moves, even if it starts quietly (a fork). */
export function forcedGain(fen, pv, color, max = 7) {
  return quietPoints(fen, pv, color, max).at(-1) || 0;
}

const DIRS = {
  b: [[1, 1], [1, -1], [-1, 1], [-1, -1]],
  r: [[1, 0], [-1, 0], [0, 1], [0, -1]],
};
DIRS.q = [...DIRS.b, ...DIRS.r];

function ray(chess, from, [df, dr]) {
  const hit = [];
  let f = from.charCodeAt(0) + df, r = +from[1] + dr;
  while (f >= 97 && f <= 104 && r >= 1 && r <= 8 && hit.length < 2) {
    const p = chess.get(String.fromCharCode(f) + r);
    if (p) hit.push({ ...p, square: String.fromCharCode(f) + r });
    f += df; r += dr;
  }
  return hit;
}

const at = (p) => `${NAME[p.type]} on ${p.square}`;

/** Tactics the move `m` creates, checked on the board after it. */
export function tactics(fenBefore, m) {
  const after = new Chess(fenBefore);
  if (!play(after, m.from + m.to + (m.promotion || ""))) return {};
  const us = m.color, them = other(us);
  const type = m.promotion || m.piece;
  const out = {};
  if (after.isCheckmate()) return { mate: true };
  // A piece that can simply be taken is not attacking anything for long.
  const safe = exchange(after, m.to) === 0;
  const enemy = pieces(after, them);

  if (safe) {
    const hit = enemy.filter((p) => after.attackers(p.square, us).includes(m.to)).filter((p) =>
      p.type === "k" || VALUE[p.type] > VALUE[type] || !after.attackers(p.square, them).length);
    if (hit.length >= 2 && hit.some((p) => p.type !== "p")) {
      hit.sort((a, b) => (b.type === "k") - (a.type === "k") || VALUE[b.type] - VALUE[a.type]);
      out.fork = hit.slice(0, 3);
    }
    for (const d of DIRS[type] || []) {
      const [x, y] = ray(after, m.to, d);
      if (!x || !y || x.color !== them || y.color !== them) continue;
      if (x.type !== "k" && x.type !== "p" && (y.type === "k" || VALUE[y.type] > Math.max(VALUE[x.type], VALUE[type]))) out.pin = { front: x, back: y };
      else if ((x.type === "k" || VALUE[x.type] > VALUE[type]) && VALUE[y.type] >= 3 && y.type !== "k" &&
               (x.type === "k" || VALUE[x.type] > VALUE[y.type])) out.skewer = { front: x, back: y };
    }
  }
  if (after.isCheck()) {
    const k = enemy.find((p) => p.type === "k");
    const from = after.attackers(k.square, us);
    out.check = true;
    if (from.length > 1) out.doubleCheck = true;
    else if (from[0] !== m.to) out.discoveredCheck = true;
  }
  if (!out.discoveredCheck) {
    const before = new Chess(fenBefore);
    for (const p of enemy) {
      if (VALUE[p.type] < 5) continue;
      const fresh = after.attackers(p.square, us).filter((s) => s !== m.to && !before.attackers(p.square, us).includes(s));
      const by = fresh.map((s) => after.get(s)).find((a) => VALUE[a.type] < VALUE[p.type]);
      if (by) out.discovered = { by, target: p };
    }
  }
  const [near] = enemy
    .filter((p) => p.type !== "k" && after.attackers(p.square, us).includes(m.to))
    .filter((p) => VALUE[p.type] > VALUE[type] || !after.attackers(p.square, them).length)
    .sort((a, b) => VALUE[b.type] - VALUE[a.type]);
  if (safe && near) out.attacks = near;
  return out;
}

function phase(chess) {
  const heavy = (c) => pieces(chess, c).reduce((s, p) => s + (p.type === "p" ? 0 : VALUE[p.type]), 0);
  if (heavy("w") <= 13 && heavy("b") <= 13) return "endgame";
  return chess.moveNumber() <= 10 ? "opening" : "middlegame";
}

const HOME = { w: { n: ["b1", "g1"], b: ["c1", "f1"] }, b: { n: ["b8", "g8"], b: ["c8", "f8"] } };
const CENTRE = ["d4", "e4", "d5", "e5"];

/**
 * What a move does for the side playing it, as { key, does, nudge }.
 * `does` finishes a sentence that starts with "It"; `nudge` is a hint that
 * points at the idea without naming the move. `last` is the move before it.
 */
export function idea(fen, uci, pv, last) {
  const chess = new Chess(fen);
  const ph = phase(chess);
  const us = chess.turn(), them = other(us);
  const wasCheck = chess.isCheck();
  const danger = wasCheck ? [] : loose(fen, us);
  const m = play(chess, uci);
  if (!m) return null;
  const t = tactics(fen, m);
  const gain = pv ? lineGain(fen, pv, us) : 0;
  const later = pv ? forcedGain(fen, pv, us) : 0;
  const r = (key, does, nudge) => ({ key, does, nudge, move: m });

  if (t.mate) return r("mate", "is checkmate", "You can checkmate in one move.");
  if (m.captured && last && last.captured && last.to === m.to)
    return r("recapture", `takes back on ${m.to}`, "Something of yours was just taken. Can you take back?");
  if (t.fork && (later >= 1 || !pv)) return r("fork",
    `attacks the ${list(t.fork.map(at))} at the same time`, "One move attacks two things at once.");
  // A capture wins something only if the exchange on that square does too;
  // otherwise it is a trade or a sacrifice, however well the line goes later.
  const net = m.captured ? VALUE[m.captured] - exchange(chess, m.to) : 0;
  if (m.captured && gain >= 1 && net >= 1) return r("win",
    net >= VALUE[m.captured] && gain >= VALUE[m.captured] ? `wins the ${NAME[m.captured]} on ${m.to}` : `wins ${points(Math.min(net, gain))}`,
    "You can win material. Look at your captures.");
  if (m.captured && net < 0) return r("sacrifice", `gives up the ${NAME[m.piece]} for the ${NAME[m.captured]} on ${m.to}`,
    "A sacrifice works here. Look at captures you'd normally rule out.");
  if (t.discoveredCheck || t.doubleCheck) return r("discovered",
    t.doubleCheck ? "gives check with two pieces at once" : "gives check from the piece behind it",
    "Moving one piece opens a line for another.");
  if (t.skewer && later >= 1) return r("skewer",
    `attacks the ${at(t.skewer.front)}, with the ${at(t.skewer.back)} stuck behind it`, "Two of their pieces are lined up.");
  if (t.discovered && later >= 1) return r("discovered",
    `opens an attack from the ${at(t.discovered.by)} on the ${at(t.discovered.target)}`, "Moving one piece opens a line for another.");
  if (m.isPromotion?.() || m.promotion) return r("promote", `turns the pawn into a ${NAME[m.promotion]}`, "One of your pawns is nearly there.");

  // Was something in danger, and is it safe now? (A check only puts it off.)
  if (danger.length && !t.check) {
    const still = new Set(loose(chess.fen(), us).map((p) => p.square));
    const moved = danger.find((p) => p.square === m.from);
    if (moved && !still.has(m.to)) return r("save", `gets the ${NAME[moved.type]} away from danger`, "One of your pieces is in danger.");
    const held = danger.find((p) => p.square !== m.from && !still.has(p.square));
    if (held) return r("save", `protects the ${at(held)}`, "One of your pieces is in danger.");
  }
  if (wasCheck) return r("escape", "gets out of check", "You're in check. Which way out costs you least?");
  if (m.san.startsWith("O-O")) return r("castle", "gets the king to safety and brings a rook into play", "Think about where your king is safest.");
  if (t.pin) return r("pin",
    `pins the ${at(t.pin.front)} to the ${NAME[t.pin.back.type]}`, "One of their pieces has something valuable behind it.");
  if (t.check) return r("check", "gives check", "Look at your checks.");
  if (m.captured) return r("trade", net ? `takes the ${NAME[m.captured]} on ${m.to}` : `trades on ${m.to}`, "Look at your captures.");
  if (ph === "opening") {
    if ((HOME[us][m.piece] || []).includes(m.from)) {
      const c = new Chess(chess.fen());
      const hits = CENTRE.filter((s) => c.attackers(s, us).includes(m.to));
      return r("develop", `brings out the ${NAME[m.piece]}` + (hits.length ? `, where it covers ${list(hits)}` : ""),
        "Bring out a piece that hasn't moved yet.");
    }
    if (m.piece === "p" && CENTRE.includes(m.to)) return r("centre", "takes space in the centre", "Think about the centre.");
  }
  if (t.attacks) return r("attack", `attacks the ${at(t.attacks)}`, "One of their pieces can be attacked.");
  if (m.piece === "p" && passed(chess, m.to, us)) return r("passed", "pushes a pawn that no enemy pawn can stop", "You have a pawn with a clear road ahead.");
  if (m.piece === "r" && !pieces(chess, us).some((p) => p.type === "p" && p.square[0] === m.to[0]) && m.from[0] !== m.to[0])
    return r("file", `puts the rook on the ${m.to[0]}-file, where none of ${us === "w" ? "White" : "Black"}'s own pawns block it`, "One of your rooks could use a more open file.");
  if (m.piece === "k" && ph === "endgame") return r("king", "brings the king closer to the action", "With few pieces left, your king can help.");
  if (m.piece === "p") return r("pawn", null, "Nothing is forced here. A pawn move is best.");
  return r("quiet", null, "Nothing is forced here. Look for a quiet move that improves one of your pieces.");
}

function passed(chess, sq, us) {
  const f = sq.charCodeAt(0), r = +sq[1], up = us === "w";
  return !pieces(chess, other(us)).some((p) => p.type === "p" &&
    Math.abs(p.square.charCodeAt(0) - f) <= 1 && (up ? +p.square[1] > r : +p.square[1] < r));
}

/** The position in words, from White's winning chances. */
export function standing(line, whiteToMove, over) {
  if (over) return over === "mate" ? "Checkmate" : "Draw";
  if (!line) return "";
  if (isMate(line)) {
    const w = (line.mate > 0) === whiteToMove;
    return `${w ? "White" : "Black"} can force checkmate`;
  }
  const w = winPct(lineToCp(line) * (whiteToMove ? 1 : -1));
  const lead = Math.abs(w - 50), who = w > 50 ? "White" : "Black";
  if (lead < 6) return "About level";
  if (lead < 16) return `${who} is a little better`;
  if (lead < 32) return `${who} is better`;
  return `${who} is winning`;
}

export const THEMES = {
  hung: { name: "Leaving a piece where it can be taken", tip: "Before you let go of a piece, look at what can take it on its new square." },
  unguarded: { name: "Moving a defender away", tip: "Before you move a piece, check what it was protecting." },
  ignored: { name: "Missing a piece already in danger", tip: "After every move they make, ask what it attacks." },
  fork: { name: "Walking into a double attack", tip: "Watch for squares where one of their pieces could hit two of yours." },
  mated: { name: "Letting them checkmate", tip: "Check their checks first, before you plan anything else." },
  missedMate: { name: "Missing a checkmate", tip: "When their king is exposed, look at every check." },
  missedWin: { name: "Missing a chance to win material", tip: "Look at checks, then captures, before anything else." },
  tactic: { name: "Losing material by force", tip: "Play their best reply in your head before you move." },
  position: { name: "Small positional slips", tip: "When nothing is forced, improve your worst-placed piece." },
};

const TITLES = {
  brilliant: "is brilliant", great: "is the only good move", best: "is the best move", excellent: "is excellent",
  good: "is a good move", book: "is a known opening move", forced: "was the only legal move",
  inaccuracy: "isn't quite right", mistake: "is a mistake", miss: "lets a win slip", blunder: "is a blunder",
};

/** Why a bad move is bad: { theme, text, line } where `line` can be stepped through. */
function whyBad(g, fen, you, them) {
  const us = g.move.color, foe = other(us);
  const fenAfter = g.move.after || playLine(fen, [g.move.from + g.move.to + (g.move.promotion || "")])[0].fen;
  const reply = g.after.lines[0], best = g.before.lines[0];
  const line = reply ? { fen: fenAfter, pv: reply.pv } : null;
  const your = you ? "your" : `${side(us)}'s`;

  if (reply && isMate(reply) && reply.mate > 0) return { theme: "mated", line,
    text: reply.mate === 1 ? `It lets ${them} checkmate on the next move.` : `It lets ${them} force checkmate in ${reply.mate} moves.` };
  if (isMate(best) && best.mate > 0) return { theme: "missedMate", line: null,
    text: best.mate === 1 ? `There was a checkmate in one here.` : `There was a forced checkmate here, in ${best.mate} moves.` };

  // What they win back is counted against what this move took on the way in.
  const took = g.move.captured ? VALUE[g.move.captured] : 0;
  const gross = reply ? lineGain(fenAfter, reply.pv, foe) : 0;
  const loss = Math.max(gross, reply ? forcedGain(fenAfter, reply.pv, foe) : 0) - took;
  const could = best ? forcedGain(fen, best.pv, us) : 0;
  if (reply && loss >= 1 && loss + could >= 1) {
    const [r] = playLine(fenAfter, reply.pv, 1);
    const t = tactics(fenAfter, r);
    if (r.captured && gross >= VALUE[r.captured] && exchange(new Chess(fenAfter), r.to) - took >= 1) {
      const what = `${NAME[r.captured]} on ${r.to}`;
      if (r.to === g.move.to) {
        const guards = new Chess(fenAfter).attackers(r.to, us).length;
        return { theme: "hung", line, text: `${cap(them)} can take ${your} ${what}. ${guards ? "It's protected, but not well enough." : "Nothing protects it there."}` };
      }
      const wasLoose = loose(fen, us).some((p) => p.square === r.to);
      if (wasLoose) return { theme: "ignored", line, text: `${cap(your)} ${what} was already in danger, and this doesn't help it. ${cap(them)} can take it.` };
      const guarded = new Chess(fen).attackers(r.to, us).includes(g.move.from);
      if (guarded) return { theme: "unguarded", line, text: `The ${NAME[g.move.piece]} was protecting ${your} ${what}. Now ${them} can take it.` };
      return { theme: "hung", line, text: `${cap(them)} can now win ${your} ${what}.` };
    }
    if (t.fork) return { theme: "fork", line, text: `${cap(them)} can play ${r.san}, which attacks the ${list(t.fork.map(at))} at the same time.` };
    return { theme: "tactic", line, text: `${cap(them)} can play ${r.san} and come out ${points(loss)} ahead.` };
  }
  // Only the reason if the move left the mover standing; a move that also loses
  // the game is not explained by the pawn it missed.
  if (could - took >= 1 && winPct(g.cpAfter) >= 40) return { theme: "missedWin", line, text: `There was a way to win ${points(could - took)} here.` };

  const was = standing(best, us === "w"), now = standing(reply, foe === "w", reply ? null : "draw");
  const text = was && now && was !== now
    ? `Before this move: ${was[0].toLowerCase() + was.slice(1)}. After it: ${now[0].toLowerCase() + now.slice(1)}.`.replace(/: (white|black)/g, (_, c) => ": " + cap(c))
    : `It gives away part of ${your} advantage.`.replace(/part of .* advantage/, "a little ground");
  return { theme: "position", line, text: text + habit(g, fen) };
}

/** An opening habit worth naming. Stated as a habit, not as the reason. */
function habit(g, fen) {
  const chess = new Chess(fen);
  if (phase(chess) !== "opening" || g.move.captured) return "";
  const us = g.move.color, m = g.move;
  const home = Object.entries(HOME[us]).flatMap(([t, sq]) => sq.filter((s) => chess.get(s)?.type === t && chess.get(s).color === us));
  if (m.piece === "q" && home.length >= 3) return " A queen that comes out this early is easy to chase.";
  if (m.piece === "k" && !m.san.startsWith("O-O") && chess.getCastlingRights(us).k) return " Moving the king also gives up castling.";
  if ((m.piece === "n" || m.piece === "b") && !HOME[us][m.piece].includes(m.from) && home.length >= 2)
    return " This piece had already moved, and others are still waiting at home.";
  return "";
}

/**
 * The coach's comment on a graded move.
 * `me` is the colour the reader plays; `last` is the move before this one.
 * A bad move of the reader's never gives the answer away, so that
 * "Try again" is still worth pressing.
 */
export function comment(g, fen, me, last) {
  const m = g.move;
  if (!m) return null;
  const you = m.color === me;
  const them = you ? side(other(m.color)) : "you";
  const who = you ? g.san : `${side(m.color)}'s ${g.san}`;
  if (g.cat === "mate") return { title: "Checkmate", text: you ? "That's the game. Well played." : `${side(m.color)} wins. Let's look at where it turned.`, theme: null };
  const title = `${who} ${TITLES[g.cat] || "played"}`;
  const uci = m.from + m.to + (m.promotion || "");

  if (isBad(g.cat)) {
    const why = whyBad(g, fen, you, them);
    return { title, bad: true, ...why, text: why.text + (you || why.theme === "missedMate" || why.theme === "missedWin" ? "" : " See if you can find it.") };
  }
  const pv = [uci, ...((g.after.lines[0] || {}).pv || [])];
  const it = idea(fen, uci, g.fromBook ? null : pv, last);
  let text = it && it.does ? `It ${it.does}.` : "";
  if (g.cat === "brilliant") text = `It gives up material, and it works. ${text}`;
  else if (g.cat === "great") text = `${text} Every other move is clearly worse.`;
  else if (g.cat === "forced") text = "There was no choice here.";
  else if (!text) text = { book: "Players have used this for years.", good: "There was something slightly better, but this is fine." }[g.cat] || "It gives nothing away.";
  return { title, text: text.trim(), theme: null, line: null };
}

/** Three hints for the side to move, each giving away a little more. */
export function hints(fen, a, last) {
  const line = a && a.lines[0];
  if (!line) return [];
  const it = idea(fen, line.pv[0], line.pv, last);
  if (!it) return [];
  const m = it.move;
  const first = isMate(line) && line.mate > 1 ? `You can force checkmate in ${line.mate} moves. Start with a forcing move.` : it.nudge;
  let why = it.does ? `It ${it.does}.` : "It improves your position a little.";
  const second = a.lines[1];
  if (second && !isMate(line) && !isMate(second) && winPct(lineToCp(line)) - winPct(lineToCp(second)) < 2) {
    const [alt] = playLine(fen, second.pv, 1);
    if (alt) why += ` ${alt.san} is about as good.`;
  }
  return [
    { text: first, squares: [], arrows: [] },
    { text: `Look at your ${NAME[m.piece]} on ${m.from}.`, squares: [m.from], arrows: [] },
    { text: `Play ${m.san}. ${why}`, squares: [m.from, m.to], arrows: [{ from: m.from, to: m.to }], uci: line.pv[0] },
  ];
}

/**
 * What the other side would do with a free move. `now` is the real position's
 * result and `free` the result for passTurn(fen).
 */
export function threat(fen, now, free) {
  const chess = new Chess(fen);
  const them = side(other(chess.turn()));
  if (chess.isCheck()) return { text: "You're in check, so deal with that first.", squares: [], arrows: [] };
  const flipped = passTurn(fen);
  const line = free && free.lines[0], cur = now && now.lines[0];
  if (!flipped || !line) return null;
  const [m] = playLine(flipped, line.pv, 1);
  if (!m) return null;
  const mark = { squares: [m.to], arrows: [{ from: m.from, to: m.to }], line: { fen: flipped, pv: line.pv } };
  if (isMate(line) && line.mate > 0)
    return { ...mark, text: line.mate === 1 ? `${them} is threatening checkmate with ${m.san}.` : `${them} is threatening ${m.san}, which forces checkmate.` };
  const quick = lineGain(flipped, line.pv, m.color);
  const gain = Math.max(quick, forcedGain(flipped, line.pv, m.color));
  // A free move is always worth something; a threat has to win something.
  const swing = cur ? winPct(lineToCp(line)) - winPct(-lineToCp(cur)) : 0;
  if (gain >= 1 && swing >= 5) {
    const it = idea(flipped, line.pv[0], line.pv, null);
    const direct = m.captured && quick >= VALUE[m.captured];
    return { ...mark, text: direct ? `${them} wants to take your ${NAME[m.captured]} on ${m.to}.`
      : `${them} wants to play ${m.san}. It ${it && it.does ? it.does : `wins ${points(gain)}`}.` };
  }
  return { text: `${them} isn't threatening to win anything right now.`, squares: [], arrows: [] };
}

/** Average accuracy of one side, from lichess's published per-move formula. */
export function accuracy(grades, color) {
  const mine = grades.filter((g) => g && g.move && g.move.color === color && !g.provisional);
  if (!mine.length) return null;
  const one = (g) => Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * g.loss) - 3.1669));
  return Math.round(mine.reduce((s, g) => s + one(g), 0) / mine.length);
}

/** The reader's costliest moves and the habits behind them. */
export function review(grades, fens, me) {
  const bad = [];
  grades.forEach((g, i) => {
    if (!g || !g.move || g.provisional || g.move.color !== me || !isBad(g.cat)) return;
    bad.push({ ply: i, g, c: comment(g, fens[i], me, i ? grades[i - 1]?.move : null) });
  });
  const count = {};
  for (const b of bad) count[b.c.theme] = (count[b.c.theme] || 0) + 1;
  const themes = Object.entries(count)
    // "Position" covers whatever has no concrete reason, so it comes last.
    .sort((a, b) => (a[0] === "position") - (b[0] === "position") || b[1] - a[1]).map(([key, n]) => ({ key, n, ...THEMES[key] }));
  return { moments: bad.sort((a, b) => b.g.loss - a.g.loss).slice(0, 5).sort((a, b) => a.ply - b.ply), themes, total: bad.length };
}

/** "Nxe5+" as a person would say it, for reading aloud. */
export function speakable(text) {
  const P = { N: "knight", B: "bishop", R: "rook", Q: "queen", K: "king" };
  return text
    .replace(/O-O-O/g, "castles queenside").replace(/O-O/g, "castles")
    .replace(/\b([NBRQK])?([a-h]?[1-8]?)(x)?([a-h])([1-8])(?:=([NBRQ]))?([+#])?/g, (_, p, d, x, f, r, q, c) =>
      [P[p], d, x && "takes", f.toUpperCase(), r, q && `and becomes a ${P[q]}`, c === "+" ? "check" : c === "#" ? "checkmate" : ""].filter(Boolean).join(" "));
}
