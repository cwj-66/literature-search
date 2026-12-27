import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { AimOutlined, FullscreenExitOutlined, FullscreenOutlined, MenuFoldOutlined, MenuUnfoldOutlined, MinusOutlined, PlusOutlined } from "@ant-design/icons";
import type { CanvasCamera } from "../canvasGestures";
import { coast, fly, give, pullOf, resting, swing, type Springs } from "../mapMotion";
import { focusOf, linkLabel, workId, type Focus, type MapNode, type PaperMapData, type PaperNetwork } from "../paperMap";
import { fitCamera, starLayout, timeLayout, type MapLayout, type Point } from "../paperMapLayout";
import { paint, pick, type LabelBox, type Scene } from "../paperMapPaint";
import { useCanvasGestures } from "../useCanvasGestures";

export type Layer = "work" | "topic" | "link";
const LAYERS: [Layer, string][] = [["work", "参考文献"], ["topic", "研究主题"], ["link", "论文间关系"]];
const MAX_ZOOM = 6;
const BAR = 46;
const calm = () => window.matchMedia("(prefers-reduced-motion:reduce)").matches || document.hidden;
const HELD = 1.24, PRESSED = 0.82;
/** A layout takes up to a second to compute, so going back to a view reuses it. */
const layouts = new WeakMap<PaperNetwork, Map<string, MapLayout>>();
function layoutOf(network: PaperNetwork, view: "network" | "timeline", aspect: number): MapLayout {
  const known = layouts.get(network) ?? layouts.set(network, new Map()).get(network)!, key = `${view} ${aspect}`;
  if (!known.has(key)) known.set(key, view === "timeline" ? timeLayout(network, aspect) : starLayout(network, aspect));
  return known.get(key)!;
}
const ease = (t: number) => 1 - (1 - t) ** 3;
/** Shoots a little past the goal and comes back. */
const spring = (t: number) => 1 + 2.1 * (t - 1) ** 3 + 1.1 * (t - 1) ** 2;
const clamp = (t: number) => Math.min(1, Math.max(0, t));
const FRAME = 1000 / 34;

export function PaperMap({ data, network, view, focus, matches, selected, pointed = "", onSelect, panel, bar }: {
  data: PaperMapData; network: PaperNetwork; view: "network" | "timeline"; focus: Focus | null; matches: Set<string> | null;
  selected: string; /** Something the pointer rests on outside the chart. */ pointed?: string; onSelect: (id: string) => void; panel?: ReactNode; /** Controls laid over the top left corner. */ bar?: ReactNode;
}) {
  const aside = useRef<HTMLElement>(null), stage = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });

  const [hover, setHover] = useState<{ id: string; x: number; y: number }>({ id: "", x: 0, y: 0 });
  const [off, setOff] = useState<Set<Layer>>(new Set());
  const [full, setFull] = useState(false);
  const [open, setOpen] = useState(true);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setSize({ w: Math.floor(entry.contentRect.width), h: Math.floor(entry.contentRect.height) }));
    observer.observe(element);
    const change = () => setFull(document.fullscreenElement === element);
    document.addEventListener("fullscreenchange", change);
    return () => { observer.disconnect(); document.removeEventListener("fullscreenchange", change); };
  }, []);

  const side = panel && open ? Math.min(344, size.w * 0.42) : 0;
  // On the timeline the newest papers stand at the right edge, with their names beside them.
  const names = view === "timeline" ? Math.min(180, size.w * 0.2) : 26;
  const above = bar ? BAR : 0;
  const insets = { left: 26, right: side + names, top: above + (view === "timeline" ? 30 : 14), bottom: 58 };
  // The shape is rounded: a few pixels more or less must not rearrange a map the reader has learned.
  const aspect = size.w && size.h ? Math.max(0.6, Math.min(2.2, Math.round((size.w - 26 - names - (panel ? 344 : 0)) / (size.h - 90) * 4) / 4)) : 0;
  const layout = useMemo<MapLayout | null>(() => aspect ? layoutOf(network, view, aspect) : null, [network, view, aspect]);
  const fitted = useMemo(() => layout ? fitCamera(layout.bounds, size, insets) : null, [layout, size.w, size.h, side]);

  /* Everything that moves lives in refs and is painted straight to the canvas, without a render.
     One loop advances it all; it runs at full speed while something moves and slowly while only the sky does. */
  const live = useRef<Scene | null>(null), boxes = useRef<LabelBox[]>([]);
  const stars = useRef<Springs & { key: PaperNetwork | null }>({ key: null, points: [], speed: [], homes: [], shift: new Map(), held: -1 });
  const intro = useRef<{ from: Point[]; begin: number; length: number; wait: number[]; fresh: boolean } | null>(null);
  const opening = useRef({ light: 1, names: 1 });
  const camera = useRef(resting({ x: 0, y: 0, k: 1 }));
  const shade = useRef<{ lit: Focus | null; fade: number; goal: number; hold: number }>({ lit: null, fade: 0, goal: 0, hold: 0 });
  const swell = useRef({ size: new Float32Array(0), speed: new Float32Array(0), goals: new Map<number, number>() });
  const reveal = useRef(1);
  const engine = useRef({ frame: 0, last: 0, painted: 0, clock: 0, cost: 0, still: false });

  const draw = () => {
    const element = canvas.current, scene = live.current, { points } = stars.current;
    if (!element || !scene || points.length !== scene.network.nodes.length) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1), w = Math.round(scene.size.w * ratio), h = Math.round(scene.size.h * ratio);
    if (element.width !== w || element.height !== h) { element.width = w; element.height = h; }
    const context = element.getContext("2d")!;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    boxes.current = paint(context, {
      ...scene, points, camera: camera.current.at, opening: opening.current.light, naming: opening.current.names, swell: swell.current.size,
      lit: shade.current.lit, fade: shade.current.fade, reveal: reveal.current, time: engine.current.still ? 0 : engine.current.clock,
    });
  };

  /** Moves everything on by `dt` seconds; false when all of it has come to rest. */
  const advance = (time: number, dt: number) => {
    const body = stars.current, start = intro.current;
    let busy = false;
    if (start) {
      const t = clamp((time - start.begin) / start.length);
      if (start.fresh) opening.current = { light: ease(clamp(t * 1.5)), names: clamp((t - 0.6) / 0.4) };
      body.points = start.from.map((p, i) => {
        const own = clamp((t - start.wait[i]) / 0.55), e = start.fresh ? spring(own) : ease(own), home = body.homes[i];
        return t >= 1 ? { ...home } : { x: p.x + (home.x - p.x) * e, y: p.y + (home.y - p.y) * e };
      });
      if (t >= 1) intro.current = null;
      busy = true;
    } else busy = swing(body, dt);
    const flight = camera.current;
    if (flight.at !== flight.aim || flight.speed.x || flight.speed.y || flight.speed.k) busy = fly(flight, dt) || busy;
    const dim = shade.current;
    if (dim.hold > 0) { dim.hold -= dt; busy = true; }
    else if (dim.fade !== dim.goal) {
      dim.fade += (dim.goal - dim.fade) * (1 - Math.exp(-11 * dt));
      if (Math.abs(dim.goal - dim.fade) < 0.01) dim.fade = dim.goal;
      if (!dim.fade && !dim.goal) dim.lit = null;
      busy = true;
    }
    if (reveal.current < 1) { reveal.current = Math.min(1, reveal.current + dt / 1.05); busy = true; }
    const { size: sizes, speed, goals } = swell.current;
    for (let i = 0; i < sizes.length; i++) {
      const goal = goals.get(i) ?? 1, gap = goal - sizes[i];
      if (!gap && !speed[i]) continue;
      if (Math.abs(gap) < 0.004 && Math.abs(speed[i]) < 0.05) { sizes[i] = goal; speed[i] = 0; continue; }
      speed[i] += (gap * 420 - speed[i] * 21) * dt; sizes[i] += speed[i] * dt;
      busy = true;
    }
    return busy;
  };
  /** Straight to the end, for readers who asked for less motion. */
  const settle = () => {
    intro.current = null; opening.current = { light: 1, names: 1 }; reveal.current = 1;
    const { homes, shift } = stars.current;
    stars.current.points = homes.map((p, i) => { const offset = shift.get(i); return offset ? { x: p.x + offset.x, y: p.y + offset.y } : { ...p }; });
    camera.current = { ...resting(camera.current.aim) };
    const dim = shade.current; dim.fade = dim.goal; dim.hold = 0; if (!dim.goal) dim.lit = null;
    swell.current.size.forEach((_, i, sizes) => { sizes[i] = swell.current.goals.get(i) ?? 1; });
    draw();
  };
  const run = useRef<(time: number) => void>(() => undefined);
  run.current = time => {
    const state = engine.current, dt = Math.min(0.04, Math.max(0.001, (time - state.last) / 1000));
    state.last = time; state.clock = time / 1000;
    const busy = advance(time, dt);
    if (busy || !state.still && time - state.painted >= FRAME) {
      const begin = performance.now();
      draw();
      state.painted = time; state.cost += (performance.now() - begin - state.cost) * 0.05;
      // On a slow machine the sky stands still; what the reader does keeps moving.
      if (state.cost > 16 && !state.still) { state.still = true; draw(); }
    }
    state.frame = busy || !state.still ? requestAnimationFrame(tick.current) : 0;
  };
  const tick = useRef((time: number) => run.current(time));
  const wake = () => {
    if (calm()) { settle(); return; }
    if (engine.current.frame) return;
    engine.current.last = performance.now();
    engine.current.frame = requestAnimationFrame(tick.current);
  };
  useEffect(() => {
    engine.current.still = window.matchMedia("(prefers-reduced-motion:reduce)").matches;
    wake();
    return () => { cancelAnimationFrame(engine.current.frame); engine.current.frame = 0; };
  }, []);

  // The stars travel to each new layout, and burst out of the papers when the map opens.
  useLayoutEffect(() => {
    if (!layout) return;
    const old = stars.current, known = old.key ? new Map(old.key.nodes.map((node, i) => [node.id, old.points[i]])) : null;
    const from = network.nodes.map((node, i) => {
      const parent = node.kind === "paper" ? undefined : network.index.get(node.papers[0]);
      return known?.get(node.id) ?? (parent === undefined ? layout.points[i] : layout.points[parent]);
    });
    const count = network.nodes.length;
    stars.current = { key: network, points: from.map(p => ({ ...p })), speed: from.map(() => ({ x: 0, y: 0 })), homes: layout.points.map(p => ({ ...p })), shift: new Map(), held: -1 };
    if (swell.current.size.length !== count) swell.current = { size: new Float32Array(count).fill(1), speed: new Float32Array(count), goals: new Map() };
    // First the papers light up, then their references burst out one after another, and the names come last.
    intro.current = {
      from, begin: performance.now(), length: known ? 1000 : 2300, fresh: !known,
      wait: network.nodes.map((node, i) => known ? (i * 0.618 % 1) * 0.22 : node.kind === "paper" ? 0 : node.kind === "topic" ? 0.34 : 0.08 + (i * 0.618 % 1) * 0.36),
    };
    opening.current = known ? { light: 1, names: 1 } : { light: 0, names: 0 };
    wake();
  }, [layout, network]);

  /** Puts the camera there at once; the hand is on it. */
  const move = (next: CanvasCamera) => { camera.current = resting(next); draw(); };
  function flyTo(next: CanvasCamera, rate = 6.5) { camera.current.aim = next; camera.current.rate = rate; wake(); }
  const overview = useRef<CanvasCamera | null>(null);
  /** Brings a choice and everything it lights up into the free part of the chart. */
  function frameChoice() {
    const { homes } = stars.current, spots = focus ? [...focus.nodes].flatMap(id => homes[network.index.get(id) ?? -1] ?? []) : [];
    if (!fitted || !spots.length) return;
    const xs = spots.map(p => p.x), ys = spots.map(p => p.y);
    const bounds = { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
    const near = fitCamera(bounds, size, { left: insets.left + 60, right: insets.right + 80, top: insets.top + 46, bottom: insets.bottom + 46 }, fitted.k * 2.1);
    const k = Math.max(near.k, fitted.k), x = (insets.left + size.w - insets.right) / 2, y = (insets.top + size.h - insets.bottom) / 2;
    flyTo({ k, x: x - (bounds.left + bounds.right) / 2 * k, y: y - (bounds.top + bounds.bottom) / 2 * k }, 5.2);
  }
  const placed = useRef(false);
  useEffect(() => {
    if (!fitted) return;
    if (!placed.current) { placed.current = true; move(fitted); }
    if (selected) frameChoice(); else flyTo(fitted);
  }, [fitted]);

  const minZoom = (fitted?.k ?? 1) * 0.6;
  /** Zooms where the camera is heading, so that quick turns of the wheel add up. */
  const zoom = (factor: number, x: number, y: number, rate: number) => {
    const { aim } = camera.current, k = Math.max(minZoom, Math.min(MAX_ZOOM, aim.k * factor));
    overview.current = null;
    flyTo({ k, x: x - (x - aim.x) * k / aim.k, y: y - (y - aim.y) * k / aim.k }, rate);
  };
  // React registers wheel listeners as passive, which cannot stop the page from scrolling.
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      zoom(Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0016)), event.clientX - rect.left, event.clientY - rect.top, 17);
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, [minZoom]);

  // A choice wins over the search, and the search over whatever the pointer happens to be on.
  const under = hover.id || pointed;
  const near = useMemo<Focus | null>(() => {
    const own = network.index.get(under);
    if (own === undefined) return under ? focusOf(under, data, network) : null;
    const found: Focus = { nodes: new Set([under]), edges: new Set() };
    network.edges.forEach((edge, i) => { if (edge.a === own || edge.b === own) { found.edges.add(i); found.nodes.add(network.nodes[edge.a].id).add(network.nodes[edge.b].id); } });
    return found;
  }, [under, data, network]);
  const lit = useMemo<Focus | null>(() => focus ?? (matches ? { nodes: matches, edges: new Set() } : near), [focus, matches, near]);
  useEffect(() => {
    const dim = shade.current, passing = lit === near && !dragging;
    // The rest dims less for a glance than for a choice, and not at all when the pointer only crosses a star.
    dim.hold = passing && lit && !dim.fade ? 0.06 : 0;
    dim.goal = lit ? passing ? 0.72 : 1 : 0;
    if (lit) { if (dim.lit && dim.lit !== lit) dim.fade = Math.max(dim.fade, 0.6); dim.lit = lit; }
    wake();
  }, [lit, dragging]);
  /** Sizes follow the pointer: what it is on grows, what it presses gives in. */
  const press = useRef(-1);
  const resize = () => {
    const goals = new Map<number, number>(), on = network.index.get(under), chosen = network.index.get(selected);
    const grown = (i: number, much: number) => 1 + (much - 1) * (network.nodes[i].kind === "paper" ? 1 : 2.2);
    if (chosen !== undefined) goals.set(chosen, grown(chosen, 1.12));
    if (on !== undefined) goals.set(on, grown(on, 1.2));
    if (press.current >= 0) goals.set(press.current, dragging ? grown(press.current, HELD) : PRESSED);
    swell.current.goals = goals;
    wake();
  };
  useEffect(resize, [under, selected, network, dragging]);

  const links = useMemo(() => new Map(data.links.map(link => [link.id, link])), [data]);
  const scene: Scene | null = layout && size.w ? {
    network, points: stars.current.points, camera: camera.current.at, size, covered: side ? side + 12 : 0, top: above, fitScale: fitted?.k ?? 1, years: layout.years,
    shown: (node: MapNode) => (node.kind === "paper" || !off.has(node.kind)) && !(view === "timeline" && (node.kind === "topic" || node.kind === "work" && node.at === null)),
    edgeShown: edge => edge.kind !== "link" || !off.has("link"),
    lit: shade.current.lit, fade: shade.current.fade, opening: opening.current.light, selected, hover: under,
    groups: data.groups.length > 1 ? data.groups.map((group, hue) => ({ id: group.id, label: group.label, hue, papers: group.papers })) : [],
    // A glance names a few; a choice names many; in the hand they would only flicker.
    named: dragging ? 0 : focus || matches ? 26 : 8,
    linkText: id => { const link = links.get(id); return link ? linkLabel(link) : ""; },
  } : null;
  live.current = scene;
  useLayoutEffect(draw);
  const hit = (event: { clientX: number; clientY: number }) => scene ? pick(spot(event), { ...scene, points: stars.current.points, camera: camera.current.at }, boxes.current) : "";

  // A new choice: the light spreads from it while the camera flies over. Letting go of it flies back.
  const chosen = useRef("");
  useEffect(() => {
    aside.current?.scrollTo(0, 0);
    const before = chosen.current;
    chosen.current = selected;
    if (selected) {
      if (!before) overview.current = camera.current.aim;
      reveal.current = network.index.has(selected) ? 0 : 1;
      if (placed.current) frameChoice();
    } else if (before && overview.current) flyTo(overview.current, 5.2);
  }, [selected]);
  useEffect(() => {
    if (!selected) return;
    const leave = (event: KeyboardEvent) => { if (event.key === "Escape" && !event.defaultPrevented && !(event.target instanceof HTMLInputElement)) onSelect(""); };
    window.addEventListener("keydown", leave);
    return () => window.removeEventListener("keydown", leave);
  }, [selected, onSelect]);

  const trail = useRef<{ t: number; x: number; y: number; k: number }[]>([]);
  const { moved, handlers } = useCanvasGestures(() => camera.current.at, next => {
    overview.current = null;
    trail.current = [...trail.current.slice(-5), { t: performance.now(), ...next }];
    move(next);
  }, { min: minZoom, max: MAX_ZOOM, onInteract: () => setHover(old => old.id ? { ...old, id: "" } : old) });
  /** How fast the hand was going when it let go; nothing after a pause or a pinch. */
  const pace = () => {
    const [first, last] = [trail.current[0], trail.current.at(-1)];
    if (!first || !last || last.t === first.t || performance.now() - last.t > 60 || first.k !== last.k) return null;
    const seconds = Math.max(0.016, (last.t - first.t) / 1000), x = (last.x - first.x) / seconds, y = (last.y - first.y) / seconds;
    return Math.hypot(x, y) > 90 ? { x, y } : null;
  };
  const spot = (event: { clientX: number; clientY: number }) => { const rect = canvas.current!.getBoundingClientRect(); return { x: event.clientX - rect.left, y: event.clientY - rect.top }; };
  // Dragging a paper takes along the references that only it cites, and tugs at everything tied to it.
  const drag = useRef<{ i: number; id: string; own: Set<number>; pull: Map<number, number>; x: number; y: number; k: number; dx: number; dy: number; active: boolean } | null>(null);
  const suppress = useRef(false);
  const hold = (on: boolean) => { if (canvas.current) canvas.current.toggleAttribute("data-held", on); };
  const down = (event: ReactPointerEvent<HTMLElement>) => {
    suppress.current = moved.current = false; trail.current = [];
    const id = scene && event.isPrimary && event.button === 0 ? hit(event) : "", i = network.index.get(id);
    if (camera.current.at !== camera.current.aim) move(camera.current.at);
    if (i === undefined) { hold(true); handlers.onPointerDown(event); return; }
    event.currentTarget.setPointerCapture(event.pointerId);
    if (intro.current) settle();
    press.current = i;
    drag.current = { i, id, ...pullOf(network, i), x: event.clientX, y: event.clientY, k: camera.current.at.k, dx: 0, dy: 0, active: false };
    resize();
  };
  const over = (event: ReactPointerEvent<HTMLElement>) => {
    const state = drag.current;
    if (state) {
      const x = event.clientX - state.x, y = event.clientY - state.y;
      if (!state.active) {
        if (Math.hypot(x, y) < 5) return;
        state.active = suppress.current = true;
        hold(true); setHover({ id: state.id, ...spot(event) }); setDragging(true);
        stars.current.held = state.i;
      }
      state.dx = x / state.k; state.dy = y / state.k;
      // On the timeline the place means the year, so a star only gives way and springs back.
      const free = view === "timeline" ? give(state.dx, state.dy, 0.8) : { x: state.dx, y: state.dy }, { shift } = stars.current;
      state.own.forEach(n => shift.set(n, free));
      state.pull.forEach((share, n) => shift.set(n, give(state.dx, state.dy, share)));
      wake();
      return;
    }
    handlers.onPointerMove(event);
    if (event.buttons || event.pointerType !== "mouse" || !scene) return;
    const p = spot(event), id = hit(event);
    if (id !== hover.id || id) setHover({ id, ...p });
  };
  const release = () => {
    const state = drag.current, body = stars.current;
    drag.current = null; press.current = -1; hold(false);
    if (!state) return;
    if (state.active) {
      if (view !== "timeline") state.own.forEach(n => { body.homes[n] = { x: body.homes[n].x + state.dx, y: body.homes[n].y + state.dy }; });
      body.shift = new Map(); body.held = -1;
      setDragging(false);
    }
    resize();
  };
  const up = (event: ReactPointerEvent<HTMLElement>) => {
    if (drag.current) {
      // On the timeline the star springs away from the pointer, and a finger leaves no pointer at all.
      if (drag.current.active) setHover({ id: view === "timeline" || event.pointerType !== "mouse" ? "" : drag.current.id, ...spot(event) });
      release();
      return;
    }
    const alone = moved.current ? pace() : null;
    hold(false); handlers.onPointerUp(event);
    if (alone && !calm() && layout) {
      coast(camera.current, alone);
      // However hard the throw, part of the chart stays in view.
      const { aim } = camera.current, { bounds } = layout, room = { x: size.w - side, y: size.h };
      camera.current.aim = {
        k: aim.k, x: Math.max(room.x * 0.3 - bounds.right * aim.k, Math.min(room.x * 0.7 - bounds.left * aim.k, aim.x)),
        y: Math.max(room.y * 0.3 - bounds.bottom * aim.k, Math.min(room.y * 0.7 - bounds.top * aim.k, aim.y)),
      };
      wake();
    }
    trail.current = [];
  };
  /** Every star back to where the layout put it, and all of them in view. */
  const restore = () => {
    if (!fitted || !layout) return;
    overview.current = null;
    stars.current.homes = layout.points.map(p => ({ ...p }));
    flyTo(fitted);
  };

  const tip = hover.id && hover.id !== selected && !dragging ? describe(hover.id, data, network) : null;
  return (
    <div ref={stage} className="lm-stage">
      <canvas ref={canvas} className={hover.id ? "is-pointing" : ""} role="img"
        aria-label={`${view === "timeline" ? "按发表年份排列的" : ""}文献网络：${data.papers.length} 篇论文，${data.works.length} 篇参考文献。右侧说明里可以逐条查看。`}
        onPointerDown={down} onPointerMove={over} onPointerUp={up} onPointerCancel={event => { release(); setHover(old => ({ ...old, id: "" })); handlers.onPointerCancel(event); }}
        onLostPointerCapture={handlers.onLostPointerCapture} onPointerLeave={() => setHover(old => ({ ...old, id: "" }))}
        onClick={event => {
          if (suppress.current) { suppress.current = false; return; }
          if (moved.current || !scene) return;
          const id = hit(event);
          if (id || selected) onSelect(id === selected ? "" : id);
          if (id) setOpen(true);
        }}
        onDoubleClick={event => { if (!hit(event)) { const p = spot(event); zoom(1.7, p.x, p.y, 8); } }} />
      {tip && <div className="lm-tip" style={{ left: Math.min(hover.x + 16, size.w - side - 290), top: Math.min(hover.y + 18, size.h - 110) }} aria-hidden="true"><b>{tip.title}</b><span>{tip.note}</span></div>}
      <div className="lm-tools">
        <div className="lm-legend" role="group" aria-label="图例，点击可显示或隐藏">
          <span><i className="is-paper" />论文</span>
          {LAYERS.filter(([layer]) => !(view === "timeline" && layer === "topic")).map(([layer, label]) => <button type="button" key={layer} aria-pressed={!off.has(layer)}
            onClick={() => setOff(current => { const next = new Set(current); if (!next.delete(layer)) next.add(layer); return next; })}><i className={`is-${layer}`} />{label}</button>)}
        </div>
        <div className="lm-zoom" role="group" aria-label="画布缩放">
          <button type="button" title="放大" aria-label="放大" onClick={() => zoom(1.5, (size.w - side) / 2, size.h / 2, 9)}><PlusOutlined /></button>
          <button type="button" title="缩小" aria-label="缩小" onClick={() => zoom(1 / 1.5, (size.w - side) / 2, size.h / 2, 9)}><MinusOutlined /></button>
          <button type="button" title="显示全部，拖动过的回到原位" aria-label="显示全部，拖动过的回到原位" onClick={restore}><AimOutlined /></button>
          {document.fullscreenEnabled && <button type="button" title={full ? "退出全屏" : "全屏"} aria-label={full ? "退出全屏" : "全屏"}
            onClick={() => full ? void document.exitFullscreen() : void stage.current?.requestFullscreen()}>{full ? <FullscreenExitOutlined /> : <FullscreenOutlined />}</button>}
          {panel && <button type="button" title={open ? "收起说明" : "展开说明"} aria-label={open ? "收起说明" : "展开说明"} aria-expanded={open} onClick={() => setOpen(value => !value)}>{open ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}</button>}
        </div>
      </div>
      {bar}
      {panel && open && <aside ref={aside} className="lm-panel" style={{ width: side + 12 }} aria-label="说明">{panel}</aside>}
    </div>
  );
}

function describe(id: string, data: PaperMapData, network: PaperNetwork): { title: string; note: string } | null {
  const cited = (count?: number | null) => count ? `，被引 ${count.toLocaleString("zh-CN")} 次` : "";
  const node = network.nodes[network.index.get(id) ?? -1];
  if (node?.kind === "work") {
    const work = data.works.find(item => workId(item.id) === id)!;
    return { title: work.title, note: `${work.year ?? "年份未知"}${cited(work.citation_count)}。${work.papers.length > 1 ? `图中 ${work.papers.length} 篇论文都引用了它` : "图中 1 篇论文引用了它"}` };
  }
  if (node?.kind === "paper") {
    const paper = data.papers.find(item => item.id === id)!;
    return { title: paper.label, note: `${paper.published ?? paper.year ?? "年份未知"}${cited(paper.citation_count)}` };
  }
  if (node) { const topic = data.topics.find(item => item.label === node.label)!; return { title: topic.label, note: `${topic.papers.length} 篇论文，${topic.works.length} 篇参考文献` }; }
  const link = data.links.find(item => item.id === id);
  return link ? { title: linkLabel(link), note: "点击查看这两篇为什么相关" } : null;
}
