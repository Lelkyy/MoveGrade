// Drawn marks, 24 x 24. Punctuation marks (!!, ?!, ??) are ordinary chess
// notation and stay as text; everything else is a path.

export const PATHS = {
  star: "M12 2.8l2.8 6 6.5.8-4.8 4.5 1.3 6.5L12 17.4l-5.8 3.2 1.3-6.5L2.7 9.6l6.5-.8z",
  check: "M9.6 18.6 3.4 12.4l2.4-2.4 3.8 3.8 8.6-8.6 2.4 2.4z",
  book: "M3 5c3.4-.9 6-.6 8.2 1v13C9 17.500 6.400 17.200 3 18zM21 5c-3.400-.9-6-.6-8.200 1v13c2.200-1.500 4.800-1.800 8.200-1z",
  only: "M4 10.300h9.200L9.600 6.700 12 4.300l7.700 7.700-7.700 7.700-2.400-2.400 3.600-3.600H4z",
  cross: "M6.300 3.900 12 9.600l5.700-5.700 2.400 2.400L14.400 12l5.700 5.700-2.400 2.400L12 14.400l-5.700 5.700-2.400-2.400L9.600 12 3.900 6.300z",
  prev: "M15.500 4.500 8 12l7.500 7.500 1.800-1.800L11.600 12l5.700-5.700z",
  next: "M8.500 4.500 16 12l-7.500 7.500-1.800-1.800L12.400 12 6.700 6.300z",
  smaller: "M5 11h14v2.200H5z",
  larger: "M5 5h14v14H5zm2.200 2.200v9.600h9.600V7.200z",
  settings: "M4 6h8v2H4zm12 0h4v2h-4zm-3-2h2v6h-2zM4 16h3v2H4zm7 0h9v2h-9zm-3-2h2v6H8z",
  speak: "M4 9.500h3.500L12 5.500v13l-4.500-4H4zM14.500 8.600l1.200-1.500a6.300 6.300 0 0 1 0 9.800l-1.200-1.500a4.300 4.300 0 0 0 0-6.800z",
};

export const MARK = {
  brilliant: { text: "!!" }, great: { text: "!" }, best: { path: PATHS.star },
  excellent: { path: PATHS.check }, good: { path: PATHS.check }, book: { path: PATHS.book },
  forced: { path: PATHS.only }, inaccuracy: { text: "?!" }, miss: { path: PATHS.cross },
  mistake: { text: "?" }, blunder: { text: "??" }, mate: { text: "#" }, none: { text: "" },
};

export function svg(path) {
  const NS = "http://www.w3.org/2000/svg";
  const s = document.createElementNS(NS, "svg");
  s.setAttribute("viewBox", "0 0 24 24");
  s.setAttribute("aria-hidden", "true");
  const p = document.createElementNS(NS, "path");
  p.setAttribute("d", path);
  s.append(p);
  return s;
}

/** Fill `el` with a category's mark. */
export function drawMark(el, cat) {
  const m = MARK[cat] || MARK.none;
  el.className = "mark cat-" + cat;
  el.replaceChildren(m.path ? svg(m.path) : document.createTextNode(m.text));
}
