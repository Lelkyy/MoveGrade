// Facts read off a chess board: what attacks what, what an exchange wins, what
// a line of moves gains. The grading and the coach both build on these, so a
// "sacrifice" in one is a sacrifice in the other.
//
// No DOM and no engine in this file.

import { Chess } from "../lib/chess.js";

export const NAME = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" };
export const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const other = (c) => (c === "w" ? "b" : "w");

export function play(chess, uci) {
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
export function pieces(chess, color) {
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

/**
 * What a line wins for `color`, for saying out loud. It has to be won within
 * six half-moves, still be won where the line ends, and the score has to have
 * moved with it: `swing` is how many centipawns the move in question cost. A
 * single pawn also has to be taken at once, since long lines trade pawns back
 * and forth. Anything less certain is 0.
 */
export function sureGain(fen, pv, color, swing) {
  const line = playLine(fen, pv, 14);
  if (line.some((m) => m.promotion)) return 0;
  const early = quietPoints(fen, pv, color, 6), all = quietPoints(fen, pv, color, 14);
  if (!early.length || !all.length) return 0;
  const n = Math.min(early.at(-1), all.at(-1), Math.max(...all.slice(-3)));
  if (n >= 2) return swing >= 75 * n ? n : 0;
  return n === 1 && swing >= 90 && line[0].captured ? 1 : 0;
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
