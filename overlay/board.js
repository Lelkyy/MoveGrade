// The small board. Shows a position, or lets you play a move on it by
// clicking, dragging, or with the arrow keys and Enter.

import { Chess } from "../lib/chess.js";
import { drawMark } from "./icons.js";
import { NAME } from "./coach.js";

const NS = "http://www.w3.org/2000/svg";

/** Outline of an arrow between two square centres, in squares. */
export function arrowPath([x1, y1], [x2, y2]) {
  const len = Math.hypot(x2 - x1, y2 - y1);
  const ux = (x2 - x1) / len, uy = (y2 - y1) / len;
  const p = (along, off) => `${(x1 + ux * along - uy * off).toFixed(3)} ${(y1 + uy * along + ux * off).toFixed(3)}`;
  const neck = len - 0.42;
  return `M${p(0.25, 0.08)}L${p(neck, 0.08)}L${p(neck, 0.23)}L${p(len - 0.05, 0)}L${p(neck, -0.23)}L${p(neck, -0.08)}L${p(0.25, -0.08)}z`;
}

export class Board {
  constructor(el, { pieceUrl, onMove }) {
    this.el = el;
    this.pieceUrl = pieceUrl;
    this.onMove = onMove;
    this.picked = null;
    this.focus = null;
    el.addEventListener("keydown", (e) => this._key(e));
    el.addEventListener("pointerdown", (e) => this._down(e));
    el.addEventListener("click", (e) => {
      // Enter and Space arrive as clicks without a pointer.
      const b = e.target.closest(".sq");
      if (b && this.opts.play && e.detail === 0) this._press(b.dataset.sq);
    });
  }

  show(opts) {
    const key = JSON.stringify(opts);
    if (key === this.key) return;
    if (!this.opts || this.opts.fen !== opts.fen || !opts.play) this.picked = null;
    this.key = key;
    this.opts = opts;
    this._draw();
  }

  _xy(sq) {
    const f = sq.charCodeAt(0) - 97, r = +sq[1];
    return this.opts.flipped ? [7 - f, r - 1] : [f, 8 - r];
  }

  _draw() {
    const { fen, flipped, last, cat, squares = [], arrows = [], play } = this.opts;
    const chess = new Chess(fen);
    const had = this.el.contains(document.activeElement);
    const can = this.picked ? new Map(chess.moves({ square: this.picked, verbose: true }).map((m) => [m.to, m])) : new Map();
    const frag = document.createDocumentFragment();
    this.focus = this.focus || (flipped ? "e7" : "e2");
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const f = flipped ? 7 - x : x, r = flipped ? y + 1 : 8 - y;
        const sq = "abcdefgh"[f] + r;
        const p = chess.get(sq);
        const d = document.createElement(play ? "button" : "div");
        d.className = "sq" + ((f + r) % 2 ? " d" : "");
        d.dataset.sq = sq;
        if (last && (sq === last.from || sq === last.to)) d.classList.add("last");
        if (squares.includes(sq)) d.classList.add("look");
        if (sq === this.picked) d.classList.add("picked");
        if (can.has(sq)) d.classList.add("can", ...(p ? ["full"] : []));
        if (play) {
          d.type = "button";
          d.tabIndex = sq === this.focus ? 0 : -1;
          d.setAttribute("aria-label", sq + (p ? `, ${p.color === "w" ? "white" : "black"} ${NAME[p.type]}` : ", empty") +
            (sq === this.picked ? ", picked up" : can.has(sq) ? ", can move here" : ""));
        }
        if (p) {
          const img = document.createElement("img");
          img.src = this.pieceUrl(p);
          img.alt = "";
          img.draggable = false;
          d.append(img);
        }
        if (last && sq === last.to && cat && cat !== "none") {
          const m = document.createElement("span");
          drawMark(m, cat);
          d.append(m);
        }
        for (const [on, cls, name] of [[x === 0, "rank", r], [y === 7, "file", sq[0]]]) {
          if (!on) continue;
          const n = document.createElement("span");
          n.className = "name " + cls;
          n.textContent = name;
          n.setAttribute("aria-hidden", "true");
          d.append(n);
        }
        frag.append(d);
      }
    }
    if (arrows.length) {
      const s = document.createElementNS(NS, "svg");
      s.setAttribute("class", "arrows");
      s.setAttribute("viewBox", "0 0 8 8");
      for (const a of arrows) {
        const path = document.createElementNS(NS, "path");
        const c = (q) => this._xy(q).map((v) => v + 0.5);
        path.setAttribute("d", arrowPath(c(a.from), c(a.to)));
        s.append(path);
      }
      frag.append(s);
    }
    this.el.classList.toggle("play", !!play);
    this.el.setAttribute("role", play ? "group" : "img");
    this.el.setAttribute("aria-label", play ? "Board. Use the arrow keys to move around and Enter to pick up or put down a piece" : "Board");
    this.el.replaceChildren(frag);
    if (had && play) this.el.querySelector(`[data-sq="${this.focus}"]`)?.focus();
  }

  _press(sq) {
    const chess = new Chess(this.opts.fen);
    const p = chess.get(sq);
    this.focus = sq;
    if (this.picked && this._try(this.picked, sq)) return;
    this.picked = p && p.color === chess.turn() && sq !== this.picked ? sq : null;
    this._draw();
  }

  /** Play from-to if it is legal. Pawns promote to a queen. */
  _try(from, to) {
    const m = new Chess(this.opts.fen).moves({ square: from, verbose: true }).find((x) => x.to === to && (!x.promotion || x.promotion === "q"));
    if (!m) return false;
    this.picked = null;
    this.onMove(m);
    return true;
  }

  _down(e) {
    const b = e.target.closest(".sq");
    if (!b || !this.opts.play || e.button) return;
    const from = b.dataset.sq;
    this._press(from);
    if (this.picked !== from) return; // moved, or put down again
    const img = this.el.querySelector(`[data-sq="${from}"] img`);
    const x0 = e.clientX, y0 = e.clientY;
    const move = (ev) => {
      img.classList.add("held");
      img.style.transform = `translate(${ev.clientX - x0}px, ${ev.clientY - y0}px)`;
    };
    const up = (ev) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      img.classList.remove("held");
      img.style.transform = "";
      if (ev.type !== "pointerup" || this.picked !== from) return;
      const over = document.elementFromPoint(ev.clientX, ev.clientY)?.closest(".sq");
      if (over && over.dataset.sq !== from && !this._try(from, over.dataset.sq)) { this.picked = null; this._draw(); }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  }

  _key(e) {
    if (!this.opts.play) return;
    if (e.key === "Escape" && this.picked) { this.picked = null; this._draw(); e.stopPropagation(); return; }
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!step) return;
    e.preventDefault();
    const [x, y] = this._xy(this.focus);
    const nx = Math.max(0, Math.min(7, x + step[0])), ny = Math.max(0, Math.min(7, y + step[1]));
    this.focus = this.opts.flipped ? "abcdefgh"[7 - nx] + (ny + 1) : "abcdefgh"[nx] + (8 - ny);
    this.el.querySelectorAll(".sq").forEach((s) => { s.tabIndex = s.dataset.sq === this.focus ? 0 : -1; });
    this.el.querySelector(`[data-sq="${this.focus}"]`).focus();
  }
}
