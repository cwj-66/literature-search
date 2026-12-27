import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";

/*
 * Liquid selection lens, after the segmented control of the liquid-glass-ui skill (MIT, independent implementation).
 * - Travel: the leading edge moves first and the trailing edge follows, so the lens stretches toward the
 *   target and contracts as it lands (shorter travel on navigation rails).
 * - Hold: pressing the current option grows the lens and turns it clear, revealing the track.
 * - Drag: the held lens follows the pointer across options and lands on the nearest one on release;
 *   a drag never also fires the tap underneath.
 * - Stretch eases along the direction of travel and settles after release. Reduced motion jumps.
 * The shell remounts on route changes, so each selector remembers where its lens was and travels from there.
 */

export interface SelectorItem { key: string; label: ReactNode; href?: string; icon?: ReactNode; title?: string; disabled?: boolean }
type Span = { l: number; r: number };

const remembered = new Map<string, Span>();
const reducedMotion = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const smooth = (t: number) => { const x = Math.max(0, Math.min(1, t)); return x * x * (3 - 2 * x); };

export function LiquidSelector({ id, items, value, onChange, axis = "x", variant = "track", size = "md", label, className = "", stretch = false }: {
  id: string; items: SelectorItem[]; value: string; onChange?: (key: string) => void;
  axis?: "x" | "y" | "auto"; variant?: "track" | "rail"; size?: "sm" | "md"; label: string; className?: string; stretch?: boolean;
}) {
  const root = useRef<HTMLElement>(null);
  const lens = useRef<HTMLSpanElement>(null);
  const navigate = useNavigate();
  const [resolvedAxis, setAxis] = useState<"x" | "y">(axis === "auto" ? "y" : axis);
  const found = items.findIndex(item => item.key === value);
  const index = Math.max(0, found);
  const engine = useRef<ReturnType<typeof createEngine> | null>(null);
  const latest = useRef({ items, onChange, navigate });
  latest.current = { items, onChange, navigate };

  useLayoutEffect(() => {
    if (axis !== "auto") { setAxis(axis); return undefined; }
    const media = window.matchMedia(id === "shell-nav" ? "(max-width: 860px)" : "(max-width: 640px)");
    const sync = () => setAxis(media.matches ? "x" : "y");
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, [axis, id]);

  useLayoutEffect(() => {
    const node = root.current, glass = lens.current;
    if (!node || !glass) return undefined;
    const run = createEngine(node, glass, resolvedAxis, id, index, key => {
      const { items: current, onChange: change, navigate: go } = latest.current;
      const item = current.find(entry => entry.key === key);
      if (!item || item.disabled) return;
      if (item.href) go(item.href);
      else change?.(key);
    }, items.map(item => item.key));
    engine.current = run;
    return () => { run.destroy(); engine.current = null; };
    // The engine is rebuilt only when the geometry model changes; selection changes go through select().
  }, [resolvedAxis, id, items.length]);

  useLayoutEffect(() => {
    engine.current?.select(index);
    const node = root.current;
    if (variant !== "rail" || resolvedAxis !== "x" || !node) return;
    const current = node.querySelector<HTMLElement>('[aria-current="page"]');
    if (!current) return;
    const left = current.offsetLeft, right = left + current.offsetWidth;
    if (left < node.scrollLeft || right > node.scrollLeft + node.clientWidth) {
      node.scrollLeft = left - (node.clientWidth - current.offsetWidth) / 2;
    }
  }, [index, resolvedAxis, variant]);

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    const back = resolvedAxis === "x" ? "ArrowLeft" : "ArrowUp";
    const next = resolvedAxis === "x" ? "ArrowRight" : "ArrowDown";
    if (event.key !== back && event.key !== next && event.key !== "Home" && event.key !== "End") return;
    const controls = [...(root.current?.querySelectorAll<HTMLElement>("[data-lsel-item]") ?? [])];
    const current = controls.indexOf(document.activeElement as HTMLElement);
    if (current < 0) return;
    event.preventDefault();
    const target = event.key === "Home" ? 0 : event.key === "End" ? controls.length - 1
      : (current + (event.key === next ? 1 : -1) + controls.length) % controls.length;
    controls[target]?.focus();
    if (!items[target].href && !items[target].disabled) onChange?.(items[target].key);
  }

  const Tag = items.some(item => item.href) ? "nav" : "div";
  return <Tag ref={root as never} aria-label={label} role={Tag === "div" ? "group" : undefined} onKeyDown={onKeyDown}
    className={`lsel lsel--${resolvedAxis} lsel--${variant} lsel--${size}${stretch ? " lsel--stretch" : ""}${found < 0 ? " lsel--empty" : ""} ${className}`.trim()}>
    <span ref={lens} className="lsel-lens" aria-hidden="true"><span className="lsel-lens-rim" /></span>
    {items.map((item, i) => {
      const selected = i === found;
      const content = <>{item.icon ? <span className="lsel-icon" aria-hidden="true">{item.icon}</span> : null}<span className="lsel-label">{item.label}</span></>;
      return item.href
        ? <Link key={item.key} to={item.href} data-lsel-item={i} className="lsel-item" title={item.title} aria-label={item.title} aria-current={selected ? "page" : undefined}
          onClick={event => { if (engine.current?.consumeClick()) event.preventDefault(); }}>{content}</Link>
        : <button key={item.key} type="button" data-lsel-item={i} className="lsel-item" title={item.title} disabled={item.disabled}
          aria-pressed={selected} tabIndex={selected ? 0 : -1}
          onClick={() => { if (engine.current?.consumeClick()) return; if (!selected) onChange?.(item.key); }}>{content}</button>;
    })}
  </Tag>;
}

function createEngine(node: HTMLElement, glass: HTMLElement, axis: "x" | "y", id: string, initial: number, commit: (key: string) => void, keys: string[]) {
  const n = keys.length;
  const horizontal = axis === "x";
  let cells: { pos: number; size: number; cross: number; crossSize: number }[] = [];
  const measure = () => {
    cells = [...node.querySelectorAll<HTMLElement>("[data-lsel-item]")].map(el => horizontal
      ? { pos: el.offsetLeft, size: el.offsetWidth, cross: el.offsetTop, crossSize: el.offsetHeight }
      : { pos: el.offsetTop, size: el.offsetHeight, cross: el.offsetLeft, crossSize: el.offsetWidth });
  };
  // Use the row's own trailing edge. Section gaps belong to neither row.
  const pxAt = (u: number, end = false) => {
    if (!cells.length) return 0;
    const at = Math.max(0, Math.min(n - 1, end ? u - 1 : u));
    const i = Math.floor(at), j = Math.min(n - 1, i + 1);
    const edge = (index: number) => cells[index].pos + (end ? cells[index].size : 0);
    return edge(i) + (edge(j) - edge(i)) * (at - i);
  };
  const unitAt = (px: number) => {
    for (let i = 0; i < n; i++) if (px < cells[i].pos + cells[i].size || i === n - 1) return i + Math.max(0, Math.min(1, (px - cells[i].pos) / cells[i].size));
    return n;
  };
  const crossAt = (u: number) => {
    const i = Math.max(0, Math.min(n - 1, Math.floor(u)));
    const j = Math.min(n - 1, i + 1);
    const f = Math.max(0, Math.min(1, u - i));
    return { start: cells[i].cross + (cells[j].cross - cells[i].cross) * f, size: cells[i].crossSize + (cells[j].crossSize - cells[i].crossSize) * f };
  };

  const duration = (distance: number) => node.classList.contains("lsel--rail")
    ? Math.min(255, 178 + distance * 16) : Math.min(500, 350 + distance * 65);
  let selected = initial;
  const from = remembered.get(id);
  let travel = { from: from ?? { l: initial, r: initial + 1 }, to: initial, started: performance.now(), duration: 0 };
  if (from && (from.l !== initial || from.r !== initial + 1) && !reducedMotion()) travel.duration = duration(Math.abs(initial + .5 - (from.l + from.r) / 2));
  let press = 0, pressTarget = 0, tail = 0, last = performance.now();
  let drag: { id: number; start: number; origin: number; center: number; moved: boolean; lastAt: number; lastCenter: number; velocity: number } | null = null;
  let suppress = false;
  let frame = 0;

  const spanAt = (now: number): Span & { moving: boolean } => {
    if (drag?.moved) return { l: drag.center - .5, r: drag.center + .5, moving: true };
    const t = !travel.duration ? 1 : Math.min(1, (now - travel.started) / travel.duration);
    const leading = smooth(t / .69), trailing = smooth((t - .22) / .78);
    const forward = travel.to + .5 >= (travel.from.l + travel.from.r) / 2;
    const l = travel.from.l + (travel.to - travel.from.l) * (forward ? trailing : leading);
    const r = travel.from.r + (travel.to + 1 - travel.from.r) * (forward ? leading : trailing);
    return { l, r, moving: t < 1 };
  };

  const paint = (now: number) => {
    frame = 0;
    if (!cells.length) measure();
    if (!cells.length) return;
    const dt = Math.min(64, now - last);
    last = now;
    const reduced = reducedMotion();
    const s = spanAt(now);
    press = reduced ? pressTarget : press + (pressTarget - press) * (1 - Math.exp(-dt / 56));
    if (Math.abs(press - pressTarget) < .01) press = pressTarget;
    const targetTail = drag?.moved && !reduced ? Math.max(-1, Math.min(1, drag.velocity * 2.4)) : 0;
    tail += (targetTail - tail) * (1 - Math.exp(-dt / (Math.abs(targetTail) > Math.abs(tail) ? 29 : 66)));
    if (Math.abs(tail) < .005) tail = 0;
    const start = pxAt(s.l), end = pxAt(s.r, true);
    const cross = crossAt((s.l + s.r) / 2 - .5);
    const extension = Math.max(0, s.r - s.l - 1);
    const grow = 6 * press;
    const stretchAlong = Math.abs(tail) * 10;
    const along = Math.max(12, end - start + grow * 2 + stretchAlong);
    const squeeze = Math.min(5, extension * 6) + Math.abs(tail) * 3;
    const crossSize = Math.max(12, cross.size + grow * .8 - squeeze);
    const alongStart = start - grow - (tail < 0 ? stretchAlong : 0);
    const crossStart = cross.start + (cross.size - crossSize) / 2;
    glass.style.width = `${horizontal ? along : crossSize}px`;
    glass.style.height = `${horizontal ? crossSize : along}px`;
    glass.style.transform = horizontal ? `translate3d(${alongStart}px, ${crossStart}px, 0)` : `translate3d(${crossStart}px, ${alongStart}px, 0)`;
    glass.style.setProperty("--lsel-press", press.toFixed(3));
    node.toggleAttribute("data-lsel-ready", true);
    node.toggleAttribute("data-lsel-held", press > .35);
    remembered.set(id, { l: s.l, r: s.r });
    if (s.moving || press !== pressTarget || tail !== 0) schedule();
  };
  const schedule = () => { if (!frame) frame = requestAnimationFrame(paint); };

  const select = (next: number, preview?: Span) => {
    if (!preview && next === selected && !drag) return;
    const now = performance.now();
    const fromSpan = preview ?? spanAt(now);
    travel = { from: { l: fromSpan.l, r: fromSpan.r }, to: next, started: now, duration: reducedMotion() ? 0 : duration(Math.abs(next + .5 - (fromSpan.l + fromSpan.r) / 2)) };
    selected = next;
    schedule();
  };

  const itemIndex = (target: EventTarget | null) => {
    const el = target instanceof Element ? target.closest<HTMLElement>("[data-lsel-item]") : null;
    return el && node.contains(el) ? Number(el.dataset.lselItem) : -1;
  };
  const down = (event: PointerEvent) => {
    if (event.button !== 0 || !event.isPrimary) return;
    suppress = false;
    if (itemIndex(event.target) !== selected) return;
    const s = spanAt(performance.now());
    const coord = horizontal ? event.clientX : event.clientY;
    drag = { id: event.pointerId, start: coord, origin: (s.l + s.r) / 2, center: (s.l + s.r) / 2, moved: false, lastAt: performance.now(), lastCenter: (s.l + s.r) / 2, velocity: 0 };
    pressTarget = 1;
    schedule();
  };
  const move = (event: PointerEvent) => {
    if (!drag || drag.id !== event.pointerId) return;
    if (!(event.buttons & 1)) { finish(event, true); return; }
    const coord = horizontal ? event.clientX : event.clientY;
    const delta = coord - drag.start;
    if (!drag.moved) {
      if (Math.abs(delta) < 5) return;
      drag.moved = true;
      try { node.setPointerCapture(event.pointerId); } catch { /* capture is a nicety */ }
    }
    const center = Math.max(.5, Math.min(n - .5, unitAt((pxAt(drag.origin - .5) + pxAt(drag.origin + .5, true)) / 2 + delta)));
    const now = performance.now();
    const elapsed = Math.max(8, now - drag.lastAt);
    drag.velocity = (center - drag.lastCenter) / elapsed * 16;
    drag.lastAt = now;
    drag.lastCenter = center;
    drag.center = center;
    schedule();
  };
  const finish = (event: PointerEvent, cancelled: boolean) => {
    if (!drag || drag.id !== event.pointerId) return;
    const ended = drag;
    drag = null;
    pressTarget = 0;
    if (!ended.moved) { schedule(); return; }
    suppress = true;
    const preview = { l: ended.center - .5, r: ended.center + .5 };
    const target = cancelled ? selected : Math.max(0, Math.min(n - 1, Math.floor(ended.center)));
    const changed = target !== selected;
    select(target, preview);
    if (changed) commit(keys[target]);
  };
  const up = (event: PointerEvent) => finish(event, false);
  const cancel = (event: PointerEvent) => finish(event, true);
  node.addEventListener("pointerdown", down);
  node.addEventListener("pointermove", move);
  node.addEventListener("pointerup", up);
  node.addEventListener("pointercancel", cancel);
  node.addEventListener("lostpointercapture", cancel);
  // A frame requested while the page was hidden may never arrive; repaint when it is shown again.
  const wake = () => { if (document.visibilityState !== "visible") return; cancelAnimationFrame(frame); frame = 0; last = performance.now(); schedule(); };
  document.addEventListener("visibilitychange", wake);
  const observer = new ResizeObserver(() => { measure(); schedule(); });
  observer.observe(node);
  node.querySelectorAll("[data-lsel-item]").forEach(el => observer.observe(el));
  measure();
  paint(performance.now());

  return {
    select: (next: number) => select(next),
    consumeClick: () => { const value = suppress; suppress = false; return value; },
    destroy: () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      document.removeEventListener("visibilitychange", wake);
      node.removeEventListener("pointerdown", down);
      node.removeEventListener("pointermove", move);
      node.removeEventListener("pointerup", up);
      node.removeEventListener("pointercancel", cancel);
      node.removeEventListener("lostpointercapture", cancel);
    },
  };
}
