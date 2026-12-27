import { useEffect, useRef, useState, type ReactNode } from "react";

const REDUCED = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** Never show half a citation marker, half a bold run or half an inline formula while revealing. */
function settle(text: string) {
  let out = text.replace(/\[E?\d*$/, "").replace(/\[$/, "");
  if ((out.match(/\*\*/g)?.length ?? 0) % 2) out = out.replace(/\*\*(?![\s\S]*\*\*)/, "");
  if ((out.replace(/\$\$/g, "").match(/\$/g)?.length ?? 0) % 2) out = out.slice(0, out.lastIndexOf("$"));
  return out;
}

/**
 * Reveals an answer at a steady reading pace when it arrives while the reader is watching.
 * The pace follows the backlog (fast while far behind, never slower than calm reading), so a whole
 * answer arriving from a poll still reads as being written. Answers that were already there render whole.
 */
export function LiveAnswer({ pending, text, children }: { pending: boolean; text: string; children: (visible: string, revealing: boolean) => ReactNode }) {
  const [watched, setWatched] = useState(pending);
  if (pending && !watched) setWatched(true);
  const animate = watched && !REDUCED;
  const [shown, setShown] = useState(0);
  const shownRef = useRef(0);

  useEffect(() => {
    if (!animate || !text) return undefined;
    let raf = 0;
    let last = performance.now();
    let carry = 0;
    const step = (now: number) => {
      if (shownRef.current > text.length) shownRef.current = text.length;
      const backlog = text.length - shownRef.current;
      if (backlog <= 0) { setShown(shownRef.current); return; }
      const dt = Math.min(250, now - last);
      last = now;
      const cps = Math.min(760, Math.max(42, backlog * 4.2));
      carry += cps * dt / 1000;
      const n = Math.floor(carry);
      if (n > 0) {
        carry -= n;
        shownRef.current = Math.min(text.length, shownRef.current + n);
        setShown(shownRef.current);
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [text, animate]);

  if (!text) return null;
  const visible = animate ? Math.min(shown, text.length) : text.length;
  const revealing = animate && visible < text.length;
  return <div className={`live-answer${revealing ? " is-revealing" : ""}`}>{children(revealing ? settle(text.slice(0, visible)) : text, revealing)}</div>;
}
