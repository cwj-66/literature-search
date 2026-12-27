import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";

const NEAR_BOTTOM = 72;
const reduced = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/**
 * Follows new content only while the reader sits at the bottom. Scrolled up, the view stays put and a
 * "new message" prompt appears instead. Height changes the reader causes (opening a detail) never count
 * as new content: mark them with `quiet()` from a click-capture handler.
 */
export function useFollow(logRef: RefObject<HTMLElement | null>, contentRef: RefObject<HTMLElement | null>, initialTop?: number) {
  const pinned = useRef(true);
  const quietUntil = useRef(0);
  const lastHeight = useRef(0);
  const [behind, setBehind] = useState(false);

  useLayoutEffect(() => {
    const log = logRef.current;
    const content = contentRef.current;
    if (!log || !content) return undefined;
    lastHeight.current = content.offsetHeight;
    log.scrollTop = initialTop ?? log.scrollHeight;
    pinned.current = initialTop == null || log.scrollHeight - log.clientHeight - log.scrollTop < 1;
    const observer = new ResizeObserver(() => {
      const height = content.offsetHeight;
      const grew = height > lastHeight.current + 1;
      lastHeight.current = height;
      if (performance.now() < quietUntil.current) { if (grew) pinned.current = false; return; }
      const near = log.scrollHeight - log.clientHeight - log.scrollTop < NEAR_BOTTOM;
      if (pinned.current) log.scrollTop = log.scrollHeight;
      else if (grew && !near) setBehind(true);
    });
    observer.observe(content);
    const onScroll = () => {
      const near = log.scrollHeight - log.clientHeight - log.scrollTop < NEAR_BOTTOM;
      pinned.current = near;
      if (near) setBehind(false);
    };
    log.addEventListener("scroll", onScroll, { passive: true });
    return () => { observer.disconnect(); log.removeEventListener("scroll", onScroll); };
  }, [logRef, contentRef, initialTop]);

  const jump = useCallback(() => {
    const log = logRef.current;
    if (!log) return;
    pinned.current = true;
    setBehind(false);
    log.scrollTo({ top: log.scrollHeight, behavior: reduced() ? "auto" : "smooth" });
  }, [logRef]);
  /** The reader is sending: always follow from here. */
  const pin = useCallback(() => { pinned.current = true; quietUntil.current = 0; setBehind(false); }, []);
  /** The next height change comes from the reader's own action. */
  const quiet = useCallback(() => { quietUntil.current = performance.now() + 450; }, []);
  return { behind, jump, pin, quiet };
}
