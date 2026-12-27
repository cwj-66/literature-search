import type { CanvasCamera } from "./canvasGestures";
import type { PaperNetwork } from "./paperMap";
import type { Point } from "./paperMapLayout";

/** How the star chart moves: the camera, the pull of a dragged star, and the bounce of what was pulled. No DOM, no React. */

/** A camera on its way. It starts gently from whatever speed it has and never overshoots. */
export interface Flight { at: CanvasCamera; speed: CanvasCamera; aim: CanvasCamera; /** Larger arrives sooner. */ rate: number }
const PARTS = ["x", "y", "k"] as const;

export const resting = (at: CanvasCamera): Flight => ({ at, speed: { x: 0, y: 0, k: 0 }, aim: at, rate: 8 });

/** One step of a critically damped spring. Returns whether the camera is still moving. */
export function fly(flight: Flight, dt: number): boolean {
  const { at, speed, aim, rate } = flight, decay = Math.exp(-rate * dt);
  const next = { ...at }, pace = { ...speed };
  for (const part of PARTS) {
    const gap = at[part] - aim[part], push = (speed[part] + rate * gap) * dt;
    next[part] = aim[part] + (gap + push) * decay;
    pace[part] = (speed[part] - rate * push) * decay;
  }
  const near = Math.abs(next.x - aim.x) + Math.abs(next.y - aim.y) < 0.4 && Math.abs(next.k / aim.k - 1) < 0.0006 && Math.abs(pace.x) + Math.abs(pace.y) < 6;
  flight.at = near ? aim : next;
  flight.speed = near ? { x: 0, y: 0, k: 0 } : pace;
  return !near;
}

/** Pixels per second; a harder throw goes no further. */
const FASTEST = 1500;
/** Letting go of the sky while it moves: it glides on and slows down. */
export function coast(flight: Flight, pace: { x: number; y: number }) {
  const slow = Math.min(1, FASTEST / Math.max(1, Math.hypot(pace.x, pace.y))), x = pace.x * slow, y = pace.y * slow;
  flight.rate = 5.5;
  flight.speed = { x, y, k: 0 };
  flight.aim = { ...flight.at, x: flight.at.x + x / flight.rate, y: flight.at.y + y / flight.rate };
}

/** What moves along when one star is dragged: its own references entirely, its neighbours a little. */
export function pullOf(network: PaperNetwork, grabbed: number): { own: Set<number>; pull: Map<number, number> } {
  const { nodes, edges, index } = network, own = new Set([grabbed]), pull = new Map<number, number>();
  const satelliteOf = (i: number) => nodes[i].kind === "work" && nodes[i].papers.length === 1 ? index.get(nodes[i].papers[0]) : undefined;
  if (nodes[grabbed].kind === "paper") nodes.forEach((_, i) => { if (satelliteOf(i) === grabbed) own.add(i); });
  for (const { a, b } of edges) {
    const other = a === grabbed ? b : b === grabbed ? a : -1;
    // A paper is heavy, a reference or a topic follows easily.
    if (other >= 0 && !own.has(other)) pull.set(other, nodes[other].kind === "paper" ? 0.13 : 0.36);
  }
  nodes.forEach((_, i) => {
    const paper = satelliteOf(i), share = paper === undefined ? undefined : pull.get(paper);
    if (share !== undefined && !own.has(i) && !pull.has(i)) pull.set(i, share * 0.85);
  });
  return { own, pull };
}

/** The further something is dragged, the less its neighbours give way. */
const SLACK = 260;
export function give(dx: number, dy: number, share: number): Point {
  const scale = share * SLACK / (SLACK + Math.hypot(dx, dy));
  return { x: dx * scale, y: dy * scale };
}

export interface Springs { points: Point[]; speed: Point[]; homes: Point[]; /** Displacement of the goals while something is dragged. */ shift: Map<number, Point>; /** The star in the hand does not swing. */ held: number }
const STEP = 1 / 120;

/** Every star is tied to its home by a spring of its own strength, so a cluster trails its paper like a comet. */
export function swing(springs: Springs, dt: number): boolean {
  const { points, speed, homes, shift, held } = springs;
  let moving = false;
  for (let i = 0; i < points.length; i++) {
    const offset = shift.get(i), goal = offset ? { x: homes[i].x + offset.x, y: homes[i].y + offset.y } : homes[i];
    if (i === held) { points[i] = { ...goal }; speed[i] = { x: 0, y: 0 }; continue; }
    const p = points[i], v = speed[i];
    if (Math.abs(p.x - goal.x) + Math.abs(p.y - goal.y) < 0.05 && Math.abs(v.x) + Math.abs(v.y) < 0.6) {
      if (p.x !== goal.x || p.y !== goal.y) points[i] = { ...goal };
      v.x = v.y = 0;
      continue;
    }
    moving = true;
    const stiff = 110 + 190 * (i * 0.618 % 1), drag = 2 * Math.sqrt(stiff) * 0.52;
    let { x, y } = p, { x: vx, y: vy } = v;
    for (let left = dt; left > 1e-6; left -= STEP) {
      const t = Math.min(STEP, left);
      vx += ((goal.x - x) * stiff - vx * drag) * t; vy += ((goal.y - y) * stiff - vy * drag) * t;
      x += vx * t; y += vy * t;
    }
    points[i] = { x, y }; speed[i] = { x: vx, y: vy };
  }
  return moving;
}
