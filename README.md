# MoveGrade

A chess coach for lichess.org and chess.com, as a Chrome extension. After you
play a move it shows how good it was, with a quality icon on the board, and
says why in plain words. It never tells you what to play in advance. Stockfish
16 runs on your own computer; nothing is sent anywhere.

## What it does

- **Rates every move** on the board: Brilliant, Great, Best, Excellent, Good,
  Book, Inaccuracy, Miss, Mistake or Blunder.
- **Says why.** "Black can take your queen on e5. Nothing protects it there."
  Against a computer, the feedback stays on your move after the reply.
- **Try again.** Go back to the position before your mistake and look for a
  better move on a small board. Hints are there if you're stuck.
- **See why** and **Better move** play the engine's line one move at a time, with a comment on each.
- **The review opens by itself** when your game ends. It lists the moves that cost you most and names one habit to work on.
- Names the opening from a book of 3,328 lines.

It works on analysis boards and studies, finished games, games against the
computer, and lichess games or chess.com events you're only watching.

## Fair play

The coach pauses while you're in a game against a person, because engine help
there is cheating on both sites. Your other chess tabs pause too. Everything
else runs: computer games, finished games, analysis, and games you're watching.
If it pauses when it shouldn't, open "Not playing a person?" in the window; it
says which sign it went by. It can't see other browsers or devices.

## Install

1. Get the code: `git clone https://github.com/Lelkyy/MoveGrade.git`
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and pick the `MoveGrade` folder.
4. Open a finished game or an analysis board on either site.

Chrome keeps loading the folder from where it is, so don't delete it. After
updating the code, press the reload arrow on the extension's card and refresh
the chess tab.

Drag the window by its title bar. The toolbar button hides it and brings it
back. Settings cover which side to coach, thinking time, light or dark, window
size, pieces and board colours.

## How the coach knows

`overlay/coach.js` writes every sentence from the board and the engine's lines.
No language model is involved. A claim such as "wins the knight" is only made
after playing the line out and counting the exchange; when there's no reason it
can show, the coach says how the evaluation changed and leaves it there. Gains
that depend on a long line can still be missed.

## How grading works

For each move the engine evaluates the position before (MultiPV 2, so it knows
the best and second-best move) and after. Both are converted to a win
probability (lichess's formula) and the drop is measured from the mover's side:

| Category   | Rule |
|------------|------|
| Book       | still following theory (see [Opening book](#opening-book)) |
| Best       | engine's top move, or < 0.5 % lost |
| Brilliant  | Best **and** a real sacrifice (piece left en prise / taken by a cheaper piece) in a position that wasn't already won |
| Great      | Best **and** the only good move (second-best ≥ 10 % worse) |
| Excellent  | < 2 % lost |
| Good       | < 5 % lost |
| Inaccuracy | < 10 % lost |
| Mistake    | < 20 % lost |
| Blunder    | ≥ 20 % lost |
| Miss       | a mate or a won position was there and the move does not keep it; shown instead of Mistake or Blunder |
| Forced     | only one legal move, so there is nothing to grade |
| Checkmate  | the move mates |

Thresholds are chess.com's published Expected Points bands rather than numbers
invented here; `overlay/classify.js` cites the source. Tweak them there.

Searches are bounded by time, not depth (`go movetime`). A fixed depth costs
whatever the position happens to cost — instant in a bare ending, many seconds
in a sharp middlegame — so the badge arrived whenever it liked and the slider's
number meant nothing a player could feel. Every move now gets the same wall
clock (1s by default) and the engine goes as deep as the position allows.

A move that reaches a named position is graded from the book *before the engine
is asked anything*, so 1.e4 never spends a moment labelled an inaccuracy while a
shallow search catches up. The engine still runs behind it and still has the
last word.

## Opening book

Grading a gambit purely on eval is wrong: 3. c3 in the Smith-Morra hands over a
pawn, so the engine marks it down and it used to come out as an *Inaccuracy*.
It is theory, and theory is what "Book" is supposed to mean.

So the book is a real database — every position of all 3,328 named openings in
[lichess-org/chess-openings](https://github.com/lichess-org/chess-openings)
(CC0), 7,853 positions in total, from `1. Nh3` to twenty-ply main lines. A move
is **Book** when:

- the position it reaches is in the book, **and**
- the game had not already left theory (otherwise shuffling a knight out and
  back would transpose into a book position and re-enter book), **and**
- it does not leave the mover worse than about −1.5 pawns.

That last threshold is what stops a name on a line from excusing everything
played in it. A dubious opening keeps the badge while it is merely worse — the
Damiano Defence, 2... f6, is about −0.85 and stays Book — and loses it at the
point the mover is simply lost, which in the Damiano is 3... fxe5, a pawn down
to 4. Qh5+ at about −2.3, graded a Mistake.

Positions are keyed by structure (board, side to move, castling rights), not by
move order, so lines that transpose into theory are recognised as theory.

The opening's name is shown under the badge whatever the grade is, and stays on
screen dimmed once the game leaves book.

### Regenerating

`overlay/book.js` is generated and checked in, so nothing is fetched at runtime:

```
node tools/build-book.mjs     # tools/eco/*.tsv -> overlay/book.js
node tools/check-book.mjs     # coverage + grading checks, non-zero on failure
```

To pick up new openings, refresh the TSVs from upstream and rebuild.

## Layout

```
manifest.json          MV3 manifest (CSP allows wasm)
background.js          toolbar-button toggle; creates the offscreen engine document
offscreen/             engine host page: owns the Stockfish worker, serves panels over a runtime port
overlay/remote-engine.js  panel-side proxy to the offscreen engine
content.js             reads the page's moves, mounts the window, draws the icons, holds the fair-play locks
overlay/overlay.html   the coach's window (runs as an extension page inside an iframe)
overlay/overlay.js     game state, engine scheduling, rendering
overlay/coach.js       the coach's words: reasons, hints, review
overlay/board.js       the small board (click, drag or keyboard)
overlay/icons.js       move-quality icons and button marks
overlay/engine.js      UCI wrapper around the Stockfish worker
overlay/classify.js    win%-based classification + the book rule
overlay/book.js        generated opening book (position key -> ECO name)
overlay/book-key.js    the position-keying used by the book, both sides of the build
tools/build-book.mjs   rebuilds overlay/book.js from tools/eco/*.tsv
tools/check-coach.mjs  checks the coach's words on known positions
tools/check-book.mjs   book coverage and grading checks
tools/eco/             ECO tables from lichess-org/chess-openings (CC0)
engine/                stockfish-nnue-16-single.{js,wasm} + NNUE net (40 MB)
lib/chess.js           chess.js 1.4 (SAN parsing, legality, attackers)
pieces/<set>/          SVG piece sets (see pieces/LICENSES.md)
```

## Dev testing without loading the extension

`python -m http.server 8765` in this folder, then open
`http://localhost:8765/overlay/overlay.html` and feed it moves from the console:

```js
window.postMessage({ type: "movegrade:moves", mode: "analysis", allowed: true, reason: "",
  sans: ["e4","e5","Nf3","Nc6","Bc4","Nf6","Ng5","d5","exd5","Nxd5","Nxf7"] }, "*");
```

## Credits

Stockfish (GPL-3.0) via stockfish.js, chess.js (BSD-2-Clause). See the LICENSE
files in `engine/` and `lib/`. The typeface is Atkinson Hyperlegible Next (OFL-1.1, `overlay/fonts/`). Opening names from
[lichess-org/chess-openings](https://github.com/lichess-org/chess-openings) (CC0-1.0).
