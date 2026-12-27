import type { CanvasCamera } from "./canvasGestures";
import type { MapEdge, MapNode, PaperNetwork } from "./paperMap";
import type { Bounds, Point, YearColumn } from "./paperMapLayout";

/** Draws the literature map as a star chart. All state comes in as arguments. */
export const HUES = ["#5fcfc0", "#f3b75b", "#94a4ff", "#f28b7c", "#a8d672", "#d798ea", "#68bdf4"];
export const STARLIGHT = "#f6ecd4";
export const hueColor = (hue: number) => hue < 0 ? STARLIGHT : HUES[hue % HUES.length];
const SERIF = '"Noto Serif SC","Source Han Serif SC","Songti SC","STSong","SimSun",serif';
const SANS = '"Inter","PingFang SC","Microsoft YaHei",system-ui,sans-serif';

export interface GroupName { id: string; label: string; hue: number; papers: string[] }
export interface Scene {
  network: PaperNetwork; points: Point[]; camera: CanvasCamera; size: { w: number; h: number }; /** Width covered by the panel; names stay clear of it. */ covered: number; /** Height covered by the controls above the year labels. */ top?: number;
  shown: (node: MapNode) => boolean; edgeShown: (edge: MapEdge) => boolean;
  lit: { nodes: Set<string>; edges: Set<number> } | null; /** 0…1, how far everything else has faded. */ fade: number;
  /** 0…1 while the map opens. */ opening: number; /** 0…1, names come last. */ naming?: number;
  /** Seconds. The sky drifts and light runs along the lines; without it everything stands still. */ time?: number;
  /** Size of each star relative to its usual one: larger under the pointer, smaller while pressed. */ swell?: ArrayLike<number>;
  /** 0…1 since something was chosen: lines grow out of it and light up what they reach. */ reveal?: number;
  /** How many references get their names while something is lit. */ named?: number;
  selected: string; hover: string; groups: GroupName[]; years?: YearColumn[]; fitScale: number;
  linkText: (id: string) => string;
}
export interface LabelBox extends Bounds { id: string }

const glows = new Map<string, HTMLCanvasElement>();
/** A soft light, drawn once per colour and reused, because blurring every frame would be slow. */
function glow(color: string) {
  const known = glows.get(color);
  if (known) return known;
  const canvas = document.createElement("canvas"); canvas.width = canvas.height = 128;
  const context = canvas.getContext("2d")!, gradient = context.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, `${color}ff`); gradient.addColorStop(0.18, `${color}88`); gradient.addColorStop(0.45, `${color}2a`); gradient.addColorStop(1, `${color}00`);
  context.fillStyle = gradient; context.fillRect(0, 0, 128, 128);
  glows.set(color, canvas);
  return canvas;
}

/** A gentle arc. Always bending the same way gives a bundle of lines one common sweep. */
export function arc(a: Point, b: Point, bend: number) {
  return { x: (a.x + b.x) / 2 + (b.y - a.y) * bend, y: (a.y + b.y) / 2 - (b.x - a.x) * bend };
}
export function edgeBend(edge: MapEdge, timeline: boolean) {
  return timeline ? 0.12 : edge.kind === "link" ? 0.13 : edge.kind === "theme" ? 0.18 : 0.07;
}

const widths = new Map<string, number>();
function measure(context: CanvasRenderingContext2D, font: string, text: string) {
  const key = `${font}|${text}`;
  let width = widths.get(key);
  if (width === undefined) { context.font = font; width = context.measureText(text).width; widths.set(key, width); }
  return width;
}

/** Break a title into at most two lines of about the same length. */
function wrap(context: CanvasRenderingContext2D, font: string, text: string, max: number): string[] {
  const clip = (value: string) => {
    if (measure(context, font, value) <= max) return value;
    let end = value.length;
    while (end > 1 && measure(context, font, `${value.slice(0, end)}…`) > max) end--;
    return `${value.slice(0, end).trimEnd()}…`;
  };
  if (measure(context, font, text) <= max) return [text];
  const parts = text.includes(" ") ? text.split(" ") : Array.from(text), glue = text.includes(" ") ? " " : "";
  let first = parts[0], i = 1;
  while (i < parts.length && measure(context, font, first + glue + parts[i]) <= max) first += glue + parts[i++];
  return i < parts.length ? [clip(first), clip(parts.slice(i).join(glue))] : [clip(first)];
}

/** A fixed scatter in 0…1, so that every frame sees the same sky. */
const scatter = (n: number) => { const x = Math.sin(n * 127.1) * 43758.5453; return x - Math.floor(x); };
const SKY = Array.from({ length: 170 }, (_, i) => ({ x: scatter(i + 1), y: scatter(i + 501), r: 0.5 + scatter(i + 901) * 0.8, a: 0.16 + scatter(i + 1301) * 0.44, p: scatter(i + 1701) * 6.28 }));

function paintSky(context: CanvasRenderingContext2D, { camera, size, opening, fade }: Scene, time: number) {
  context.fillStyle = "#dfe9f7";
  // Far away, so it follows the camera only slightly.
  const wrap = (value: number, length: number) => ((value % length) + length) % length;
  for (const star of SKY) {
    context.globalAlpha = star.a * opening * (1 - 0.45 * fade) * (time ? 0.72 + 0.28 * Math.sin(time * 0.9 + star.p) : 1);
    context.fillRect(wrap(star.x * size.w + camera.x * 0.05, size.w), wrap(star.y * size.h + camera.y * 0.05, size.h), star.r * 1.5, star.r * 1.5);
  }
}

const clamp = (t: number) => Math.min(1, Math.max(0, t));
/** When the light that starts at the chosen star arrives at each of the others; null when nothing is spreading. */
function arrivals(scene: Scene, spots: Point[]): ((i: number) => number) | null {
  const from = indexOf(scene, scene.selected), { lit, network: { nodes } } = scene, reveal = scene.reveal ?? 1;
  if (from < 0 || !lit || reveal >= 1) return null;
  const away = (i: number) => Math.hypot(spots[i].x - spots[from].x, spots[i].y - spots[from].y);
  let far = 1;
  nodes.forEach((node, i) => { if (lit.nodes.has(node.id)) far = Math.max(far, away(i)); });
  return i => i === from ? 0 : 0.18 + 0.52 * away(i) / far;
}

/** Light running along a line, brightest halfway. */
function paintFlow(context: CanvasRenderingContext2D, scene: Scene, spots: Point[], time: number) {
  const { network: { nodes, edges }, lit, fade, opening, years } = scene, focused = lit && fade > 0.2;
  let budget = 90;
  edges.forEach((edge, i) => {
    const on = Boolean(lit?.edges.has(i)), link = edge.kind === "link";
    if (!(link || focused && on && edge.kind === "cite" && budget-- > 0) || !scene.edgeShown(edge) || !scene.shown(nodes[edge.a]) || !scene.shown(nodes[edge.b])) return;
    if (focused && !on) return;
    const a = spots[edge.a], b = spots[edge.b], c = arc(a, b, edgeBend(edge, Boolean(years)));
    const count = link && on ? 3 : 1, speed = link ? on ? 0.22 : 0.085 : 0.3;
    for (let n = 0; n < count; n++) {
      // What is cited feeds the paper that cites it, so light runs towards the paper.
      const run = (time * speed + scatter(i + 31) + n / count) % 1, t = link ? run : 1 - run, reach = link ? 7 : 4;
      const x = (1 - t) ** 2 * a.x + 2 * t * (1 - t) * c.x + t * t * b.x, y = (1 - t) ** 2 * a.y + 2 * t * (1 - t) * c.y + t * t * b.y;
      context.globalAlpha = Math.sin(Math.PI * run) * (on ? 0.95 * fade : 0.7) * opening;
      context.drawImage(glow(hueColor(edge.hue)), x - reach, y - reach, reach * 2, reach * 2);
    }
  });
}

export function screenRadius(node: MapNode, k: number) {
  return node.kind === "paper" ? Math.max(6.5, node.r * Math.min(k, 1.7)) : node.kind === "topic" ? Math.max(3, node.r * Math.min(k, 1.5)) : Math.max(0.9, node.r * Math.min(k, 2));
}

export function paint(context: CanvasRenderingContext2D, scene: Scene): LabelBox[] {
  const { network: { nodes, edges }, points, camera, size, lit, fade, opening, years } = scene;
  const { k } = camera, timeline = Boolean(years), time = scene.time ?? 0;
  const at = (i: number) => ({ x: points[i].x * k + camera.x, y: points[i].y * k + camera.y });
  const still = nodes.map((_, i) => at(i));
  // References and topics float a little; papers hold their place, and names stay readable.
  const spots = !time || timeline ? still : still.map((p, i) => {
    const reach = nodes[i].kind === "work" ? 2.6 : nodes[i].kind === "topic" ? 1.6 : 0;
    return reach ? { x: p.x + Math.sin(time * 0.55 + i * 2.4) * reach, y: p.y + Math.cos(time * 0.47 + i * 1.7) * reach } : p;
  });
  const inside = (p: Point, pad: number) => p.x > -pad && p.y > -pad && p.x < size.w + pad && p.y < size.h + pad;
  const strength = (on: boolean, off = 0.1) => on || !lit ? 1 : 1 - (1 - off) * fade;
  const arrive = arrivals(scene, spots), reveal = scene.reveal ?? 1, source = arrive ? indexOf(scene, scene.selected) : -1;
  /** Like strength, but a lit star only lights up once the light has come to it. */
  const power = (i: number, off = 0.1) => {
    const on = isLit(nodes[i]);
    return on && arrive ? Math.max(strength(false, off), clamp((reveal - arrive(i)) / 0.1)) : strength(on, off);
  };
  const radius = (i: number) => {
    const since = arrive && i !== source && isLit(nodes[i]) ? (reveal - arrive(i)) / 0.26 : 0;
    return screenRadius(nodes[i], k) * (scene.swell?.[i] ?? 1) * (since > 0 && since < 1 ? 1 + 0.75 * Math.sin(Math.PI * since) * (1 - since * 0.4) : 1);
  };
  const isLit = (node: MapNode) => !lit || lit.nodes.has(node.id);
  context.clearRect(0, 0, size.w, size.h);
  context.lineCap = "round"; context.lineJoin = "round";

  paintSky(context, scene, time);
  if (years) paintYears(context, years, scene);

  // Light behind each paper. Where related papers sit close, it merges into one cloud.
  context.globalCompositeOperation = "lighter";
  if (!timeline) nodes.forEach((node, i) => {
    if (node.kind !== "paper" || !inside(spots[i], 260 * k)) return;
    const reach = 290 * k * (time ? 1 + 0.05 * Math.sin(time * 0.6 + i * 2) : 1);
    context.globalAlpha = 0.24 * opening * power(i, 0.25);
    context.drawImage(glow(hueColor(node.hue)), spots[i].x - reach, spots[i].y - reach, reach * 2, reach * 2);
  });

  // Lines, grouped by look so that a thousand of them take a handful of strokes.
  const batches = new Map<string, { path: Path2D; color: string; alpha: number; width: number }>();
  const base = { cite: timeline ? 0.13 : 0.2, theme: 0.14, topic: 0.34, link: timeline ? 0.3 : 0.5 };
  edges.forEach((edge, i) => {
    const from = nodes[edge.a], to = nodes[edge.b];
    if (!scene.edgeShown(edge) || !scene.shown(from) || !scene.shown(to)) return;
    const a = spots[edge.a], b = spots[edge.b];
    if (Math.max(a.x, b.x) < 0 || Math.min(a.x, b.x) > size.w || Math.max(a.y, b.y) < 0 || Math.min(a.y, b.y) > size.h) return;
    const on = Boolean(lit?.edges.has(i)), strong = edge.kind === "link" ? Math.round(edge.weight * 4) / 4 : 0;
    const alpha = on ? base[edge.kind] + (Math.min(0.85, base[edge.kind] * 1.6 + 0.4) - base[edge.kind]) * fade : base[edge.kind] * strength(false, 0.14);
    const key = `${edge.kind}${edge.hue}${on}${strong}`;
    let batch = batches.get(key);
    if (!batch) batches.set(key, batch = { path: new Path2D(), color: hueColor(edge.hue), alpha, width: edge.kind === "link" ? 0.7 + strong * 1.9 : edge.kind === "topic" ? 0.9 : 0.7 });
    const c = arc(a, b, edgeBend(edge, timeline));
    if (on && arrive) {
      // The part of the arc that has grown so far, counted from the end the light comes from.
      const back = edge.b === source || edge.a !== source && arrive(edge.b) < arrive(edge.a), start = back ? b : a, end = back ? a : b;
      const late = edge.a === source || edge.b === source ? 0 : arrive(back ? edge.b : edge.a), due = arrive(back ? edge.a : edge.b);
      const t = late < due ? clamp((reveal - late) / (due - late)) : Number(reveal > due), s = 1 - t;
      if (!t) return;
      batch.path.moveTo(start.x, start.y);
      batch.path.quadraticCurveTo(start.x * s + c.x * t, start.y * s + c.y * t, start.x * s * s + 2 * c.x * s * t + end.x * t * t, start.y * s * s + 2 * c.y * s * t + end.y * t * t);
      return;
    }
    batch.path.moveTo(a.x, a.y); batch.path.quadraticCurveTo(c.x, c.y, b.x, b.y);
  });
  for (const { path, color, alpha, width } of batches.values()) {
    context.globalAlpha = alpha * opening; context.strokeStyle = color; context.lineWidth = width * Math.max(0.8, Math.min(1.5, k ** 0.5));
    context.stroke(path);
  }

  if (time) paintFlow(context, scene, spots, time);

  // Cited works: size is fame, a halo marks the famous and the shared.
  nodes.forEach((node, i) => {
    if (node.kind !== "work" || !scene.shown(node) || !inside(spots[i], 30)) return;
    const { x, y } = spots[i], r = radius(i), color = hueColor(node.hue), shared = node.papers.length > 1;
    const light = power(i, 0.16) * Math.min(1, opening * 1.3) * (time ? 0.88 + 0.12 * Math.sin(time * 1.3 + i * 3.1) : 1);
    if (shared || node.r > 4.6) { const reach = r * 4.6; context.globalAlpha = (shared ? 0.5 : 0.32) * light; context.drawImage(glow(color), x - reach, y - reach, reach * 2, reach * 2); }
    context.globalAlpha = (shared ? 1 : 0.55 + Math.min(0.4, node.r / 14)) * light;
    context.fillStyle = color; context.beginPath(); context.arc(x, y, r, 0, Math.PI * 2); context.fill();
  });
  nodes.forEach((node, i) => {
    if (node.kind !== "paper" || !inside(spots[i], 90)) return;
    const { x, y } = spots[i], r = radius(i), reach = r * 4.4;
    context.globalAlpha = 0.72 * power(i, 0.12) * (time ? 0.9 + 0.1 * Math.sin(time * 0.9 + i * 2) : 1);
    context.drawImage(glow(hueColor(node.hue)), x - reach, y - reach, reach * 2, reach * 2);
  });
  context.globalCompositeOperation = "source-over";

  nodes.forEach((node, i) => {
    if (node.kind === "work" || !scene.shown(node) || !inside(spots[i], 40)) return;
    const { x, y } = spots[i], r = radius(i), color = hueColor(node.hue);
    context.globalAlpha = power(i, 0.2) * (node.kind === "topic" ? opening : 1);
    if (node.kind === "topic") {
      context.beginPath(); context.moveTo(x, y - r - 1); context.lineTo(x + r + 1, y); context.lineTo(x, y + r + 1); context.lineTo(x - r - 1, y); context.closePath();
      context.fillStyle = "#12243a"; context.fill(); context.strokeStyle = color; context.lineWidth = 1.5; context.stroke();
      return;
    }
    context.fillStyle = "#0d1b2d"; context.beginPath(); context.arc(x, y, r + 2.5, 0, Math.PI * 2); context.fill();
    context.strokeStyle = color; context.lineWidth = 1.4; context.stroke();
    context.fillStyle = color; context.beginPath(); context.arc(x, y, r - 1, 0, Math.PI * 2); context.fill();
    context.fillStyle = "#fffaf0"; context.beginPath(); context.arc(x, y, r * 0.42, 0, Math.PI * 2); context.fill();
  });
  for (const id of new Set([scene.selected, scene.hover])) {
    const i = scene.network.index.get(id);
    if (i === undefined || !scene.shown(nodes[i])) continue;
    context.globalAlpha = 1; context.strokeStyle = STARLIGHT; context.lineWidth = id === scene.selected ? 2 : 1.2;
    context.beginPath(); context.arc(spots[i].x, spots[i].y, radius(i) + 6, 0, Math.PI * 2); context.stroke();
  }
  const chosen = indexOf(scene, scene.selected);
  // One wide ring at the moment of choosing; the quiet ones after it say what is chosen.
  if (source >= 0) for (const delay of [0, 0.14]) {
    const t = clamp((reveal - delay) / 0.62);
    if (t <= 0 || t >= 1) continue;
    context.globalAlpha = (1 - t) ** 2 * 0.75; context.strokeStyle = hueColor(nodes[source].hue); context.lineWidth = 2.4 * (1 - t) + 0.4;
    context.beginPath(); context.arc(spots[source].x, spots[source].y, radius(source) + 6 + (1 - (1 - t) ** 3) * 120, 0, Math.PI * 2); context.stroke();
  }
  if (time && chosen >= 0 && scene.shown(nodes[chosen])) for (const start of [0, 0.5]) {
    const t = (time * 0.42 + start) % 1;
    context.globalAlpha = (1 - t) ** 2 * 0.6; context.strokeStyle = hueColor(nodes[chosen].hue); context.lineWidth = 1.5;
    context.beginPath(); context.arc(spots[chosen].x, spots[chosen].y, screenRadius(nodes[chosen], k) + 6 + t * 30, 0, Math.PI * 2); context.stroke();
  }
  const boxes = paintLabels(context, { ...scene, opening: scene.naming ?? opening }, still, isLit, (i, off) => power(i, off), strength);
  context.globalAlpha = 1;
  return boxes;
}

const indexOf = (scene: Scene, id: string) => scene.network.index.get(id) ?? -1;

function paintYears(context: CanvasRenderingContext2D, years: YearColumn[], { camera, size, opening, top = 0 }: Scene) {
  let last = -Infinity;
  context.textAlign = "center"; context.textBaseline = "alphabetic";
  for (const { year, left, right } of [...years].reverse()) {
    const x = (left + right) / 2 * camera.k + camera.x;
    if (x < -40 || x > size.w + 40) continue;
    const named = Math.abs(last - x) > 46 || last === -Infinity;
    context.globalAlpha = (named ? 0.13 : 0.05) * opening; context.strokeStyle = STARLIGHT; context.lineWidth = 1;
    context.beginPath(); context.moveTo(x, top + 46); context.lineTo(x, size.h); context.stroke();
    if (!named) continue;
    context.globalAlpha = 0.8 * opening; context.fillStyle = STARLIGHT; context.font = `500 13px ${SANS}`;
    context.fillText(String(year), x, top + 34);
    last = x;
  }
}

/** Names go in by importance and only where there is room, so zooming in keeps revealing more of them. */
function paintLabels(context: CanvasRenderingContext2D, scene: Scene, spots: Point[], isLit: (node: MapNode) => boolean, power: (i: number, off: number) => number, strength: (on: boolean, off?: number) => number): LabelBox[] {
  const { network: { nodes, edges, index }, camera, size, lit, fade, opening, years } = scene;
  const taken: Bounds[] = [], boxes: LabelBox[] = [];
  const free = (box: Bounds) => box.left > 4 && box.right < size.w - scene.covered - 4 && box.top > 4 && box.bottom < size.h - 4
    && !taken.some(other => box.left < other.right && box.right > other.left && box.top < other.bottom && box.bottom > other.top);
  const write = (text: string, x: number, y: number, color: string, halo = 4) => {
    context.strokeStyle = "rgb(13 28 46 / 72%)"; context.lineWidth = halo; context.strokeText(text, x, y);
    context.fillStyle = color; context.fillText(text, x, y);
  };
  nodes.forEach((node, i) => { if (node.kind === "paper") { const r = screenRadius(node, camera.k) + 4, p = spots[i]; taken.push({ left: p.x - r, right: p.x + r, top: p.y - r, bottom: p.y + r }); } });

  const zoom = camera.k / scene.fitScale;
  context.textBaseline = "middle";
  // Names of the groups, set like constellation names: large, spaced, above their members.
  if (!years) for (const group of scene.groups) {
    const members = group.papers.map(id => spots[index.get(id)!]);
    const x = members.reduce((sum, p) => sum + p.x, 0) / members.length, top = Math.min(...members.map(p => p.y));
    const font = `600 25px ${SERIF}`;
    context.letterSpacing = "3px";
    const width = measure(context, font, group.label);
    const spot = [top - 62, top - 92, top - 122, top - 40].map(y => ({ left: x - width / 2, right: x + width / 2, top: y - 16, bottom: y + 16 })).find(free);
    if (spot) {
      const on = !lit || group.papers.some(id => lit.nodes.has(id));
      context.font = font; context.textAlign = "center"; context.globalAlpha = 0.95 * opening * strength(on, 0.15);
      write(group.label, x, (spot.top + spot.bottom) / 2, hueColor(group.hue), 6);
      taken.push(spot); boxes.push({ ...spot, id: group.id });
    }
    context.letterSpacing = "0px";
  }

  // Reasons sit on the lines of the paper being looked at.
  if (lit && fade > 0.5) {
    context.font = `500 12px ${SANS}`; context.textAlign = "center";
    const named = [...lit.edges].filter(i => edges[i].kind === "link" && scene.edgeShown(edges[i]));
    if (named.length <= 12) for (const i of named) {
      const a = spots[edges[i].a], b = spots[edges[i].b], c = arc(a, b, edgeBend(edges[i], Boolean(years))), text = scene.linkText(edges[i].id!);
      const x = (a.x + 2 * c.x + b.x) / 4, y = (a.y + 2 * c.y + b.y) / 4, w = measure(context, context.font, text) / 2 + 9;
      const box = { left: x - w, right: x + w, top: y - 12, bottom: y + 12 };
      if (!free(box)) continue;
      context.globalAlpha = fade; context.fillStyle = "#1c3350"; context.strokeStyle = "rgb(246 236 212 / 45%)"; context.lineWidth = 1;
      context.beginPath(); context.roundRect(box.left, box.top, w * 2, 24, 12); context.fill(); context.stroke();
      context.fillStyle = STARLIGHT; context.fillText(text, x, y + 0.5);
      taken.push(box); boxes.push({ ...box, id: edges[i].id! });
    }
  }

  const focused = Boolean(lit) && fade > 0.5;
  const order = nodes.map((node, i) => ({ node, i })).filter(({ node }) => scene.shown(node))
    .sort((a, b) => Number(b.node.id === scene.selected) - Number(a.node.id === scene.selected) || (focused ? Number(isLit(b.node)) - Number(isLit(a.node)) : 0) || b.node.rank - a.node.rank || a.i - b.i);
  // The fitted map names only landmarks among the references. Room for more grows with the zoom.
  let works = focused ? scene.named ?? 26 : Math.round(12 * Math.min(40, zoom ** 2.2)), topics = focused ? 30 : Math.round(26 * zoom ** 2);
  for (const { node, i } of order) {
    const p = spots[i], on = isLit(node);
    if (p.x < -60 || p.y < -60 || p.x > size.w + 60 || p.y > size.h + 60) continue;
    if (focused && !on && node.kind !== "paper") continue;
    if (node.kind === "work" && works <= 0 || node.kind === "topic" && topics <= 0) continue;
    const paper = node.kind === "paper", topic = node.kind === "topic";
    const font = paper ? `600 14px ${SANS}` : topic ? `500 13px ${SANS}` : `400 12px ${SANS}`, line = paper ? 18 : 16;
    const lines = paper ? wrap(context, font, node.label, 168) : wrap(context, font, node.label, 178).slice(0, 1).map((text, _, all) => all[0] !== node.label && !text.endsWith("…") ? `${text}…` : text);
    const w = Math.max(...lines.map(text => measure(context, font, text))), h = lines.length * line, r = screenRadius(node, camera.k) + (paper ? 7 : 5);
    const below = { x: p.x, y: p.y + r + h / 2, align: "center" }, above = { x: p.x, y: p.y - r - h / 2, align: "center" };
    const right = { x: p.x + r, y: p.y, align: "left" }, left = { x: p.x - r, y: p.y, align: "right" };
    const options = years && paper ? [right, left] : paper ? [below, above, right, left] : [right, left, below, above];
    for (const { x, y, align } of options) {
      const edge = align === "center" ? x - w / 2 : align === "left" ? x : x - w;
      const box = { left: edge - 3, right: edge + w + 3, top: y - h / 2 - 1, bottom: y + h / 2 + 1 };
      if (!free(box)) continue;
      taken.push(box); boxes.push({ ...box, id: node.id });
      context.font = font; context.textAlign = align as CanvasTextAlign;
      context.globalAlpha = opening * power(i, 0.3) * (paper ? 1 : topic ? 0.95 : 0.78);
      lines.forEach((text, n) => write(text, x, y + (n - (lines.length - 1) / 2) * line, paper ? "#fffaf0" : topic ? hueColor(node.hue) : "#d5deea", paper ? 4 : 3));
      if (node.kind === "work") works--; else if (topic) topics--;
      break;
    }
  }
  return boxes;
}

/** The thing under the pointer: a name, a point, or a line between two papers. */
export function pick(p: Point, scene: Scene, boxes: LabelBox[]): string {
  const { network: { nodes, edges }, points, camera, years } = scene;
  const at = (i: number) => ({ x: points[i].x * camera.k + camera.x, y: points[i].y * camera.k + camera.y });
  let best = "", near = Infinity;
  nodes.forEach((node, i) => {
    if (!scene.shown(node)) return;
    const spot = at(i), r = screenRadius(node, camera.k), distance = Math.hypot(spot.x - p.x, spot.y - p.y) - r;
    if (distance < (node.kind === "paper" ? 5 : 6) && distance < near) { near = distance; best = node.id; }
  });
  if (best) return best;
  const box = boxes.find(item => p.x > item.left && p.x < item.right && p.y > item.top && p.y < item.bottom);
  if (box) return box.id;
  near = 6;
  for (const edge of edges) {
    if (edge.kind !== "link" || !scene.edgeShown(edge)) continue;
    const a = at(edge.a), b = at(edge.b), c = arc(a, b, edgeBend(edge, Boolean(years)));
    for (let t = 0.04; t < 1; t += 0.04) {
      const x = (1 - t) ** 2 * a.x + 2 * t * (1 - t) * c.x + t * t * b.x, y = (1 - t) ** 2 * a.y + 2 * t * (1 - t) * c.y + t * t * b.y;
      const distance = Math.hypot(x - p.x, y - p.y);
      if (distance < near) { near = distance; best = edge.id!; }
    }
  }
  return best;
}
