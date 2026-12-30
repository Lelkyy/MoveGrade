// Checks the coach's words on positions whose answer is known.
//   node tools/check-coach.mjs     non-zero exit on failure
// Engine results are written by hand here, so this runs without Stockfish.

import { Chess } from "../lib/chess.js";
import { classify } from "../overlay/classify.js";
import { comment, hints, threat, tactics, exchange, loose, lineGain, passTurn, review, speakable, idea } from "../overlay/coach.js";

let failed = 0;
const ok = (name, cond, got) => { console.log(`  ${cond ? "ok  " : "FAIL"}  ${name}${cond ? "" : "\n        got: " + JSON.stringify(got)}`); if (!cond) failed++; };
const res = (cp, pv, mate = null, second) => ({ bestMove: pv[0], lines: [{ cp: mate === null ? cp : null, mate, pv }, ...(second ? [second] : [])], depth: 14, ms: 1000 });
const after = (sans, fen) => { const c = new Chess(fen); for (const s of sans) c.move(s); return c.fen(); };
const say = (sans, before, aft, me, fen) => {
  const f = after(sans.slice(0, -1), fen);
  const g = classify(before, aft, f, sans.at(-1), sans.length - 1);
  Object.assign(g, { before, after: aft, san: sans.at(-1) });
  return comment(g, f, me || new Chess(f).turn(), null);
};

console.log("reasons for bad moves:");
let c = say(["e4", "e5", "Qh5", "Nc6", "Qxe5+"], res(20, ["f1c4", "g7g6"]), res(850, ["c6e5", "d2d4", "e5c6"]));
ok("queen taken on the square it moved to", c.theme === "hung" && /queen on e5/.test(c.text), c);
ok("  the answer is not given away", !/Bc4/.test(c.text + c.title), c);
c = say(["f3", "e5", "g4"], res(-60, ["d2d4", "e5d4"]), res(0, ["d8h4"], 1));
ok("allows mate next move", c.theme === "mated" && /next move/.test(c.text), c);
c = say(["e4", "e5", "Bc4", "Nc6", "Qh5", "Nf6"], res(-30, ["g7g6", "h5f3"]), res(0, ["h5f7"], 1));
ok("scholar's mate allowed", c.theme === "mated", c);
c = say(["e4", "e5", "Bc4", "Nc6", "Qh5", "Nf6", "Nf3"], res(0, ["h5f7"], 1), res(0, ["f6h5", "f3g1"]));
ok("missed mate in one", c.theme === "missedMate", c);
const FORK = "r1bqkb1r/pppp1ppp/2n5/8/4n3/2N2N2/PPPP1PPP/R1BQKB1R w KQkq - 0 1";
c = say(["Bd3", "Nxc3"], res(0, ["d7d5", "d3e4", "d5e4", "c3e4"]), res(30, ["d2c3", "d7d5"]), "b", FORK);
ok("an even trade is not called a loss", !/ahead|take your/.test(c.text), c);
c = say(["e4", "e5", "Nf3", "Qg5"], res(-30, ["b8c6", "f1b5"]), res(600, ["f3g5", "h7h6", "g5f3"]));
ok("queen hung to a knight", c.theme === "hung" && /queen on g5/.test(c.text), c);
c = say(["e4", "e5", "Nf3", "Nc6", "Bb5", "Nd4", "Bc4", "Nxf3+", "Qxf3", "h6"], res(-50, ["d8f6", "f3f6"]), res(0, ["f3f7"], 1), "w");
ok("the opponent's blunder invites you to find it", /find it/.test(c.text) && /Black's h6/.test(c.title), c);

const ROYAL = "r3k3/5ppp/8/1N6/8/8/5PPP/4K2R b K - 0 1";
c = say(["h6"], res(0, ["e8d7", "b5c3"]), res(500, ["b5c7", "e8d7", "c7a8", "d7d6"]), "b", ROYAL);
ok("walking into a fork", c.theme === "fork" && /rook on a8/.test(c.text), c);
c = say(["Bc5+"], res(0, ["f8c5", "e3f1"]), res(0, ["e3f1", "c5e7"]), "b", "4kb2/8/8/4p3/8/4N3/8/6K1 b - - 0 1");
ok("a check is not said to protect anything", !/protects|danger/.test(c.text), c);
c = say(["e4", "e5", "Nf3", "Nc6", "Bb5", "a6", "Bxc6"], res(80, ["b5a4", "g8f6", "e1g1"]), res(20, ["d7c6", "d2d3", "f8d6", "b1d2"]), "w");
ok("a bishop traded for a knight was not left hanging", c.theme !== "hung", c);
console.log("tactics on the board:");
const royal = "r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1";
let t = tactics(royal, new Chess(royal).move("Nc7+"));
ok("knight fork of king and rook", t.fork?.length === 2, t);
const guarded = "r3k3/8/3b4/1N6/8/8/8/4K3 w - - 0 1";
t = tactics(guarded, new Chess(guarded).move("Nc7+"));
ok("no fork when the knight can be taken", !t.fork, t);
const pin = "4k3/8/2n5/8/8/8/8/4KB2 w - - 0 1";
t = tactics(pin, new Chess(pin).move("Bb5"));
ok("bishop pins knight to king", t.pin?.back.type === "k", t);
ok("defended pawn is not loose", loose(after(["e4", "e5", "Nf3", "Nc6"]), "b").length === 0, loose(after(["e4", "e5", "Nf3", "Nc6"]), "b"));
ok("undefended pawn is loose", loose(after(["e4", "e5", "Nf3"]), "b")[0]?.square === "e5", loose(after(["e4", "e5", "Nf3"]), "b"));
ok("half an exchange is not a gain", lineGain(after(["e4", "d5"]), ["e4d5", "d8d5"], "w") <= 0, lineGain(after(["e4", "d5"]), ["e4d5", "d8d5"], "w"));
const pinned = "4k3/4r3/8/8/4p3/8/4R3/4K3 w - - 0 1";
ok("exchange counts the defender", exchange(new Chess(pinned), "e4") === 0, exchange(new Chess(pinned), "e4"));

console.log("ideas and hints:");
ok("1.e4 takes the centre", idea(new Chess().fen(), "e2e4").key === "centre");
ok("Nf3 develops", idea(after(["e4", "e5"]), "g1f3", ["g1f3", "b8c6"]).key === "develop", idea(after(["e4", "e5"]), "g1f3", ["g1f3", "b8c6"]));
ok("castling", idea(after(["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5"]), "e1g1", ["e1g1", "g8f6"]).key === "castle");
const h = hints(after(["e4", "e5", "Nf3", "Nc6"]), res(40, ["f1b5", "a7a6"], null, { cp: 35, mate: null, pv: ["f1c4"] }));
ok("three steps, the move only in the last", h.length === 3 && !/Bb5/.test(h[0].text + h[1].text) && /Bb5/.test(h[2].text), h);
ok("near-equal alternative named", /Bc4 is about as good/.test(h[2].text), h[2]);

let q = idea("r3k3/5ppp/8/1N6/8/8/5PPP/4K2R w K - 0 1", "b5c7", ["b5c7", "e8d7", "c7a8", "d7d6"]);
ok("a fork that pays off next move", q.key === "fork", q);
q = idea("4k3/8/2p5/1p6/8/2N5/8/4KB2 w - - 0 1", "c3b5", ["c3b5", "c6b5", "f1b5", "e8e7", "b5c4"]);
ok("a sacrifice is not called winning a pawn", q.key === "sacrifice", q);
q = idea("4k3/5p2/4p3/5P2/8/8/8/4K3 w - - 0 1", "f5e6", ["f5e6", "f7e6", "e1e2"]);
ok("a pawn trade is a trade", q.key === "trade", q);
q = idea(after(["e4", "e5", "Qh5", "Nc6", "Qxf7+"]), "e8f7", ["e8f7", "f1c4", "f7e8"]);
ok("taking a queen for free wins it", q.key === "win" && /queen on f7/.test(q.does), q);
console.log("threats:");
const sch = after(["e4", "e5", "Bc4", "Nc6", "Qh5"]);
let th = threat(sch, res(0, ["g7g6"]), res(0, ["h5f7"], 1));
ok("scholar's mate threat", /checkmate with Qxf7#/.test(th.text), th);
th = threat(after(["e4", "e5", "Nf3"]), res(-30, ["b8c6"]), res(150, ["f3e5", "d7d6", "e5f3"]));
ok("threat to a pawn", /take your pawn on e5/.test(th.text), th);
th = threat(after(["e4"]), res(-30, ["e7e5"]), res(60, ["d2d4", "d7d5"]));
ok("no invented threat", /isn't threatening/.test(th.text), th);
ok("no free move while in check", passTurn(after(["e4", "e5", "Qh5", "Nc6", "Qxf7+"])) === null);

console.log("words:");
ok("moves read aloud", speakable("Play Nxe5+.") === "Play knight takes E 5 check.", speakable("Play Nxe5+."));
ok("review of nothing is empty", review([], [], "w").total === 0);
console.log(failed ? `\n${failed} failed` : "\nall checks passed");
process.exit(failed ? 1 : 0);
