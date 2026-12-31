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
import { NAME, VALUE, play, pieces, playLine, exchange, loose, lineGain, forcedGain, sureGain, tactics } from "./facts.js";

export { NAME, VALUE, playLine, passTurn, exchange, loose, lineGain, forcedGain, tactics } from "./facts.js";

const BAD = new Set(["inaccuracy", "mistake", "miss", "blunder"]);
export const isBad = (cat) => BAD.has(cat);

const other = (c) => (c === "w" ? "b" : "w");
const side = (c) => (c === "w" ? "White" : "Black");
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const list = (a) => (a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a.at(-1));
const isMate = (line) => line && line.mate !== null && line.mate !== undefined;
const points = (n) => (n === 1 ? "a pawn" : `${n} points of material`);

const at = (p) => `${NAME[p.type]} on ${p.square}`;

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
  // Nothing is won if they can take as much back somewhere else.
  const back = m.captured && !t.check ? (loose(chess.fen(), us)[0] || { net: 0 }).net : 0;
  if (m.captured && gain >= 1 && net >= 1 && net - back >= 1) return r("win",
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
    const held = danger.find((p) => p.square !== m.from && !still.has(p.square) && chess.get(p.square)?.type === p.type);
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
  const cp = lineToCp(line) * (whiteToMove ? 1 : -1), n = level(cp);
  if (n === 3) return "About level";
  const who = n > 3 ? "White" : "Black";
  return `${who} is ${["", "a little better", "better", "winning"][Math.abs(n - 3)]}`;
}

/** 0 losing, 3 level, 6 winning. Every word about who stands better uses this. */
function level(cp) {
  const lead = winPct(cp) - 50, n = [6, 16, 32].filter((x) => Math.abs(lead) >= x).length;
  return 3 + Math.sign(lead) * n;
}
const inWords = (cp) => ["losing", "worse", "a little worse", "level", "a little better", "better", "winning"][level(cp)];

export const THEMES = {
  hung: { name: "Leaving a piece where it can be taken", tip: "Before you let go of a piece, look at what can take it on its new square." },
  unguarded: { name: "Moving a defender away", tip: "Before you move a piece, check what it was protecting." },
  ignored: { name: "Missing a piece already in danger", tip: "After every move they make, ask what it attacks." },
  fork: { name: "Walking into a double attack", tip: "Watch for squares where one of their pieces could hit two of yours." },
  mated: { name: "Letting them checkmate", tip: "Check their checks first, before you plan anything else." },
  missedMate: { name: "Missing a checkmate", tip: "When their king is exposed, look at every check." },
  missedChance: { name: "Letting a mistake of theirs go", tip: "When their move surprises you, stop and ask what it stopped protecting." },
  missedWin: { name: "Missing a chance to win material", tip: "Look at checks, then captures, before anything else." },
  tactic: { name: "Losing material by force", tip: "Play their best reply in your head before you move." },
  position: { name: "Small positional slips", tip: "When nothing is forced, improve your worst-placed piece." },
};

const TITLES = {
  brilliant: "is brilliant", great: "is a great move", tricky: "is a tricky move", best: "is the best move",
  excellent: "is excellent", good: "is a good move", book: "is a book move", forced: "was the only legal move",
  inaccuracy: "is an inaccuracy", mistake: "is a mistake", miss: "is a miss", blunder: "is a blunder",
};

/** What the button that plays the punishing line shows. */
const SHOWS = { hung: "Show the lost piece", unguarded: "Show the lost piece", ignored: "Show the lost piece",
  fork: "Show the fork", mated: "Show the checkmate" };

// Far-off checkmates are the engine's business; the count would mean nothing.
const forcedMate = (n) => (n > 5 ? "a long forced checkmate" : `a forced checkmate in ${n} moves`);
/** How much a line wins. Which pawns go in a long line is anyone's guess, so only one pawn is counted. */
const winnings = (n) => (n === 1 ? "a pawn" : "material");

/** Why a bad move is bad: { theme, text, line } where `line` can be stepped through. */
function whyBad(g, fen, you, them) {
  const us = g.move.color, foe = other(us);
  const fenAfter = g.move.after || playLine(fen, [g.move.from + g.move.to + (g.move.promotion || "")])[0].fen;
  const reply = g.after.lines[0], best = g.before.lines[0];
  const line = reply ? { fen: fenAfter, pv: reply.pv } : null;
  const your = you ? "your" : `${side(us)}'s`;

  if (reply && isMate(reply) && reply.mate > 0) return { theme: "mated", line,
    text: reply.mate === 1 ? `It lets ${them} checkmate on the next move.` : `It gives ${them} ${forcedMate(reply.mate)}.` };
  if (isMate(best) && best.mate > 0) return { theme: "missedMate", line: null,
    text: best.mate === 1 ? "There was a checkmate in one here." : `There was ${forcedMate(best.mate)} here.` };

  // What they win back is counted against what this move took on the way in.
  const took = g.move.captured ? VALUE[g.move.captured] : 0;
  const gross = reply ? lineGain(fenAfter, reply.pv, foe) : 0;
  const swing = g.cpBest - g.cpAfter;
  const loss = Math.max(gross, reply ? forcedGain(fenAfter, reply.pv, foe) : 0) - took;
  const could = best ? sureGain(fen, best.pv, us, swing) : 0;
  if (reply && loss >= 1) {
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
    const sure = sureGain(fenAfter, reply.pv, foe, swing) - took;
    if (sure >= 1) return { theme: "tactic", line, text: `${cap(them)} can play ${r.san} and win ${winnings(sure)}.` };
  }
  // Only the reason if the move left the mover standing; a move that also loses
  // the game is not explained by the pawn it missed.
  if (could - took >= 1 && winPct(g.cpAfter) >= 40) return { theme: "missedWin", line, text: `There was a way to win ${winnings(could - took)} here.` };

  const was = standing(best, us === "w"), now = standing(reply, foe === "w", reply ? null : "draw");
  const small = (t) => (/^(White|Black)/.test(t) ? t : t[0].toLowerCase() + t.slice(1));
  const [answer] = reply ? playLine(fenAfter, reply.pv, 1) : [];
  const text = (answer ? `${cap(them === "you" ? "your" : them + "'s")} best answer is ${answer.san}. ` : "") + (was && now && was !== now
    ? `Before this move: ${small(was)}. After it: ${small(now)}.` : "It gives away a little ground.");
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

const COSTLY = new Set(["hung", "unguarded", "ignored", "fork", "mated", "tactic"]);

/** A Miss: a chance went by. If the move also loses something, that is said too. */
function whyMissed(g, fen, you, them) {
  const us = g.move.color, best = g.before.lines[0], reply = g.after.lines[0];
  const line = reply ? { fen: g.move.after, pv: reply.pv } : null;
  if (isMate(best) && best.mate > 0) return { theme: "missedMate", line: null,
    text: best.mate === 1 ? "There was a checkmate in one here." : `There was ${forcedMate(best.mate)} here.` };
  const took = g.move.captured ? VALUE[g.move.captured] : 0;
  const could = sureGain(fen, best.pv, us, g.cpBest - g.cpAfter) - took;
  const slip = `${cap(them === "you" ? "your" : them + "'s")} last move gave ${you ? "you" : side(us)} a chance`;
  const bad = whyBad(g, fen, you, them), also = COSTLY.has(bad.theme) ? ` ${bad.text}` : "";
  if (could >= 1) return { theme: "missedWin", line, text: `${g.slip ? slip : "There was a way"} to win ${winnings(could)}${g.slip ? "" : " here"}, and this lets it go.${also}` };
  const text = `${slip}, and this lets ${g.kept > 0.25 ? "a good part of it" : "it"} go.`;
  return { theme: "missedChance", line, text: also ? text + also : level(g.cpBest) > level(g.cpAfter)
    ? `${text} ${you ? "You" : side(us)} could have been ${inWords(g.cpBest)}, and ${you ? "you're" : "is"} ${inWords(g.cpAfter)} instead.`
    : text };
}

/** Why a Great move is one: the slip it uses, or that nothing else worked. */
function whyGreat(g, you, them) {
  const parts = [], who = you ? "You were" : `${side(g.move.color)} was`;
  if (g.cpWas !== null && level(g.cpAfter) > level(g.cpWas) + 1)
    parts.push(`${who} ${inWords(g.cpWas)}, and ${them === "you" ? "your" : them + "'s"} last move gave a way to be ${inWords(g.cpAfter)}.`);
  const ahead = g.cpNext === null ? 0 : winPct(g.cpAfter) - winPct(g.cpNext);
  if (ahead >= 25) parts.push("Every other move is much worse.");
  else if (ahead >= 10) parts.push("Every other move is clearly worse.");
  else if (!parts.length) parts.push(`It makes the most of ${them === "you" ? "your" : them + "'s"} last move.`);
  return parts.join(" ");
}

/** What happens when an offered piece is taken, if the engine would take it. */
function ifTaken(g, them) {
  const reply = g.after.lines[0];
  if (!reply || !g.offered || reply.pv[0].slice(2, 4) !== g.offered.square) return "";
  const [take, answer] = playLine(g.move.after, reply.pv, 2);
  return take && take.captured && answer ? ` After ${take.san}, ${them === "you" ? "they have" : "you have"} ${answer.san}.` : "";
}

/**
 * The coach's comment on a graded move.
 * `me` is the colour the reader plays; `last` is the move before this one.
 * A bad move of the reader's never gives the answer away, so that
 * "Retry" is still worth pressing.
 */
export function comment(g, fen, me, last) {
  const m = g.move;
  if (!m) return null;
  const you = m.color === me;
  const them = you ? side(other(m.color)) : "you";
  const who = you ? g.san : `${side(m.color)}'s ${g.san}`;
  if (g.cat === "mate") return { title: "Checkmate", text: you ? "That's the game. Well played." : `${side(m.color)} wins. Let's look at where it turned.`, theme: null };
  // Best covers moves the engine can hardly tell from its own; only its own is "the" best.
  const title = `${who} ${g.cat === "best" && !g.isEngineBest ? "is among the best moves" : TITLES[g.cat] || "played"}`;
  const uci = m.from + m.to + (m.promotion || "");

  if (isBad(g.cat)) {
    const why = g.cat === "miss" ? whyMissed(g, fen, you, them) : whyBad(g, fen, you, them);
    return { title, bad: true, show: why.line ? SHOWS[why.theme] || "See why" : null, ...why };
  }
  const pv = [uci, ...((g.after.lines[0] || {}).pv || [])];
  const it = idea(fen, uci, g.fromBook ? null : pv, last);
  let text = it && it.does ? `It ${it.does}.` : "";
  const has = them === "you" ? "You have" : `${them} has`;
  if (g.cat === "brilliant") {
    const clear = g.isEngineBest && g.cpNext !== null && winPct(g.cpBest) - winPct(g.cpNext) >= 5;
    text = `It leaves the ${at(g.offered)} for ${them} to take, and ${clear ? "it's still the best move" : "it works"}.${ifTaken(g, them)}`;
  } else if (g.cat === "great") text = `${text} ${whyGreat(g, you, them)}`;
  else if (g.cat === "tricky") {
    const what = { sacrifice: g.offered && `It offers the ${at(g.offered)}.`, mate: "It threatens checkmate.", fork: text }[g.trick];
    text = `${what || text} ${has} one good answer, and anything else is worse. It isn't the engine's first choice.`;
  } else if (g.cat === "forced") text = "There was no choice here.";
  else if (g.cat === "good") text = `${text} The engine slightly prefers another move.`;
  else if (!text) text = { book: "Players have used this for years.", excellent: "It's nearly as good as the best move." }[g.cat] || "It gives nothing away.";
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
 * Accuracy of one side, 0 to 100. chess.com keeps its formula private. This one
 * was fitted to the accuracy scores its public API gives for reviewed games;
 * README.md says how close it gets. Half of it is the plain average over the
 * moves and half the harmonic one, which lets a few terrible moves count.
 */
const ACC = { slope: 0.004, decay: 8.6, floor: 17 };
export function accuracy(grades, color) {
  const mine = grades.filter((g) => g && g.move && g.move.color === color && !g.provisional);
  if (!mine.length) return null;
  const chance = (cp) => 1 / (1 + Math.exp(-ACC.slope * cp));
  const each = mine.map((g) => (g.isEngineBest || g.cpBest === undefined ? 100
    : 100 * Math.exp(-ACC.decay * Math.max(0, chance(g.cpBest) - chance(g.cpAfter)))));
  const mean = each.reduce((s, v) => s + v, 0) / each.length;
  const harmonic = each.length / each.reduce((s, v) => s + 1 / Math.max(ACC.floor, v), 0);
  return Math.round((mean + harmonic) / 2);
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
  bad.sort((a, b) => b.g.loss - a.g.loss);
  return { worst: bad[0], moments: bad.slice(0, 5).sort((a, b) => a.ply - b.ply), themes, total: bad.length };
}

/** How many moves of each type each side played, in chess.com's order. */
export function counts(grades) {
  const order = ["brilliant", "great", "tricky", "book", "best", "excellent", "good", "forced", "inaccuracy", "mistake", "miss", "blunder"];
  const n = {};
  for (const g of grades) {
    if (!g || !g.move || g.provisional) continue;
    // A checkmating move is the best move there is; it needs no row of its own.
    const cat = g.cat === "mate" ? "best" : g.cat;
    (n[cat] = n[cat] || { w: 0, b: 0 })[g.move.color]++;
  }
  return order.filter((c) => n[c]).map((cat) => ({ cat, ...n[cat] }));
}

const KEY = new Set(["brilliant", "great", "tricky", "miss", "mistake", "blunder"]);
/** The moves worth stopping at: the last book move, then whatever changed the game. */
export function keyMoves(grades) {
  let book = -1;
  grades.forEach((g, i) => { if (g && g.cat === "book" && i === book + 1) book = i; });
  return grades.map((_, i) => i).filter((i) => i === book || (grades[i] && KEY.has(grades[i].cat)));
}

/**
 * A sentence or two on how the game went for `me`, from the winning chances
 * after every move. `name(i)` writes move number i.
 */
export function story(grades, me, name) {
  if (grades.length < 10 || grades.some((g) => !g || !g.move)) return "";
  const w = grades.map((g) => {
    const mover = g.cat === "mate" ? 100 : winPct(g.cpAfter);
    return g.move.color === me ? mover : 100 - mover;
  });
  const end = w.at(-1), high = Math.max(...w), low = Math.min(...w);
  // The move after which `holds` was true for the rest of the game.
  const from = (holds) => name(w.findLastIndex((v) => !holds(v)) + 1);

  if (end >= 75) {
    if (low < 25) return `You were losing, and turned it around. You were ahead for good after ${from((v) => v > 50)}.`;
    if (low >= 40) return `You were never in trouble, and took over after ${from((v) => v >= 65)}.`;
    return `It went back and forth. You were ahead for good after ${from((v) => v > 50)}.`;
  }
  if (end <= 25) {
    if (high > 75) return `You were winning, and it slipped away. You were behind for good after ${from((v) => v < 50)}.`;
    if (high <= 60) return `You fell behind after ${from((v) => v <= 35)} and didn't get back into it.`;
    return `It went back and forth. You were behind for good after ${from((v) => v < 50)}.`;
  }
  if (high > 75) return "You had a winning position at one point, but the last position is still open.";
  if (low < 25) return "You were losing at one point, and got back into it.";
  return high <= 65 && low >= 35 ? "It stayed close from start to finish." : "Neither side ever got to a winning position.";
}

/** "Nxe5+" as a person would say it, for reading aloud. */
export function speakable(text) {
  const P = { N: "knight", B: "bishop", R: "rook", Q: "queen", K: "king" };
  return text
    .replace(/O-O-O/g, "castles queenside").replace(/O-O/g, "castles")
    .replace(/\b([NBRQK])?([a-h]?[1-8]?)(x)?([a-h])([1-8])(?:=([NBRQ]))?([+#])?/g, (_, p, d, x, f, r, q, c) =>
      [P[p], d, x && "takes", f.toUpperCase(), r, q && `and becomes a ${P[q]}`, c === "+" ? "check" : c === "#" ? "checkmate" : ""].filter(Boolean).join(" "));
}
