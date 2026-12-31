// Drawn marks, 24 x 24: the window's buttons, and the move-quality icons in
// the colours and symbols chess.com players already know. The drawings are ours.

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

const dot = (x, y, r) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;
const bang = (x) => `M${x - 1.75} 5.2h3.5l-.55 8.700h-2.400z` + dot(x, 17.2, 1.75);
const hook = (x, w) => `M${x - w} 8.900C${x - w} 5.300 ${x + w} 5.300 ${x + w} 8.700C${x + w} 11 ${x} 11.200 ${x} 13.900`;
const THUMB = "M4.800 11h3v7.600h-3zM9 11.100l3-6.300c1.700 0 2.600 1.200 2.300 2.800L13.800 10h4c1.200 0 1.900 1 1.600 2.100l-1.500 5c-.3 1-1 1.500-1.900 1.500h-4.800c-.9 0-1.600-.2-2.200-.7z";

// fill: a solid shape. line: a stroked one. scale: shrinks a full-size path into the disc.
export const QUALITY = {
  brilliant:  { color: "#26c2a3", fill: bang(8.6) + bang(15.4) },
  great:      { color: "#749bbf", fill: bang(12) },
  tricky:     { color: "#a56fd0", fill: bang(7.700) + dot(15.800, 17.2, 1.6), line: hook(15.800, 2.8), width: 2.5 },
  best:       { color: "#81b64c", fill: PATHS.star, scale: 0.66 },
  excellent:  { color: "#81b64c", fill: THUMB, scale: 0.9 },
  good:       { color: "#95b776", fill: PATHS.check, scale: 0.68 },
  book:       { color: "#d5a47d", fill: PATHS.book, scale: 0.66 },
  forced:     { color: "#96af8b", fill: PATHS.only, scale: 0.68 },
  inaccuracy: { color: "#f7c631", fill: dot(8.2, 17.2, 1.6) + bang(16.3), line: hook(8.2, 2.8), width: 2.5 },
  miss:       { color: "#ff7769", fill: PATHS.cross, scale: 0.6 },
  mistake:    { color: "#ffa459", fill: dot(12, 17.4, 1.75), line: hook(12, 3.3), width: 2.9 },
  blunder:    { color: "#fa412d", fill: dot(7.8, 17.2, 1.6) + dot(16.2, 17.2, 1.6), line: hook(7.8, 2.7) + hook(16.2, 2.7), width: 2.5 },
  mate:       { color: "#81b64c", fill: "", line: "M9.800 6 8.600 18M15.400 6l-1.200 12M6.500 9.800h11.500M6 14.200h11.500", width: 2 },
};

const NS = "http://www.w3.org/2000/svg";
const make = (name, attrs, ...kids) => {
  const el = document.createElementNS(NS, name);
  for (const k in attrs) el.setAttribute(k, attrs[k]);
  el.append(...kids);
  return el;
};

export function svg(path) {
  return make("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, make("path", { d: path }));
}

/** Fill `el` with a category's icon. content.js draws the same thing from the same data. */
export function drawMark(el, cat) {
  const q = QUALITY[cat];
  el.className = "mark";
  if (!q) return el.replaceChildren();
  const glyph = (color, dy, opacity) => {
    const k = q.scale || 1;
    const g = make("g", { transform: `translate(${12 - 12 * k} ${12 - 12 * k + dy}) scale(${k})`, opacity });
    if (q.fill) g.append(make("path", { d: q.fill, fill: color }));
    if (q.line) g.append(make("path", { d: q.line, fill: "none", stroke: color, "stroke-width": q.width }));
    return g;
  };
  el.replaceChildren(make("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" },
    make("circle", { cx: 12, cy: 12, r: 12, fill: q.color }), glyph("#000", 0.9, 0.25), glyph("#fff", 0, 1)));
}
