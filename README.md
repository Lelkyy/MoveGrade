# MoveGrade

A chess coach for lichess.org and chess.com, as a Chrome extension. After you
play a move it shows how good it was, with a quality icon on the board, and
says why in plain words. It never tells you what to play in advance. Stockfish
16 runs on your own computer; nothing is sent anywhere.

## What it does

- **Rates every move** with chess.com's move types: Brilliant, Great, Tricky,
  Best, Excellent, Good, Book, Inaccuracy, Mistake, Miss and Blunder.
- **Says why.** "Black can take your queen on e5. Nothing protects it there."
  Against a computer, the feedback stays on your move after the reply.
- **Retry.** Go back to the position before your mistake and look for a
  better move on a small board. Hints are there if you're stuck.
- **Show the fork**, **Show the lost piece**, **Best move**: plays the engine's
  line one move at a time, with a comment on each.
- **The review opens by itself** when your game ends: how the game went,
  accuracy and move types for both sides, your costliest moves, and one habit to
  work on. "Go through the key moves" stops at each one that mattered.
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
back. Settings cover which side to coach, your rating, thinking time, light or
dark, window size, pieces and board colours.

## How the coach knows

`overlay/coach.js` writes every sentence from the board and the engine's lines.
No language model is involved. A claim such as "wins the knight" is only made
after playing the line out and counting the exchange. When there's no reason it
can show, the coach names the best answer, says how the position changed and
leaves it there. Gains that depend on a long line can still be missed.

A separate program checked these sentences on 24 games the grading wasn't set on
(1,591 moves). It found no wrong board facts: every fork, attack and defender it
read about was there. Of 215 claims about winning material, forced checkmate or
a move being the only good one, 213 held up under a second, longer search.
Softer wording, such as which answer is best, can change when the engine thinks
longer.

## How grading works

A move is judged by the expected points it loses, from 0 to 1, where 0.5 is an
even position. That idea and these limits are chess.com's, from
[its help page](https://support.chess.com/en/articles/8572705-how-are-moves-classified-what-is-a-blunder-or-brilliant-etc):

| Type       | Expected points lost |
|------------|------|
| Best       | none, or the engine's own move (here: up to 0.01) |
| Excellent  | up to 0.02 |
| Good       | up to 0.05 |
| Inaccuracy | up to 0.10 |
| Mistake    | up to 0.20 |
| Blunder    | more |

chess.com describes the other types in words. The second column is how
MoveGrade reads those words:

| Type      | Rule here |
|-----------|------|
| Brilliant | leaves a piece to be taken for at least two pawns less than it's worth and costs 0.02 at most; not when you're clearly worse afterwards, or when any other move would win as well |
| Great     | the best move after the opponent's last one gave away 0.20, or 0.10 when the next best move is clearly weaker; or the only good move in a quiet position. Never a plain recapture |
| Tricky    | a Good move or an Inaccuracy that offers a piece, threatens checkmate or forks, when only one reply answers it well and the best move isn't the same kind of threat |
| Miss      | the opponent's last move gave you a chance worth 0.09 or more and yours gives back 40% of it or more; or there was material to win, however long it had been there, and you passed it up (0.10 or more). Not when you end up clearly lost. Also a checkmate in three or fewer passed over |
| Book      | still in a named opening (see [Opening book](#opening-book)) |
| Forced    | the only legal move. chess.com doesn't document this one |

Expected points depend on the player's rating, so the window reads both ratings
from the page. If it can't find yours it assumes 1000; you can set it yourself.

### How close it is to chess.com

chess.com keeps its code private, so the numbers in the second table are ours.
They were chosen and tested on 16 public games (1,264 moves) exported from
chess.com with its own labels in the file:

|                                     | 0.8 rules | now |
|-------------------------------------|------|------|
| same verdict, all moves             | 79% | 85% |
| same verdict, moves that either side marks | 31% | 47% |
| Misses found                        | 8% | 73% |
| Blunders found                      | 76% | 86% |
| Brilliants found                    | 0 of 3 | 3 of 3, and 1 more |

Both columns use the same search time. chess.com's export doesn't mark plain
moves, so Best, Excellent, Good and Book count as one verdict here. The rules
were adjusted on those same games. When they're refitted without the game being
graded, the first two rows come out at 82% and 41%, which is the fairer number
to expect on yours. The Miss rule was widened after that. Refitted the same way it
finds two thirds of the Misses, and it's freer with them than chess.com: 59 in
these games against 48. Those games are all rated under 1,750, and none is recent
enough to have a Tricky move, so that type follows chess.com's description and
nothing more. chess.com also gives different labels to the same game when its
own analysis goes deeper.

Accuracy was fitted to 380 scores that chess.com's public API gives for players
rated 100 to 3500. On games left out of the fit it lands 4.8 points away on
average, and within 5 points for 62% of them.

### Thinking time

Every move first gets a quick look (0.4 s when a whole game is checked, 1 s for
the move you just played). A move that's about to be praised or blamed gets 2 s
before the verdict is shown: with 0.4 s only 37% of the marked moves agreed with
chess.com, with 2 s 45% did, and searching plain moves longer added almost nothing.
Once given, a verdict doesn't change. A game with 63 moves took 37 seconds on
the laptop this was built on.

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
overlay/classify.js    move types: expected points, and the rules for the special ones
overlay/facts.js       what attacks what, exchanges, what a line wins
overlay/book.js        generated opening book (position key -> ECO name)
overlay/book-key.js    the position-keying used by the book, both sides of the build
tools/build-book.mjs   rebuilds overlay/book.js from tools/eco/*.tsv
tools/check-grades.mjs checks every move type on made-up positions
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

[WintrChess](https://github.com/WintrCat/wintrchess) and
[Chesskit](https://github.com/GuillaumeSD/Chesskit) showed how others read
chess.com's move types. No code comes from them. MoveGrade isn't connected to
chess.com or lichess.
