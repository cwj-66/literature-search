import { tokens } from "./theme";
import type { EntityKind } from "./graphData";
import type { Mark } from "./knowledgeMap";

const icons: Record<EntityKind, string> = {
  paper:
    "M14 2.5H6A1.5 1.5 0 0 0 4.5 4V20A1.5 1.5 0 0 0 6 21.5H18A1.5 1.5 0 0 0 19.5 20V8ZM14 2.5V8H19.5M8.5 12H15.5M8.5 16H14",
  keyword: "M10 3L6 21M18 3L14 21M4 9H21M3 15H20",
  author: "M16 7A4 4 0 1 1 8 7A4 4 0 1 1 16 7M4 21V19A6 5 0 0 1 10 14H14A6 5 0 0 1 20 19V21",
  venue: "M3 5Q7 3 12 6Q17 3 21 5V20Q16 18 12 21Q8 18 3 20ZM12 6V21",
};
const paths = new Map<string, Path2D>();
const dark = {
  surface: "#141c25",
  text: "#edf4fc",
  paper: "#a6caff",
  keyword: "#65d9bb",
  author: "#b6afdf",
  venue: "#f6c885",
  edge: "#718699",
  similar: "#86a5d4",
  cites: "#d6e6fa",
};
const light = {
  surface: "#ffffff",
  text: "#182d40",
  paper: "#295989",
  keyword: "#227462",
  author: "#675084",
  venue: "#95611b",
  edge: "#8799a5",
  similar: "#526f97",
  cites: "#234560",
};
export const palette = (isLight: boolean) => (isLight ? light : dark);

const cache = new Map<string, string[]>();
function wrap(c: CanvasRenderingContext2D, title: string, width: number, rows: number) {
  const key = [title, c.font, width, rows].join("|");
  const saved = cache.get(key);
  if (saved) return saved;
  // Balance two-line captions so the last line isn't a single orphaned word.
  if (rows === 2 && c.measureText(title).width > width) {
    let best = width + 1;
    let pair: string[] | undefined;
    for (let i = 1; i < title.length; i++) {
      if (title[i] !== " ") continue;
      const a = title.slice(0, i),
        b = title.slice(i + 1);
      const x = c.measureText(a).width,
        y = c.measureText(b).width;
      if (Math.max(x, y) <= width && Math.abs(x - y) < best) {
        pair = [a, b];
        best = Math.abs(x - y);
      }
    }
    if (pair) {
      if (cache.size > 1200) cache.clear();
      cache.set(key, pair);
      return pair;
    }
  }
  const result: string[] = [];
  let rest = title.trim();
  while (result.length < rows && rest) {
    if (c.measureText(rest).width <= width) {
      result.push(rest);
      break;
    }
    const last = result.length === rows - 1;
    let part = "";
    for (const ch of rest) {
      if (c.measureText(part + ch + (last ? "…" : "")).width > width) break;
      part += ch;
    }
    // Keep English words together whenever a line break is available.
    const cut = Math.max(part.lastIndexOf(" "), part.lastIndexOf("-") + 1);
    if (cut >= part.length * (rows === 1 ? 0.68 : 0.3) && !rest[part.length]?.match(/\s/)) {
      part = part.slice(0, cut);
    }
    if (!part) break;
    result.push(part.trimEnd() + (last ? "…" : ""));
    rest = rest.slice(part.length).trimStart();
  }
  if (cache.size > 1200) cache.clear();
  cache.set(key, result);
  return result;
}

export function paintMark(
  c: CanvasRenderingContext2D,
  m: Mark,
  kind: EntityKind,
  label: string,
  k: number,
  isLight: boolean,
  active: boolean,
  hit?: string,
) {
  const colors = palette(isLight),
    ink = colors[kind];
  const r = m.size / 2;
  c.scale(Math.min(1, 1.25 / k), Math.min(1, 1.25 / k));
  const page = kind === "paper";
  const font = m.inside
    ? Math.min(17, Math.floor((m.size * 1.22) / Math.max(4, label.length)))
    : page
      ? m.size < 30
        ? 12
        : 14
      : m.shared
        ? 14
        : 13;
  c.font = `${page || m.hub ? 600 : 500} ${font}px ${tokens.fonts.ui}`;
  let rows = m.rows ? wrap(c, m.caption ?? label, m.width - 4, m.rows) : [];
  const x = m.side ? m.side * (r + 10) : 0;
  const y0 = m.side
    ? -9 * (rows.length - 1)
    : m.inside
      ? 0
      : m.above
        ? -r - 16 - 18 * (rows.length - 1)
        : r + 16;
  const trans = c.getTransform();
  const radius = (Math.max(0, ...rows.map((s) => c.measureText(s).width)) * trans.a) / 2;
  const cx = trans.e + x * trans.a + (m.side ?? 0) * radius;
  if (
    cx < radius ||
    cx + radius > c.canvas.width ||
    trans.f + (y0 - 9) * trans.d < 0 ||
    trans.f + (y0 + 18 * rows.length - 9) * trans.d > c.canvas.height
  )
    rows = [];
  const circle = (radius: number, fill: string, stroke?: string, line = 1) => {
    c.beginPath();
    c.arc(0, 0, radius, 0, 2 * Math.PI);
    c.fillStyle = fill;
    c.fill();
    if (stroke) {
      c.strokeStyle = stroke;
      c.lineWidth = line;
      c.stroke();
    }
  };
  if (hit) {
    circle(Math.max(r + 3, 9), hit);
    for (const [i, row] of rows.entries()) {
      const w = c.measureText(row).width + 6;
      c.fillRect(x - w / 2 + ((m.side ?? 0) * w) / 2, y0 - 9 + i * 18, w, 18);
    }
    return;
  }
  if (active || m.hub || page) {
    const rad = r * (active ? 3.4 : m.hub ? 2.6 : 2.35);
    const glow = c.createRadialGradient(0, 0, r, 0, 0, rad);
    glow.addColorStop(0, ink + (active ? "42" : m.hub ? "1b" : "13"));
    glow.addColorStop(1, ink + "00");
    c.fillStyle = glow;
    c.fillRect(-rad, -rad, rad * 2, rad * 2);
    circle(r + (m.hub ? 6 : 4), colors.surface, ink + (active ? "e0" : m.hub ? "80" : "5c"), 1.2);
  }
  if (kind === "venue" && !m.hub) {
    c.save();
    c.rotate(Math.PI / 4);
    c.fillStyle = ink;
    c.fillRect(-r * 0.82, -r * 0.82, r * 1.64, r * 1.64);
    c.restore();
  } else if (kind === "author" && !active && !m.hub && !m.shared) {
    circle(r, colors.surface, ink, 1.65);
  } else if (m.inside) {
    circle(r, ink);
  } else if (page || m.hub) {
    circle(r, ink);
    if (r >= 10) {
      c.save();
      const side = m.size * 0.59;
      c.translate(-side / 2, -side / 2);
      c.scale(side / 24, side / 24);
      c.lineWidth = 1.85;
      c.lineCap = c.lineJoin = "round";
      c.strokeStyle = colors.surface;
      if (!paths.has(kind)) paths.set(kind, new Path2D(icons[kind]));
      c.stroke(paths.get(kind)!);
      c.restore();
    }
  } else {
    if (m.shared) circle(r + 4, colors.surface, ink + "65");
    circle(r, ink, colors.surface, 1.4);
  }
  c.textAlign = m.side ? (m.side > 0 ? "left" : "right") : "center";
  c.textBaseline = "middle";
  c.lineJoin = "round";
  if (rows.length && !m.inside) {
    const width = (radius * 2) / trans.a;
    c.fillStyle = colors.surface;
    c.fillRect(x + (((m.side ?? 0) - 1) * width) / 2 - 2, y0 - 9, width + 4, rows.length * 18);
  }
  for (const [i, row] of rows.entries()) {
    const y = y0 + 18 * i;
    if (!m.inside) {
      c.lineWidth = 5;
      c.strokeStyle = colors.surface;
      c.strokeText(row, x, y);
    }
    c.fillStyle = m.inside ? colors.surface : page && !active ? colors.text : ink;
    c.fillText(row, x, y);
  }
}

export function paintRow(
  c: CanvasRenderingContext2D,
  label: string,
  left: boolean,
  width: number,
  ink: string,
  hit?: string,
) {
  c.font = `${left ? "600 15px" : "500 14px"} ${tokens.fonts.ui}`;
  const rows = wrap(c, label, width, left ? 3 : 2);
  const x = left ? -30 : 22;
  const height = left ? 21 : 19;
  c.textAlign = left ? "right" : "left";
  c.textBaseline = "middle";
  c.fillStyle = hit || (left ? ink : "#273d46");
  rows.forEach((s, i) => {
    const y = (i - (rows.length - 1) / 2) * height;
    if (hit) {
      const length = c.measureText(s).width;
      c.fillRect((left ? x - length : x) - 6, y - height / 2, length + 12, height);
    } else c.fillText(s, x, y);
  });
}
