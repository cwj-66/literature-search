import type { EntityEdge, EntityNode } from "./graphData";

type Item = Pick<EntityNode, "id" | "kind" | "label">;
type Edge = Pick<EntityEdge, "source" | "target" | "relation">;
type Position = { x: number; y: number };
export type Mark = Position & {
  width: number;
  size: number;
  rows: number;
  hub: boolean;
  side?: 1 | -1;
  inside?: boolean;
  above?: boolean;
  caption?: string;
  shared?: boolean;
};
type Box = { left: number; right: number; top: number; bottom: number };
export function bounds(m: Mark): Box {
  if (m.side) {
    const r = m.size / 2,
      half = Math.max(r, m.rows * 9);
    return {
      left: m.x - r - (m.side < 0 ? m.width + 10 : 0),
      right: m.x + r + (m.side > 0 ? m.width + 10 : 0),
      top: m.y - half,
      bottom: m.y + half,
    };
  }
  const text = m.rows && !m.inside ? 7 + m.rows * 18 : 0;
  return {
    left: m.x - m.width / 2,
    right: m.x + m.width / 2,
    top: m.y - m.size / 2 - (m.above ? text : 0),
    bottom: m.y + m.size / 2 + (m.above ? 0 : text),
  };
}
export function separated(a: Box, b: Box, gap: number) {
  return a.right + gap < b.left || a.left > b.right + gap || a.bottom + gap < b.top || a.top > b.bottom + gap;
}

const dist = (a: Position, b: Position) => Math.hypot(a.x - b.x, a.y - b.y);
const tau = Math.PI * 2;
const identity = (a: Item, b: Item) => (a.id < b.id ? -1 : Number(a.id > b.id));

// Use the descriptive first clause on the map. The title itself, the inspector,
// search and the hover readout keep the original bibliographic information.
function caption(n: Item) {
  if (n.kind !== "paper") return n.label;
  const first = n.label.split(/[:：]|\s(?:using|for|with|via|in)\s/i)[0].trim();
  return first.length >= 5 ? first : n.label;
}

// Position the paper network first. Each shared entity has only one location,
// even if it is linked from every paper. Single-owner leaves fill the free
// space around that network, without exerting force on the paper positions.
export function mapLayout<T extends Item, E extends Edge>(
  points: T[],
  lines: E[],
  w: number,
  h: number,
  all: boolean,
  selected = "",
  query = "",
) {
  const marks = new Map<string, Mark>();
  const nodes = new Map(points.map((n) => [n.id, n]));
  const neighbors = new Map(points.map((n) => [n.id, new Set<string>()]));
  for (const e of lines) {
    if (e.source === e.target || !nodes.has(e.target) || !nodes.has(e.source)) continue;
    neighbors.get(e.source)!.add(e.target);
    neighbors.get(e.target)!.add(e.source);
  }
  const adjacent = (id: string) => neighbors.get(id)!;
  const degree = (n: T) => adjacent(n.id).size;
  const focus = !all ? nodes.get(selected) : undefined;
  const scope = points.filter((n) => !focus || n === focus || adjacent(focus.id).has(n.id));
  const papers = scope.filter((n) => n.kind === "paper");
  if (!w || !h || (!papers.length && !focus)) return { marks, edges: [] as E[] };
  const term = query.trim().toLowerCase();
  const matches = (n: T) => !!term && n.label.toLowerCase().includes(term);
  const topics = scope
    .filter((n) => n.kind === "keyword" && degree(n) > 1)
    .sort((a, b) => degree(b) - degree(a) || identity(a, b));
  const byDegree = (a: T, b: T) => degree(b) - degree(a) || identity(a, b);
  papers.sort(byDegree);
  const root = focus ?? (papers.length === 1 ? papers[0] : topics[0]);
  const peers = papers.filter((n) => n !== root);
  // Keep shared topics close. Walk the strongest specific link before
  // following weaker similarity edges or the general collection topic.
  const affinity = (a: T, b: T) =>
    Number(adjacent(a.id).has(b.id)) * 2 +
    [...adjacent(a.id)].reduce((sum, id) => sum + (adjacent(b.id).has(id) ? 4 / adjacent(id).size : 0), 0);
  const ring: T[] = [];
  while (peers.length) {
    const prev = ring.at(-1);
    if (prev) peers.sort((a, b) => affinity(prev, b) - affinity(prev, a) || byDegree(a, b));
    ring.push(peers.shift()!);
  }
  const sparse = papers.length <= 8;
  const compact = w < 660 || h < 340;
  const margin = Math.max(4, Math.min(w, h) * 0.032);
  const W = Math.max(1, w - 2 * margin),
    H = Math.max(1, h - 2 * margin);
  const within = (b: Box) => b.left >= -W / 2 && b.right <= W / 2 && b.top >= -H / 2 && b.bottom <= H / 2;
  const reserved: Box[] = [];
  const placed: Mark[] = [];
  const fits = (m: Mark, gap: number) => {
    const b = bounds(m);
    return within(b) && reserved.every((v) => separated(b, v, gap));
  };
  function put(n: T, m: Mark) {
    marks.set(n.id, m);
    reserved.push(bounds(m));
    placed.push(m);
  }
  const textWidth = (s: string, max: number) =>
    Math.min(
      max,
      Math.max(54, Math.ceil(12 + Array.from(s).reduce((v, c) => v + (c.charCodeAt(0) > 255 ? 15 : 7.8), 0))),
    );
  const paperWidth = Math.min(244, W * (compact ? 0.44 : 0.26));
  const names = new Map(scope.map((n) => [n, caption(n)]));
  const showName = (n: T) => {
    const title = names.get(n)!;
    if (n.kind !== "paper" || papers.filter((p) => names.get(p) === title).length === 1) return title;
    return n.label;
  };
  function center(n: T) {
    const inside = n.kind !== "paper" && /^[\w-]{1,5}$/.test(n.label);
    const size = inside ? (compact ? 45 : 62) : compact ? 28 : 40;
    const m: Mark = {
      x: 0,
      y: 0,
      hub: true,
      size,
      inside,
      rows: inside ? 1 : 2,
      width: inside ? size : Math.min(W, compact ? 160 : 240),
      caption: showName(n),
    };
    if (fits(m, 0)) put(n, m);
  }
  // A single paper forms two readable branches. Keep bylines in the source
  // order and direct the text outwards, away from every connecting line.
  if (root?.kind === "paper" && (focus || papers.length === 1) && W >= 690) {
    const leaves = scope.filter((n) => n !== root && adjacent(root.id).has(n.id));
    const byline = leaves.filter((n) => n.kind === "author");
    const other = leaves.filter((n) => n.kind !== "author");
    const groups = [byline, other];
    if (!byline.length || !other.length) {
      const allLeaves = [...byline, ...other];
      const mid = Math.ceil(allLeaves.length / 2);
      groups[0] = allLeaves.slice(0, mid);
      groups[1] = allLeaves.slice(mid);
    }
    const heights = groups.map((g) => g.reduce((v, n) => v + (n.kind === "paper" ? 49 : 28), 0));
    if (leaves.length + 1 === scope.length && Math.max(...heights) <= H) {
      put(root, { x: 0, y: -20, width: Math.min(280, W * 0.31), size: 44, rows: 3, hub: true });
      groups.forEach((branch, i) => {
        const side = i ? 1 : -1;
        const spacing = Math.min(1.95, (H * 0.99) / Math.max(1, heights[i]));
        let y = (-heights[i] * spacing) / 2;
        for (const n of branch) {
          const page = n.kind === "paper";
          const step = (page ? 49 : 28) * spacing;
          const yMid = y + step * 0.5;
          const r = page ? 14 : n.kind === "author" ? 5 : 7;
          const preferred = W * 0.29 - Math.pow(yMid / H, 2) * W * 0.32;
          const x = Math.max(W * 0.185, Math.min(preferred, W / 2 - (page ? 226 : 180)));
          const width = Math.min(page ? 255 : 220, W / 2 - x - r - 12);
          put(n, {
            x: x * side,
            y: yMid,
            size: r * 2,
            width,
            rows: page ? 2 : 1,
            side,
            hub: false,
            caption: page ? showName(n) : n.label,
          });
          y += step;
        }
      });
      return {
        marks,
        edges: lines.filter(
          (e) => (e.source === root.id || e.target === root.id) && marks.has(e.source) && marks.has(e.target),
        ),
      };
    }
  }
  if (root) center(root);
  const count = ring.length;
  const portrait = H > W;
  const radiusX = W * (compact ? 0.315 : 0.323);
  const radiusY = H * (compact ? 0.337 : 0.302);
  const spin = Math.PI + (portrait ? Math.PI / 2 : 0) + (count >= 3 ? 0.115 : 0);
  const cap = (v: number, limit: number) => Math.sign(v) * Math.min(Math.abs(v), Math.max(0, limit));
  for (const [i, n] of ring.entries()) {
    // The largest paper has room for its byline along the long axis.
    // Use a phyllotactic interior for larger collections instead of stacking rings.
    const angle = spin + (sparse ? (tau * i) / count : 2.399963 * i);
    const radius = sparse ? 1 : 0.35 + Math.sqrt((i + 0.5) / count) * 0.98;
    const x = Math.cos(angle) * radiusX * radius;
    const y = Math.sin(angle) * radiusY * radius;
    const size = compact ? 23 : sparse ? 34 : 22;
    const title = showName(n);
    const max = Math.min(paperWidth, Math.max(75, 12 + textWidth(title, paperWidth)));
    const rows = title.length >= 14 ? 2 : 1;
    let done = false;
    for (const width of [max, max * 0.78, max * 0.54]) {
      if (done || width < 54) break;
      for (const above of [y < -size, y >= -size]) {
        const extra = rows * 18 + 7;
        const mark: Mark = {
          x: cap(x, (W - width) / 2),
          y: Math.max(
            -H / 2 + size / 2 + (above ? extra : 0),
            Math.min(H / 2 - size / 2 - (above ? 0 : extra), y),
          ),
          size,
          above,
          rows,
          hub: false,
          width,
          caption: title,
        };
        if (fits(mark, 6)) {
          put(n, mark);
          done = true;
          break;
        }
      }
    }
    if (!done) {
      const m = { x, y, hub: false, width: 16, size: 16, rows: 0 };
      if (fits(m, 5)) put(n, m);
    }
  }

  // Shared subjects sit between their owners. Use low discrepancy samples
  // around this centroid, scoring clearance from other branches and lines.
  const ownersOf = (n: T) =>
    [...adjacent(n.id)].flatMap((id) => {
      const m = marks.get(id);
      return m ? [m] : [];
    });
  const anchors = [...placed];
  const shared = (n: T) => !focus && degree(n) > 1;
  const important = (n: T) => n.kind === "paper" || shared(n) || matches(n);
  const rest = scope.filter((n) => !marks.has(n.id) && (important(n) || all || focus || papers.length === 1));
  rest.sort(
    (a, b) =>
      Number(important(b)) - Number(important(a)) ||
      Number(b.kind === "keyword") - Number(a.kind === "keyword") ||
      byDegree(a, b),
  );
  const spread = Math.max(17, Math.min(56, Math.sqrt((W * H) / Math.max(1, scope.length)) * 0.54));
  const gap = Math.max(1.5, Math.min(9, spread * 0.17));
  for (const [i, n] of rest.entries()) {
    const owners = ownersOf(n);
    const owner = owners[0];
    const center = {
      x: owners.reduce((v, o) => v + o.x, 0) / Math.max(1, owners.length),
      y: owners.reduce((v, o) => v + o.y, 0) / Math.max(1, owners.length),
    };
    const branch = owners.length > 1;
    const title = showName(n);
    const priority = important(n);
    const size =
      n.kind === "paper" ? 16 : branch ? 15 : n.kind === "venue" ? 12 : n.kind === "author" ? 9 : 11;
    const label = textWidth(title, compact ? 95 : 152);
    const angle = i * 1.607;
    const reach =
      owner && !branch
        ? Math.min(200, spread * (2.8 + Math.sqrt(degree(nodes.get([...adjacent(n.id)][0])!)) * 0.24))
        : Math.min(W, H) * 0.55;
    let best: Mark | undefined;
    let score = -Infinity;
    const samples = priority ? 360 : 168;
    for (let j = 0; j < samples; j++) {
      const theta = angle + j * 2.399963;
      const radius = Math.sqrt(j / samples) * reach;
      const x = center.x + Math.cos(theta) * radius,
        y = center.y + Math.sin(theta) * radius;
      const m: Mark = { x, y, size, rows: 0, width: size, shared: branch, hub: false };
      if (!fits(m, gap)) continue;
      let space = spread * 1.22;
      for (const p of placed) space = Math.min(space, dist(p, m) - p.size * 0.5);
      let quality = space * 2.25 - radius * (branch ? 0.75 : 0.31);
      if (owner && !branch) {
        const ux = (x - owner.x) / radius,
          uy = (y - owner.y) / radius;
        for (const p of anchors) {
          if (p !== owner && dist(p, m) < radius + 12) quality -= 44;
        }
        // Do not let two short branches lie on the same ray.
        for (const p of placed) {
          if (p === owner || Math.abs(p.x - owner.x) > reach + 24 || Math.abs(p.y - owner.y) > reach + 24)
            continue;
          const dx = p.x - owner.x,
            dy = p.y - owner.y;
          if (dx * ux + dy * uy > 0 && Math.abs(dx * uy - dy * ux) < 13) quality -= 32;
        }
        if (
          owner.rows &&
          !owner.inside &&
          (y - owner.y) * (owner.above ? -1 : 1) > 0 &&
          (Math.abs(x - owner.x) * (0.5 * owner.size + 9)) / Math.abs(y - owner.y) < owner.width / 2
        )
          quality -= 34;
      }
      if (priority || (focus && !compact) || papers.length === 1) {
        for (const above of [y < center.y, y >= center.y]) {
          const labeled = { ...m, above, rows: 1, width: label, caption: title };
          if (fits(labeled, gap)) {
            Object.assign(m, labeled);
            quality += 110;
            break;
          }
        }
      }
      if (quality > score) {
        score = quality;
        best = m;
      }
    }
    if (best) put(n, best);
  }
  // If a very small viewport or dense area could not accommodate a
  // peripheral node, use any remaining free space before giving up labels.
  for (const n of rest) {
    if (marks.has(n.id)) continue;
    let best: Mark | undefined;
    const owner = ownersOf(n)[0] ?? { x: 0, y: 0 };
    for (let y = -H / 2 + 4; y < H / 2; y += 10)
      for (let x = -W / 2 + 4; x < W / 2; x += 10) {
        const m = { x, y, size: 7, width: 7, rows: 0, hub: false };
        if (fits(m, 1) && (!best || dist(m, owner) < dist(best, owner))) best = m;
      }
    if (best) put(n, best);
  }
  if (rest.some((n) => !marks.has(n.id))) {
    const entries = scope.filter((n) => n === root || papers.includes(n) || rest.includes(n));
    const across = Math.max(1, Math.ceil(Math.sqrt((entries.length * W) / H)));
    const down = Math.ceil(entries.length / across);
    marks.clear();
    for (const [i, n] of entries.entries()) {
      const size = Math.min((W / across) * 0.75, (H / down) * 0.75, n.kind === "paper" ? 15 : 8);
      marks.set(n.id, {
        x: W * (((i % across) + 0.5) / across - 0.5),
        y: H * ((Math.floor(i / across) + 0.5) / down - 0.5),
        width: size,
        rows: 0,
        size,
        hub: n === root,
      });
    }
  }
  const edges = lines.filter(
    (e) =>
      marks.has(e.source) &&
      marks.has(e.target) &&
      (!focus || e.source === focus.id || e.target === focus.id),
  );
  return { marks, edges };
}

// Score the same quadratic curves that the canvas draws and hit-tests.
// Start with the subject spokes, then route secondary links away from
// those paths. Overlapping strokes otherwise imply a false connection.
export function mapCurves<E extends Edge>(marks: Map<string, Mark>, edges: E[], w: number, h: number) {
  const bends = new Map<E, number>();
  const obstacles = Array.from(marks.values(), (m) => {
    const b = bounds(m);
    return { ...b, m };
  });
  const paths = new Map<Mark, number[]>();
  const weight = (e: E) =>
    e.relation === "cites" || marks.get(e.target)?.hub
      ? 3
      : marks.get(e.target)?.shared
        ? 2
        : e.relation === "similar"
          ? 1
          : 0;
  function record(m: Mark, angle: number) {
    const list = paths.get(m) ?? [];
    list.push(angle);
    paths.set(m, list);
  }
  for (const e of [...edges].sort((a, b) => weight(b) - weight(a))) {
    const a = marks.get(e.source)!,
      b = marks.get(e.target)!;
    const dx = b.x - a.x,
      dy = b.y - a.y,
      direct = Math.atan2(dy, dx);
    if (b.side) {
      bends.set(e, (-dy / Math.max(50, Math.abs(dx))) * 0.1 * b.side);
      continue;
    }
    const steps = Math.min(46, Math.max(9, Math.ceil(Math.hypot(dx, dy) / 12)));
    let min = Infinity,
      best = 0;
    const preference = e.relation === "cites" ? 0 : e.relation === "similar" ? 0.13 : 0.05;
    if (!b.shared && !b.hub && b.size <= 12) {
      bends.set(e, 0.045);
      continue;
    }
    const candidates = [preference, -preference, 0, 0.135, -0.135, 0.23, -0.23, 0.32, -0.32];
    for (const bend of candidates) {
      let cost = Math.abs(bend - preference) * 16 + Math.abs(bend) * 10;
      const shift = Math.atan(2 * bend);
      for (const [node, angle] of [
        [a, direct - shift],
        [b, direct + Math.PI + shift],
      ] as const) {
        for (const prev of paths.get(node) ?? []) {
          const delta = Math.cos(angle - prev);
          if (delta > 0.991) cost += (delta - 0.991) * 950;
        }
      }
      for (let i = 1; i < steps && cost < min; i++) {
        const t = i / steps,
          d = 2 * t * (1 - t) * bend;
        const x = a.x + t * dx + dy * d,
          y = a.y + t * dy - dx * d;
        if (Math.abs(x) > w / 2 - 4 || Math.abs(y) > h / 2 - 4) {
          cost += 500;
          break;
        }
        for (const { m, top, bottom, left, right } of obstacles) {
          if (x < left - 4 || x > right + 4 || y < top - 4 || y > bottom + 4) continue;
          if (m === a || m === b) {
            if (m.inside || !m.rows || (y - m.y) * (m.above ? -1 : 1) <= m.size * 0.5 + 4) continue;
            cost += 6;
          } else {
            cost += Math.hypot(x - m.x, y - m.y) < m.size * 0.5 + 5 ? 100 : 14;
          }
        }
      }
      if (cost < min) {
        min = cost;
        best = bend;
      }
      if (!min) break;
    }
    bends.set(e, best);
    record(a, direct - Math.atan(2 * best));
    record(b, direct + Math.PI + Math.atan(2 * best));
  }
  return bends;
}
