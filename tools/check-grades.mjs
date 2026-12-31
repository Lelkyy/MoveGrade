// Checks every move type on positions made for it, with scores written by hand.
//   node tools/check-grades.mjs     non-zero exit on failure

import { Chess } from "../lib/chess.js";
import { classify, expected, CATEGORIES } from "../overlay/classify.js";
import { comment, accuracy, counts, keyMoves, story } from "../overlay/coach.js";
import { QUALITY } from "../overlay/icons.js";

let failed = 0;
const ok = (name, cond, got) => { console.log(`  ${cond ? "ok  " : "FAIL"}  ${name}${cond ? "" : "\n        got: " + JSON.stringify(got)}`); if (!cond) failed++; };
const line = ([pv, cp, mate = null]) => ({ pv: pv.split(" "), cp: mate === null ? cp : null, mate });
/** Engine result: res(["e2e4 e7e5", 30], ["d2d4", 25]) */
const res = (...lines) => ({ bestMove: lines[0][0].split(" ")[0], lines: lines.map(line), depth: 20, ms: 2000 });
const none = { bestMove: null, lines: [], depth: 0, ms: 2000, terminal: true };
/** was: the mover's score before the opponent's last move. */
const grade = (fen, san, before, after, { rating = 1200, was, last } = {}) =>
  classify(before, after, fen, san, 40, { rating, last, prev: was === undefined ? null : res(["a1a1", -was]) });
const is = (name, want, g) => ok(`${want}: ${name}`, g.cat === want, { cat: g.cat, loss: g.loss });

console.log("expected points:");
ok("level is a half", expected(0, 1200) === 0.5);
ok("two pawns up means more to a stronger player", expected(200, 400) < expected(200, 1200) && expected(200, 1200) < expected(200, 2200));
ok("ratings outside the table are held at its ends", expected(200, 100) === expected(200, 400) && expected(200, 3200) === expected(200, 2400));

// Quiet middlegame, White to move, out of book.
const Q = "r2q1rk1/pp2bppp/2n1bn2/3p4/3N4/2N1B3/PPP1BPPP/R2Q1RK1 w - - 0 11";
console.log("by points lost (rating 1500, where 100 centipawns from level is 0.094):");
const from = (after, best = 0) => grade(Q, "h3", res(["d4e6", best], ["f2f4", best - 5]), res(["a7a6", -after]), { rating: 1500 });
is("the engine's own move", "best", grade(Q, "Nxe6", res(["d4e6 f7e6", 20], ["f2f4", 15]), res(["f7e6", -20]), { rating: 1500 }));
is("less than 0.01 lost", "excellent", from(-8));
is("nothing lost, but not the engine's move", "excellent", from(0));
is("scored a touch above the engine's move", "excellent", from(6));
is("0.015 lost", "excellent", from(-16));
is("0.03 lost", "good", from(-32));
is("0.05 lost", "inaccuracy", from(-53));
is("0.07 lost", "inaccuracy", from(-75));
is("0.15 lost", "mistake", from(-165));
is("0.21 lost", "mistake", from(-236));
is("0.30 lost", "blunder", from(-370));

console.log("the special ones:");
// White takes a knight Black just left hanging.
const HUNG = "r2q1rk1/pp2bppp/4b3/3p2n1/8/2N1B3/PPP1BPPP/R2Q1RK1 w - - 0 12";
is("a slip punished", "great", grade(HUNG, "Bxg5", res(["e3g5 e7g5", 420], ["f2f4", 250]), res(["e7g5", -420]), { was: 20 }));
is("the same capture as a plain recapture", "best", grade(HUNG, "Bxg5", res(["e3g5 e7g5", 420], ["f2f4", 250]), res(["e7g5", -420]), { was: 20, last: { captured: "b", to: "g5" } }));
is("still lost afterwards", "best", grade(HUNG, "Bxg5", res(["e3g5 e7g5", -300], ["f2f4", -900]), res(["e7g5", 300]), { was: -900 }));
is("best, but others are as good and nobody slipped", "best", grade(HUNG, "Bxg5", res(["e3g5 e7g5", 120], ["f2f4", 110]), res(["e7g5", -120]), { was: 115 }));
is("a second line that only repeats the first proves nothing", "best", grade(Q, "f4", res(["f2f4", 30], ["f2f4", 28]), res(["a7a6", -30]), { was: 28 }));
is("the only good move", "great", grade(Q, "f4", res(["f2f4", 30], ["h2h3", -400]), res(["a7a6", -30]), { was: 28 }));

// Greek gift: Bxh7+ gives a bishop for a pawn.
const GIFT = "rnbq1rk1/pppn1ppp/4p3/3pP3/1b1P4/2NB1N2/PPP2PPP/R1BQK2R w KQ - 0 8";
const taken = res(["g8h7 f3g5 h7g8 d1h5", -260], ["g8h8", -420]);
is("a piece on offer", "brilliant", grade(GIFT, "Bxh7+", res(["d3h7 g8h7 f3g5", 260], ["e1g1", 60]), taken));
is("a piece on offer when a quiet move is as good", "brilliant", grade(GIFT, "Bxh7+", res(["d3h7 g8h7 f3g5", 260], ["e1g1", 255]), taken));
is("a piece on offer, a hair behind the best move", "brilliant", grade(GIFT, "Bxh7+", res(["e1g1", 275], ["d3h7 g8h7 f3g5", 260]), taken));
is("the same offer when everything wins", "best", grade(GIFT, "Bxh7+", res(["d3h7 g8h7 f3g5", 2400], ["e1g1", 1900]), res(["g8h7 f3g5", -2400])));
is("an offer that leaves you worse", "best", grade(GIFT, "Bxh7+", res(["d3h7 g8h7 f3g5", -200], ["e1g1", -320]), res(["g8h7 f3g5", 200])));
is("a sound try with one good answer", "tricky", grade(GIFT, "Bxh7+", res(["e1g1", 60], ["a2a3", 40]), res(["g8h7 f3g5", 10], ["g8h8", -200])));
is("the same try when any answer does", "inaccuracy", grade(GIFT, "Bxh7+", res(["e1g1", 60], ["a2a3", 40]), res(["g8h7 f3g5", 10], ["g8h8", 5])));

is("a chance given back", "miss", grade(HUNG, "h3", res(["e3g5 e7g5", 420], ["f2f4", 250]), res(["g5e4", -10]), { was: 20 }));
is("the same loss with no slip before it", "blunder", grade(HUNG, "h3", res(["e3g5 e7g5", 420], ["f2f4", 250]), res(["g5e4", -10]), { was: 420 }));
is("half a chance given back", "miss", grade(HUNG, "h3", res(["e3g5 e7g5", 420], ["f2f4", 250]), res(["g5e4", -190]), { was: 20 }));
is("a little of a chance given back", "good", grade(HUNG, "h3", res(["e3g5 e7g5", 420], ["f2f4", 400]), res(["g5e4", -370]), { was: 20 }));
is("a way back into the game passed over", "miss", grade(HUNG, "h3", res(["e3g5 e7g5", -40], ["f2f4", -200]), res(["g5e4", 220]), { was: -230 }));
// A rook on d8 nobody protects, there for the taking since before the last move.
const FREE = "3r3k/6pp/8/6B1/8/8/5PPP/6K1 w - - 0 30";
const FREED = res(["g5d8 h8g8 d8a5", 520], ["h2h3", 10]);
is("a piece left standing, however long it was there", "miss", grade(FREE, "h3", FREED, res(["h7h6", -10]), { was: 520 }));
is("the same loss when nothing could be won", "blunder", grade(Q, "h3", res(["d4e6 f7e6", 420], ["f2f4", 250]), res(["a7a6", -10]), { was: 420 }));
is("a chance given back and the game with it", "blunder", grade(HUNG, "h3", res(["e3g5 e7g5", 420], ["f2f4", 250]), res(["g5h3", 900]), { was: 20 }));
const M1 = "6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1";
is("checkmate in one passed over", "miss", grade(M1, "h3", res(["a1a8", 0, 1], ["h2h3", 600]), res(["h7h6", -600])));
is("checkmate in seven let slip, still winning", "excellent", grade(M1, "h3", res(["a1a7", 0, 7], ["h2h3", 1800]), res(["h7h6", -1800])));
is("a quicker checkmate than the engine found", "best", grade(M1, "h3", res(["a1a7", 0, 5], ["h2h3", 0, 6]), res(["h7h6", 0, -3])));
is("a slower checkmate", "excellent", grade(M1, "h3", res(["a1a7", 0, 3], ["h2h3", 0, 5]), res(["h7h6", 0, -5])));
is("checkmate", "mate", grade(M1, "Ra8#", res(["a1a8", 0, 1]), none));
is("one legal move", "forced", grade("k7/8/8/8/8/8/6q1/7K w - - 0 1", "Kxg2", res(["h1g2", 0]), res(["a8a7", 0])));

console.log("the coach on them:");
const say = (fen, san, before, after, more) => { const g = Object.assign(grade(fen, san, before, after, more), { before, after, san }); return comment(g, fen, "w", null); };
let c = say(GIFT, "Bxh7+", res(["d3h7 g8h7 f3g5", 260], ["e1g1", 60]), taken);
ok("Brilliant names the piece and the follow-up", /bishop on h7 for Black to take/.test(c.text) && /After Kxh7, you have Ng5\+/.test(c.text), c);
c = say(GIFT, "Bxh7+", res(["e1g1", 275], ["d3h7 g8h7 f3g5", 260]), taken);
ok("Brilliant doesn't claim to be the engine's choice when it isn't", /to take, and it works\./.test(c.text), c);
c = say(Q, "h3", res(["d4e6", 0], ["f2f4", -5]), res(["a7a6", 4]), { rating: 1500 });
ok("a move just behind the best is called excellent", c.title === "h3 is excellent", c);
c = say(GIFT, "Bxh7+", res(["e1g1", 60], ["a2a3", 40]), res(["g8h7 f3g5", 10], ["g8h8", -200]));
ok("Tricky says what it does and that an answer exists", /offers the bishop on h7/.test(c.text) && /one good answer/.test(c.text), c);
c = say(HUNG, "h3", res(["e3g5 e7g5 d1d5", 420], ["f2f4", 250]), res(["g5e4", -10]), { was: 20 });
ok("Miss says whose slip it was, not the answer", /Black's last move gave you a chance/.test(c.text) && !/Bxg5/.test(c.text + c.title), c);
c = say(HUNG, "h3", res(["e3g5 e7g5", 420], ["f2f4", 250]), res(["g5e4", -190]), { was: 20 });
ok("a Miss that keeps some of the chance says so", /lets a good part of it go/.test(c.text), c);
c = say(FREE, "h3", FREED, res(["h7h6", -10]), { was: 520 });
ok("a Miss with no slip before it doesn't blame the last move", /^There was a way to win material here/.test(c.text) && !/last move/.test(c.text), c);
c = say(HUNG, "Ne4", res(["e3g5 e7g5", 420], ["f2f4", 250]), res(["d5e4 c2c3 d8c7", 20]), { was: 20 });
ok("a Miss that also loses something says both", c.theme.startsWith("missed") && /gave you a chance/.test(c.text) && /Black can/.test(c.text), c);
c = say(HUNG, "Bxg5", res(["e3g5 e7g5", 420], ["f2f4", 250]), res(["e7g5", -420]), { was: 20 });
ok("Great says how the game turned", /You were level/.test(c.text), c);

console.log("the review:");
const g = (color, cat, cpBest, cpAfter) => ({ move: { color }, cat, cpBest, cpAfter, isEngineBest: cat === "best", loss: 0 });
const game = [...Array(12)].map((_, i) => g(i % 2 ? "b" : "w", "best", 0, 0));
ok("perfect play is 100", accuracy(game, "w") === 100, accuracy(game, "w"));
const slip = [...game]; slip[4] = g("w", "blunder", 0, -600);
ok("one blunder costs its side only", accuracy(slip, "w") < 80 && accuracy(slip, "b") === 100, [accuracy(slip, "w"), accuracy(slip, "b")]);
ok("types counted per side", JSON.stringify(counts(slip)) === JSON.stringify([{ cat: "best", w: 5, b: 6 }, { cat: "blunder", w: 1, b: 0 }]), counts(slip));
const book = game.map((x, i) => (i < 3 ? { ...x, cat: "book" } : x)); book[7] = g("b", "miss", 300, 0);
ok("key moves: the last book move, then what changed", JSON.stringify(keyMoves(book)) === "[2,7]", keyMoves(book));
const lost = game.map((x, i) => (i < 5 ? x : { ...x, cpAfter: i % 2 ? 700 : -700 }));
ok("the story of a loss", /^You fell behind after move5/.test(story(lost, "w", (i) => "move" + i)), story(lost, "w", (i) => "move" + i));
ok("the same game from the other side", /took over after move5/.test(story(lost, "b", (i) => "move" + i)), story(lost, "b", (i) => "move" + i));

console.log("icons:");
ok("every type has one", Object.keys(CATEGORIES).filter((k) => k !== "none").every((k) => QUALITY[k]), Object.keys(CATEGORIES).filter((k) => !QUALITY[k]));
console.log(failed ? `\n${failed} failed` : "\nall checks passed");
process.exit(failed ? 1 : 0);
