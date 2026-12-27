import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type SimulationLinkDatum, type SimulationNodeDatum } from "d3-force";
import type { MapEdge, PaperNetwork } from "./paperMap";

/** Where everything goes. Deterministic: the same papers always produce the same map. */
export interface Point { x: number; y: number }
export interface Bounds { left: number; top: number; right: number; bottom: number }
export interface YearColumn { year: number; left: number; right: number }
export interface MapLayout { points: Point[]; bounds: Bounds; years?: YearColumn[] }
interface Body extends SimulationNodeDatum { i: number; x: number; y: number }
type Spring = SimulationLinkDatum<Body> & { edge: MapEdge };

/** Evenly scattered but repeatable values in 0…1. */
const scatter = (i: number) => (i * 0.61803398875) % 1;

function boundsOf(points: Point[], pad: number): Bounds {
  if (!points.length) return { left: -100, top: -100, right: 100, bottom: 100 };
  const xs = points.map(p => p.x), ys = points.map(p => p.y);
  return { left: Math.min(...xs) - pad, right: Math.max(...xs) + pad, top: Math.min(...ys) - pad, bottom: Math.max(...ys) + pad };
}

/** Papers hold their references around them; shared references and topics pull related papers together. */
export function starLayout({ nodes, edges }: PaperNetwork, aspect: number): MapLayout {
  const papers = nodes.filter(node => node.kind === "paper");
  // Papers start on an ellipse in colour order, so related ones begin side by side.
  const order = [...papers].sort((a, b) => a.hue - b.hue || a.id.localeCompare(b.id));
  const start = new Map(order.map((node, i) => {
    const angle = i / Math.max(1, order.length) * Math.PI * 2 - Math.PI / 2, reach = papers.length > 1 ? 120 * Math.sqrt(papers.length) : 0;
    return [node.id, { x: Math.cos(angle) * reach * aspect, y: Math.sin(angle) * reach }];
  }));
  const bodies: Body[] = nodes.map((node, i) => {
    const homes = node.papers.map(id => start.get(id)!), n = Math.max(1, homes.length);
    const x = homes.reduce((sum, p) => sum + p.x, 0) / n, y = homes.reduce((sum, p) => sum + p.y, 0) / n;
    if (node.kind === "paper") return { i, x, y };
    const angle = scatter(i) * Math.PI * 2, reach = 30 + scatter(i * 7 + 3) * 80;
    return { i, x: x + Math.cos(angle) * reach, y: y + Math.sin(angle) * reach };
  });
  const cited = new Map<string, number>();
  for (const node of nodes) if (node.kind === "work") for (const id of node.papers) cited.set(id, (cited.get(id) ?? 0) + 1);
  const springs: Spring[] = edges.map(edge => ({ source: bodies[edge.a], target: bodies[edge.b], edge }));
  const own = (edge: MapEdge) => nodes[edge.b].papers.length === 1;
  const simulation = forceSimulation(bodies).stop()
    .force("link", forceLink<Body, Spring>(springs)
      .distance(({ edge }) => {
        if (edge.kind === "link") return 330 - edge.weight * 110;
        if (edge.kind === "topic") return 120;
        if (edge.kind === "theme") return 80;
        // The more a paper cites, the wider its halo. Uneven distances keep it from becoming a ring.
        const halo = 46 + Math.sqrt(cited.get(nodes[edge.a].id) ?? 1) * 9;
        return own(edge) ? halo * (0.45 + scatter(edge.b * 3 + 1) * 0.95) : halo * 1.3;
      })
      .strength(({ edge }) => edge.kind === "link" ? 0.03 + edge.weight * 0.1 : edge.kind === "topic" ? 0.05 : edge.kind === "theme" ? 0.025 : own(edge) ? 0.55 : 0.16))
    .force("charge", forceManyBody<Body>().strength(body => ({ paper: -900, topic: -240, work: -22 })[nodes[body.i].kind]).distanceMax(900))
    .force("collide", forceCollide<Body>(body => { const node = nodes[body.i]; return node.r + (node.kind === "paper" ? 16 : node.kind === "topic" ? 13 : 2.4); }).strength(0.8))
    .force("x", forceX<Body>(0).strength(body => (nodes[body.i].kind === "paper" ? 0.05 : 0.018) / aspect))
    .force("y", forceY<Body>(0).strength(body => (nodes[body.i].kind === "paper" ? 0.05 : 0.018) * aspect));
  simulation.tick(nodes.length > 1200 ? 170 : 280);
  const points = bodies.map(({ x, y }) => ({ x, y }));
  return { points, bounds: boundsOf(points, 30) };
}

/** Everything by year of publication, left to right. The collected papers stand at the right as evenly spaced rows. */
export function timeLayout({ nodes }: PaperNetwork, aspect: number): MapLayout {
  const count = new Map<number, number>();
  for (const node of nodes) if (node.at !== null) { const year = Math.floor(node.at); count.set(year, (count.get(year) ?? 0) + (node.kind === "paper" ? 6 : 1)); }
  const total = [...count.values()].reduce((sum, n) => sum + n, 0), height = Math.max(640, Math.sqrt(total) * 34), width = height * aspect;
  // Most works are recent. A column grows with the square root of its size, so early years keep some room.
  const scale = width / Math.max(1, [...count.values()].reduce((sum, n) => sum + 1.2 + Math.sqrt(n), 0));
  const years: YearColumn[] = [];
  let x = 0;
  for (const [year, n] of [...count].sort((a, b) => a[0] - b[0])) { const w = (1.2 + Math.sqrt(n)) * scale; years.push({ year, left: x, right: x + w }); x += w; }
  const column = new Map(years.map(item => [item.year, item]));
  const papers = nodes.filter(node => node.kind === "paper").sort((a, b) => a.hue - b.hue || (a.at ?? 0) - (b.at ?? 0) || a.id.localeCompare(b.id));
  const row = new Map(papers.map((node, i) => [node.id, ((i + 0.5) / papers.length - 0.5) * height * 0.94]));
  const place = (at: number | null, share: number) => {
    const item = at === null ? undefined : column.get(Math.floor(at));
    return item ? item.left + (item.right - item.left) * (0.12 + share * 0.76) : -60;
  };
  const target = nodes.map((node, i) => node.kind === "paper"
    ? { x: place(node.at, node.at === null ? 0 : node.at % 1), y: row.get(node.id)! }
    : { x: place(node.at, scatter(i)), y: (node.papers.reduce((sum, id) => sum + row.get(id)!, 0) / Math.max(1, node.papers.length)) * 0.9 + (scatter(i * 5 + 2) - 0.5) * height * 0.34 });
  const bodies: Body[] = target.map((p, i) => nodes[i].kind === "paper" ? { i, ...p, fx: p.x, fy: p.y } : { i, ...p });
  const moving = bodies.filter(body => nodes[body.i].kind !== "topic");
  forceSimulation(moving).stop()
    .force("x", forceX<Body>(body => target[body.i].x).strength(0.32))
    .force("y", forceY<Body>(body => target[body.i].y).strength(0.05))
    .force("collide", forceCollide<Body>(body => nodes[body.i].r + (nodes[body.i].kind === "paper" ? 9 : 2.6)).strength(0.9))
    .tick(160);
  const points = bodies.map(body => ({ x: body.x, y: body.y }));
  const seen = points.filter((_, i) => nodes[i].kind !== "topic" && (nodes[i].at !== null || nodes[i].kind === "paper"));
  const area = boundsOf(seen, 26);
  return { points, years, bounds: { ...area, top: area.top - 34 } };
}

export interface Insets { left: number; top: number; right: number; bottom: number }
export function fitCamera(bounds: Bounds, view: { w: number; h: number }, inset: Insets, max = 1.6) {
  const w = Math.max(80, view.w - inset.left - inset.right), h = Math.max(80, view.h - inset.top - inset.bottom);
  const k = Math.min(max, w / Math.max(1, bounds.right - bounds.left), h / Math.max(1, bounds.bottom - bounds.top));
  return { k, x: inset.left + w / 2 - (bounds.left + bounds.right) / 2 * k, y: inset.top + h / 2 - (bounds.top + bounds.bottom) / 2 * k };
}
