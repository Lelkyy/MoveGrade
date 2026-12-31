// Move grading: turns "score before" and "score after" into one of chess.com's
// move types.
//
// What is chess.com's, word for word from its help pages:
//   https://support.chess.com/en/articles/8572705 (how moves are classified)
//   https://support.chess.com/en/articles/8584089 (Game Review)
//   - a move is judged by the expected points it loses, 0 to 1:
//       Excellent up to 0.02, Good 0.05, Inaccuracy 0.10, Mistake 0.20, then Blunder
//     (measured with its own curve; ours, below, needs slightly different limits)
//   - expected points depend on the engine's score AND the player's rating
//   - what Brilliant, Great, Tricky and Miss mean, in sentences without numbers
//
// What is ours: the numbers chess.com does not publish. They were fitted to
// games exported from chess.com with its own labels still in the file, and
// checked on games left out of the fit. README.md has the results.

import { Chess } from "../lib/chess.js";
import { lookupOpening } from "./book.js";
import { VALUE, loose, passTurn, sureGain, tactics } from "./facts.js";

export const CATEGORIES = {
  brilliant:  { label: "Brilliant",  glyph: "!!" },
  great:      { label: "Great",      glyph: "!"  },
  tricky:     { label: "Tricky",     glyph: "!?" },
  best:       { label: "Best",       glyph: "★"  },
  excellent:  { label: "Excellent",  glyph: "✓"  },
  good:       { label: "Good",       glyph: "✓"  },
  book:       { label: "Book",       glyph: "B"  },
  forced:     { label: "Forced",     glyph: "→"  },
  inaccuracy: { label: "Inaccuracy", glyph: "?!" },
  mistake:    { label: "Mistake",    glyph: "?"  },
  miss:       { label: "Miss",       glyph: "✗"  },
  blunder:    { label: "Blunder",    glyph: "??" },
  mate:       { label: "Checkmate",  glyph: "#"  },
  none:       { label: "",           glyph: "·"  },
};

export const DEFAULT_RATING = 1000;

// Expected points lost. chess.com's table says 0.02, 0.05, 0.10 and 0.20 on a
// curve it doesn't publish; on ours, its labels fall apart best at these.
const EXCELLENT = 0.02, GOOD = 0.04, INACCURACY = 0.08, MISTAKE = 0.23;

// How steeply a centipawn turns into winning chances, by rating. A pawn up
// means less when neither side will hold on to it.
const SLOPE = [[400, 0.0024], [800, 0.0030], [1500, 0.0038], [2400, 0.0045]];

// A move out of book may stand this badly and still be called Book: enough for
// the pawn a gambit invests, not for a named line that simply loses.
const BOOK_MIN_CP = -150;

// Great, for the best move or one within a hair of it, when the position after
// it is playable. Either the opponent's last move handed over a lot (`slip`), or
// it handed over something and only this takes it, or it is the only good move.
const GREAT = { near: 0.01, stand: 0.42, slip: 0.20, some: 0.10, ahead: 0.10, only: 0.30, already: 0.90 };
// Brilliant: a piece is really on offer, and giving it up costs next to nothing.
const BRILLIANT = { offer: 2, slip: 0.02, stand: 0.42, winning: 0.98 };
// Miss: a chance let go, without wrecking the position. chess.com's two halves:
// the opponent's last move gave a chance and at least `part` of it goes back, or
// there was material to win, however long it had been there, and it stays there.
// A missed checkmate counts up to `matein` moves.
const MISS = { loss: 0.08, gain: 0.09, part: 0.4, from: 0.35, stand: 0.25, matein: 3 };
const PASSED = { win: 1, loss: 0.10, from: 0.55, stand: 0.40 };
// Tricky: the opponent has one good answer; any other is at least an Inaccuracy.
// A piece given up has to buy something: it may cost this much of its value.
const TRICKY = { gap: 0.05, price: 0.7, stand: 0.15 };

const MATE_CP = 3000;
const isMate = (line) => !!line && line.mate !== null && line.mate !== undefined;
const uciOf = (m) => m.from + m.to + (m.promotion || "");

/** A UCI score line in centipawns; checkmate counts as far outside the normal range. */
export function lineToCp(line) {
  if (!line) return 0;
  if (isMate(line)) return (line.mate > 0 ? 1 : -1) * (MATE_CP + Math.max(0, 100 - Math.abs(line.mate)));
  return line.cp ?? 0;
}

function slope(rating) {
  const r = Math.max(SLOPE[0][0], Math.min(SLOPE.at(-1)[0], rating || DEFAULT_RATING));
  const k = SLOPE.findIndex(([at]) => r <= at);
  if (k <= 0) return SLOPE[0][1];
  const [r0, s0] = SLOPE[k - 1], [r1, s1] = SLOPE[k];
  return s0 + ((s1 - s0) * (r - r0)) / (r1 - r0);
}

/** Expected points, 0 to 1, for a side `cp` centipawns up at this rating. */
export function expected(cp, rating) {
  return 1 / (1 + Math.exp(-slope(rating) * cp));
}

/** Winning chances in percent for the graph and the wording, on lichess's published curve. */
export function winPct(cp) {
  const c = Math.max(-1500, Math.min(1500, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * c)) - 1);
}

/** Format a UCI score (side-to-move perspective) as a White-perspective string. */
export function fmtEval(line, whiteToMove) {
  if (!line) return "·";
  const s = whiteToMove ? 1 : -1;
  if (isMate(line)) {
    const m = line.mate * s;
    return (m > 0 ? "M" : "-M") + Math.abs(m);
  }
  const v = ((line.cp ?? 0) * s) / 100;
  return (v > 0 ? "+" : "") + v.toFixed(2);
}

/**
 * The piece a move offers, as { type, square, net }, or null. `net` is what the
 * opponent comes out ahead by taking it, after what the move itself captured.
 */
export function offer(fenAfter, move) {
  const took = move.captured ? VALUE[move.captured] : 0;
  const left = loose(fenAfter, move.color).filter((p) => p.type !== "p").map((p) => ({ ...p, net: p.net - took }));
  return left.sort((a, b) => b.net - a.net)[0] || null;
}

/** Does the side that just moved threaten checkmate on its next move? */
export function threatensMate(fenAfter) {
  const f = passTurn(fenAfter);
  if (!f) return false;
  const c = new Chess(f);
  return c.moves().some((m) => m.endsWith("#"));
}

/** What sort of trouble a move makes: "sacrifice", "mate", "fork" or null. */
function trouble(fenBefore, move, fenAfter) {
  const o = move.piece === "k" ? null : offer(fenAfter, move);
  if (o && o.net >= BRILLIANT.offer) return "sacrifice";
  if (threatensMate(fenAfter)) return "mate";
  if (tactics(fenBefore, move).fork) return "fork";
  return null;
}

function isTricky(fenBefore, move, fenAfter, before, after, rating, recapture) {
  if (recapture) return null;
  const [reply, other] = after.lines;
  if (!reply || !other) return null;
  // A hard spot: one answer holds, and the next best gives something away.
  if (expected(lineToCp(reply), rating) - expected(lineToCp(other), rating) < TRICKY.gap) return null;
  if (expected(-lineToCp(reply), rating) < TRICKY.stand) return null;
  const kind = trouble(fenBefore, move, fenAfter);
  if (!kind) return null;
  if (kind === "sacrifice" && lineToCp(before.lines[0]) + lineToCp(reply) > 100 * TRICKY.price * offer(fenAfter, move).net) return null;
  const c = new Chess(fenBefore);
  // Stepping back out of an attack is a retreat, whatever it leaves behind.
  if (kind !== "mate" && c.attackers(move.from, c.turn() === "w" ? "b" : "w").length && !move.captured) {
    const back = move.color === "w" ? +move.to[1] < +move.from[1] : +move.to[1] > +move.from[1];
    if (back) return null;
  }
  const top = before.bestMove;
  const best = c.move({ from: top.slice(0, 2), to: top.slice(2, 4), promotion: top[4] });
  return trouble(fenBefore, best, c.fen()) === kind ? null : kind;
}

/**
 * @param before    search result before the move (scores for the side moving)
 * @param after     search result after the move (scores for the opponent)
 * @param fenBefore the position before the move
 * @param san       the move played
 * @param ply       0-based index of the move in the game
 * @param more      { rating, prev, last }: the mover's rating, the search result
 *                  before the opponent's last move, and that move
 *
 * Returns the type as `cat`, expected points lost x100 as `loss`, and the facts
 * the coach talks about: `opening`, `offered`, `trick`, `slip` and `kept` (a Miss
 * after the opponent's slip, and the share of it kept), and scores for the mover
 * before the opponent's last move (`cpWas`), with the best move (`cpBest`), after
 * the move played (`cpAfter`) and with the next best one (`cpNext`).
 */
export function classify(before, after, fenBefore, san, ply, more = {}) {
  const { rating, prev, last } = more;
  const chess = new Chess(fenBefore);
  const legalMoves = chess.moves().length;
  const inCheck = chess.isCheck();
  let move = null;
  try { move = chess.move(san); } catch { /* illegal or unreadable */ }
  if (!move) return { cat: "none", loss: 0, opening: null };
  const fenAfter = chess.fen();

  // The name of the position this move reaches, whatever the type turns out to be.
  const opening = lookupOpening(fenAfter);
  if (chess.isCheckmate()) return { cat: "mate", loss: 0, move, opening };

  const bestLine = before.lines[0];
  if (!bestLine) return { cat: "none", loss: 0, move, opening };
  const isEngineBest = before.bestMove === uciOf(move);
  const afterLine = after.lines[0];

  // The scores before and after come from two searches and differ a little even
  // for the engine's own move, which loses nothing by definition.
  const cpBest = lineToCp(bestLine);
  const cpAfter = afterLine ? -lineToCp(afterLine) : 0;
  // The best move other than this one. A search cut short can list the same move
  // twice; then nothing is known about the others and nothing is claimed.
  const nextLine = before.lines.find((l) => l.pv[0] !== uciOf(move));
  const cpNext = nextLine ? lineToCp(nextLine) : null;
  const wBest = expected(cpBest, rating);
  const wAfter = isEngineBest ? wBest : expected(cpAfter, rating);
  const wNext = cpNext === null ? wBest : expected(cpNext, rating);
  const lost = Math.max(0, wBest - wAfter);
  // How far the opponent's last move raised the mover's chances.
  const gain = prev && prev.lines[0] ? wBest - expected(-lineToCp(prev.lines[0]), rating) : 0;
  const wWas = wBest - gain;

  const cpWas = prev && prev.lines[0] ? -lineToCp(prev.lines[0]) : null;
  const res = (cat, extra) => ({ cat, loss: lost * 100, move, cpWas, cpBest, cpAfter, cpNext, isEngineBest, opening, ...extra });
  if (legalMoves === 1) return { ...res("forced"), loss: 0 };

  // Book: a named position, reached without leaving theory on the way.
  // A gambit is book although it gives up a pawn.
  if (opening && (ply === 0 || lookupOpening(fenBefore)) && cpAfter > BOOK_MIN_CP) return res("book");

  const recapture = !!(last && last.captured && move.captured && last.to === move.to);
  const mateBefore = isMate(bestLine) && bestLine.mate > 0 ? bestLine.mate : 0;
  const mateAfter = isMate(afterLine) && afterLine.mate < 0 ? -afterLine.mate : 0;

  if (mateBefore && !isEngineBest) {
    // Checkmate next move, passed over for something slower, is always a Miss.
    if (mateBefore === 1 && mateAfter !== 1) return res("miss");
    // A quicker checkmate than the engine found beats its move, so that one is Best.
    if (mateAfter) return res(mateAfter < mateBefore ? "best" : "excellent");
    if (mateBefore <= MISS.matein) return res("miss");
  }

  // A checkmate let slip is never as good as the best move, however won it stays.
  const slipped = mateBefore && !isEngineBest;
  if (!slipped && (isEngineBest || lost <= BRILLIANT.slip) && !inCheck && !move.promotion && move.piece !== "k") {
    const offered = offer(fenAfter, move);
    if (offered && offered.net >= BRILLIANT.offer && wAfter >= BRILLIANT.stand && wNext < BRILLIANT.winning) return res("brilliant", { offered });
  }
  if (isEngineBest || lost <= GREAT.near) {
    const ahead = wBest - wNext, plain = !recapture && !move.promotion;
    if (plain && wAfter >= GREAT.stand && wWas <= GREAT.already && (
      (gain >= GREAT.slip && !inCheck) ||
      (gain >= GREAT.some && ahead >= GREAT.ahead) ||
      (ahead >= GREAT.only && !move.captured && !inCheck))) return res("great");
  }
  // Best is the one best move. Anything close to it, however close, is Excellent.
  if (isEngineBest) return res("best");

  if (lost > EXCELLENT && lost < INACCURACY) {
    const trick = isTricky(fenBefore, move, fenAfter, before, after, rating, recapture);
    if (trick) return res("tricky", { trick, offered: trick === "sacrifice" ? offer(fenAfter, move) : null });
  }
  if (gain >= MISS.gain && lost >= Math.max(MISS.loss, MISS.part * gain) && wBest >= MISS.from && wAfter >= MISS.stand)
    return res("miss", { slip: true, kept: 1 - lost / gain });
  if (lost >= PASSED.loss && wBest >= PASSED.from && wAfter >= PASSED.stand
    && sureGain(fenBefore, bestLine.pv, move.color, cpBest - cpAfter) - (move.captured ? VALUE[move.captured] : 0) >= PASSED.win) return res("miss");
  if (lost < EXCELLENT) return res("excellent");
  if (lost < GOOD) return res("good");
  if (lost < INACCURACY) return res("inaccuracy");
  return res(lost < MISTAKE ? "mistake" : "blunder");
}
