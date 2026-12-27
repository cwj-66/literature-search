import type { SearchResponse } from "./types";

export const FIRST_QUERY = "Retrieval-Augmented Generation";
const RECENT_KEY = "recent-searches";
const RECENT_LIMIT = 8;

export function recentSearches(): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
    return Array.isArray(value) ? value.filter(item => typeof item === "string").slice(0, RECENT_LIMIT) : [];
  } catch { return []; }
}

export function saveSearches(list: string[]) {
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, RECENT_LIMIT))); } catch { return; }
}

export function rememberSearch(query: string) {
  saveSearches([query, ...recentSearches().filter(item => item !== query)]);
}

// A bare search route already shows a real query before any filter adds it to the URL.
export function searchQuery(asked: string | null) {
  return asked?.trim() || recentSearches()[0] || FIRST_QUERY;
}

// The first NDJSON frame can report only pending providers. A final empty
// response, unlike a progress update, must still clear the previous results.
export function showSearchFrame(data: SearchResponse, hasCachedSheet: boolean) {
  return !data.pending_sources?.length || (!hasCachedSheet && data.papers.length > 0);
}
