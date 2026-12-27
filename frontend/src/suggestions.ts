import type { Suggestion, Suggestions } from "./api";
import { splitTitle } from "./paperMap";
import type { Paper } from "./types";

/** Recommended papers: the four ways one can relate to the reader's own, named by what they are good for. */
export type Kind = Suggestion["kind"];
export const KINDS: { key: Kind; name: string; meaning: string }[] = [
  { key: "shared", name: "基础必读", meaning: "你的多篇论文都引用了它们" },
  { key: "similar", name: "同类研究", meaning: "和你的论文研究相近的问题" },
  { key: "citing", name: "后续进展", meaning: "引用了你的论文的新研究" },
  { key: "cited", name: "参考文献", meaning: "你的论文引用过的重要文献" },
];
export const kindName = (kind: Kind) => KINDS.find(item => item.key === kind)!.name;

/** The last answer for each set of papers, so that going back shows it at once. */
export const suggestionCache = new Map<string, Suggestions>();
export const suggestionKey = (workspaceId: string, papers: string[]) => `${workspaceId}:${papers.join()}`;

const HIDDEN_KEY = "recommend-hidden";
function allHidden(): Record<string, string[]> {
  try {
    const value = JSON.parse(localStorage.getItem(HIDDEN_KEY) || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}
export const hiddenSuggestions = (workspaceId: string) => allHidden()[workspaceId] ?? [];
export function hideSuggestions(workspaceId: string, ids: string[]) {
  try { localStorage.setItem(HIDDEN_KEY, JSON.stringify({ ...allHidden(), [workspaceId]: ids })); } catch { return; }
}

export function suggestedPaper(item: Suggestion): Paper {
  const own = (prefix: string) => [item.id, ...item.aliases].find(id => id.startsWith(prefix))?.slice(prefix.length) ?? null;
  return {
    id: item.id, title: item.title, authors: item.authors, abstract: item.abstract, year: item.year, venue: item.venue, sources: item.sources ?? [],
    url: item.url, pdf_url: null, citation_count: item.citation_count, arxiv_id: own("arxiv:"), doi: own("doi:"), semantic_scholar_id: own("s2:"), ccf_rank: null, cas_partition: null,
  };
}

export const paperNames = (data: Suggestions | null) => new Map((data?.papers ?? []).map(paper => [paper.id, splitTitle(paper.title).name]));

/** Why this paper is here, in terms of the papers the reader already has. */
export function reasonOf(item: Suggestion, names: Map<string, string>): string {
  const list = (ids: string[]) => ids.length > 3 ? `${ids.slice(0, 2).map(id => names.get(id)).join("、")} 等 ${ids.length} 篇` : ids.map(id => names.get(id)).join("、");
  if (item.kind === "shared") return `${list(item.cited_by)} 都引用了它`;
  if (item.kind === "cited") return `${list(item.cited_by)} 引用了它`;
  if (item.kind === "citing") return `它引用了 ${list(item.cites)}`;
  const terms = [...new Set(item.alike.flatMap(match => match.terms))].slice(0, 3);
  return `和 ${list(item.alike.map(match => match.paper))} 相近${terms.length ? `，都涉及 ${terms.join("、")}` : ""}`;
}

/** Every relation to the reader's papers, one line each. */
export function relationsOf(item: Suggestion): { paper: string; text: string }[] {
  const lines = new Map<string, string[]>();
  const add = (paper: string, text: string) => lines.set(paper, [...(lines.get(paper) ?? []), text]);
  item.cited_by.forEach(paper => add(paper, "引用了它"));
  item.cites.forEach(paper => add(paper, "被它引用"));
  item.alike.forEach(({ paper, terms }) => add(paper, terms.length ? `都涉及 ${terms.join("、")}` : "主题相近"));
  return [...lines].map(([paper, texts]) => ({ paper, text: texts.join("，") }));
}

/** A few to start with: the best of each kind in turn. */
export function mixed(items: Suggestion[], count: number): Suggestion[] {
  const groups = KINDS.map(({ key }) => items.filter(item => item.kind === key)), found: Suggestion[] = [];
  for (let row = 0; found.length < count && groups.some(group => group[row]); row++)
    for (const group of groups) if (group[row] && found.length < count) found.push(group[row]);
  return found;
}
