import { useEffect, useState, useSyncExternalStore } from "react";

export function useSessionState<T>(key: string, initial: T, validate?: (value: T) => boolean) {
  const [value, setValue] = useState<T>(() => {
    try {
      const stored = sessionStorage.getItem(key);
      const parsed = stored ? JSON.parse(stored) as T : initial;
      return validate && !validate(parsed) ? initial : parsed;
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    try { sessionStorage.setItem(key, JSON.stringify(value)); } catch { return; }
  }, [key, value]);
  return [value, setValue] as const;
}

export function useCollapsed(key: string) {
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem(key) === "1"; } catch { return false; }
  });
  const toggle = () => setCollapsed(value => {
    const next = !value;
    try { localStorage.setItem(key, next ? "1" : "0"); } catch { return next; }
    return next;
  });
  return [collapsed, toggle] as const;
}

export function useMediaQuery(query: string) {
  return useSyncExternalStore(
    listener => {
      const media = window.matchMedia(query);
      media.addEventListener("change", listener);
      return () => media.removeEventListener("change", listener);
    },
    () => window.matchMedia(query).matches,
  );
}
