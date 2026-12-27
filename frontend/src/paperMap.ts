import type { CitedWork, EntityGraph, EntityNode, LinkReason, PaperGroup, PaperLink, ReasonType } from "./graphData";

/** Contents and wording of the literature map. Pure functions: no DOM, no React, no geometry. */
export const PAPER_LIMIT = 120;
const TOPIC_LIMIT = 48;

export function reasonOf<T extends ReasonType>(link: PaperLink, type: T) {
  return link.reasons.find(reason => reason.type === type) as Extract<LinkReason, { type: T }> | undefined;
}

/** The single most telling reason, short enough to sit on the line. */
export function linkLabel(link: PaperLink): string {
  if (reasonOf(link, "cites")) return "引用";
  const references = reasonOf(link, "references"), authors = reasonOf(link, "authors"), topics = reasonOf(link, "topics");
  if (references && references.count >= 3) return `${references.count} 篇共同参考文献`;
  if (authors && authors.count >= 2) return `${authors.count} 位共同作者`;
  if (topics) return topics.items[0];
  if (references) return `${references.count} 篇共同参考文献`;
  if (authors) return `共同作者 ${authors.items[0]}`;
  return "主题相似";
}

/** One sentence per reason, used wherever there is room to explain. */
export function reasonText(reason: LinkReason, from: string): string {
  switch (reason.type) {
    case "cites": return reason.source === from ? "引用了这篇" : "被这篇引用";
    case "references": return `共同引用 ${reason.count} 篇文献`;
    case "topics": return `都涉及${reason.items.slice(0, 3).join("、")}`;
    case "authors": return `共同作者：${reason.items.slice(0, 3).join("、")}${reason.count > 3 ? ` 等 ${reason.count} 人` : ""}`;
    case "similar": return "主题相似（来自论文推荐）";
  }
}

/** "AgentMath: Empowering …" reads as a name plus a description. */
export function splitTitle(title: string): { name: string; rest: string } {
  const match = title.match(/^([^:：]{3,72})[:：]\s*(.+)$/);
  return match ? { name: match[1].trim(), rest: match[2].trim() } : { name: title, rest: "" };
}

export function publishedLabel(paper: EntityNode): string {
  const value = paper.published || (paper.year ? String(paper.year) : "");
  return value ? value.replace("-", ".") : "年份未知";
}

function publishedAt(paper: EntityNode): number | null {
  const match = (paper.published || String(paper.year ?? "")).match(/^(\d{4})(?:-(\d{2}))?/);
  // Without a month, the middle of the year is the least wrong place.
  return match ? Number(match[1]) + (match[2] ? (Number(match[2]) - 1) / 12 : 0.5) : null;
}

export interface MapTopic { label: string; papers: string[]; works: string[] }
export interface PaperMapData {
  papers: EntityNode[]; links: PaperLink[]; groups: PaperGroup[]; works: CitedWork[]; topics: MapTopic[]; hidden: number;
  /** Colour index of each paper: its group, or the paper itself when the papers form no groups. */
  hues: Map<string, number>;
}

/** What the map draws: the best connected papers, the works they cite, and the topics that tie them together. */
export function mapData(graph: EntityGraph): PaperMapData {
  const all = graph.nodes.filter(node => node.kind === "paper");
  const degree = new Map<string, number>();
  for (const link of graph.links ?? []) for (const id of [link.source, link.target]) degree.set(id, (degree.get(id) ?? 0) + link.strength);
  const papers = all.length <= PAPER_LIMIT ? all
    : [...all].sort((a, b) => (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0) || a.id.localeCompare(b.id)).slice(0, PAPER_LIMIT);
  const ids = new Set(papers.map(paper => paper.id));
  const links = (graph.links ?? []).filter(link => ids.has(link.source) && ids.has(link.target));
  const groups = (graph.groups ?? []).map(group => ({ ...group, papers: group.papers.filter(id => ids.has(id)) })).filter(group => group.papers.length);
  const works = (graph.works ?? []).map(work => ({ ...work, papers: work.papers.filter(id => ids.has(id)) })).filter(work => work.papers.length);

  const broad = new Set(graph.broad_topics ?? []);
  const topics = new Map<string, MapTopic>();
  const topic = (label: string) => topics.get(label) ?? topics.set(label, { label, papers: [], works: [] }).get(label)!;
  for (const paper of papers) for (const label of new Set(paper.topics ?? [])) if (!broad.has(label)) topic(label).papers.push(paper.id);
  for (const work of works) for (const label of work.topics ?? []) topic(label).works.push(work.id);

  const hues = new Map(groups.length > 1
    ? groups.flatMap((group, index) => group.papers.map(id => [id, index] as const))
    : papers.map((paper, index) => [paper.id, index] as const));
  return {
    papers, links, groups, works, hues, hidden: all.length - papers.length,
    topics: [...topics.values()].sort((a, b) => b.papers.length * 6 + b.works.length - a.papers.length * 6 - a.works.length || a.label.localeCompare(b.label)),
  };
}

export type NodeKind = "paper" | "topic" | "work";
export interface MapNode {
  id: string; kind: NodeKind; label: string; /** -1 belongs to no single colour. */ hue: number; r: number;
  at: number | null; /** Which names appear first. */ rank: number; papers: string[];
}
export interface MapEdge { a: number; b: number; kind: "link" | "topic" | "cite" | "theme"; hue: number; weight: number; id?: string }
export interface PaperNetwork { nodes: MapNode[]; edges: MapEdge[]; index: Map<string, number> }

export const topicId = (label: string) => `topic:${label}`;
export const workId = (id: string) => `ref:${id}`;

/** Topics worth a place of their own: they must connect things, not merely describe one paper. */
export function drawnTopics(data: PaperMapData): MapTopic[] {
  return data.topics.filter(item => item.papers.length ? item.papers.length + item.works.length > 1 : item.works.length > 3).slice(0, TOPIC_LIMIT);
}

export function buildNetwork(data: PaperMapData): PaperNetwork {
  const hueOf = (papers: string[]) => {
    const hues = papers.map(id => data.hues.get(id) ?? -1), first = hues[0] ?? -1;
    return hues.every(hue => hue === first) ? first : -1;
  };
  const nodes: MapNode[] = data.papers.map(paper => ({
    id: paper.id, kind: "paper", label: splitTitle(paper.label).name, hue: data.hues.get(paper.id) ?? -1,
    r: 13 + Math.min(7, Math.log10((paper.citation_count ?? 0) + 1) * 2.2), at: publishedAt(paper), rank: 1000, papers: [paper.id],
  }));
  const works = new Map(data.works.map(work => [work.id, work]));
  const topics = drawnTopics(data);
  for (const item of topics) nodes.push({
    id: topicId(item.label), kind: "topic", label: item.label, r: 4.5 + Math.min(5, Math.sqrt(item.papers.length * 3 + item.works.length) * 0.7),
    hue: hueOf([...item.papers, ...item.works.flatMap(id => works.get(id)!.papers)]), at: null, rank: 100 + item.papers.length * 6 + item.works.length, papers: item.papers,
  });
  for (const work of data.works) {
    const fame = Math.log10((work.citation_count ?? 0) + 1);
    nodes.push({
      id: workId(work.id), kind: "work", label: splitTitle(work.title).name, hue: hueOf(work.papers), r: 1.9 + fame * 0.9 + (work.papers.length - 1) * 0.9,
      at: work.year ?? null, rank: fame + (work.papers.length - 1) * 2.4, papers: work.papers,
    });
  }
  const index = new Map(nodes.map((node, i) => [node.id, i]));
  const edges: MapEdge[] = [];
  const join = (from: string, to: string, kind: MapEdge["kind"], hue: number, weight = 1, id?: string) => {
    const a = index.get(from), b = index.get(to);
    if (a !== undefined && b !== undefined) edges.push({ a, b, kind, hue, weight, id });
  };
  for (const work of data.works) for (const paper of work.papers) join(paper, workId(work.id), "cite", data.hues.get(paper) ?? -1);
  for (const item of topics) {
    for (const id of item.works) join(topicId(item.label), workId(id), "theme", nodes[index.get(workId(id))!].hue);
    for (const paper of item.papers) join(paper, topicId(item.label), "topic", data.hues.get(paper) ?? -1);
  }
  for (const link of data.links) join(link.source, link.target, "link", -1, link.strength, link.id);
  return { nodes, edges, index };
}

export interface Focus { nodes: Set<string>; edges: Set<number> }

/** Everything that stays lit for one selection id. For a link, that is the evidence itself: what both papers share. */
export function focusOf(id: string, data: PaperMapData, network: PaperNetwork): Focus | null {
  if (!id) return null;
  const { nodes, edges, index } = network;
  const lit = (keep: (edge: MapEdge, i: number) => boolean, extra: string[] = []): Focus => {
    const found: Focus = { nodes: new Set(extra), edges: new Set() };
    edges.forEach((edge, i) => { if (keep(edge, i)) { found.edges.add(i); found.nodes.add(nodes[edge.a].id).add(nodes[edge.b].id); } });
    return found;
  };
  const own = index.get(id);
  if (own !== undefined) return lit(edge => edge.a === own || edge.b === own, [id]);
  const link = data.links.find(item => item.id === id);
  if (link) {
    const a = index.get(link.source)!, b = index.get(link.target)!;
    const beside = (paper: number) => new Set(edges.filter(edge => edge.kind !== "link" && edge.a === paper).map(edge => edge.b));
    const left = beside(a), right = beside(b);
    return lit(edge => edge.id === id || (edge.a === a || edge.a === b) && left.has(edge.b) && right.has(edge.b), [link.source, link.target]);
  }
  const group = data.groups.find(item => item.id === id);
  if (group) {
    const members = new Set(group.papers.map(paper => index.get(paper)!));
    return lit(edge => members.has(edge.a) && (edge.kind !== "link" || members.has(edge.b)), group.papers);
  }
  const topic = id.startsWith("topic:") ? data.topics.find(item => topicId(item.label) === id) : undefined;
  return topic ? { nodes: new Set([...topic.papers, ...topic.works.map(workId)]), edges: new Set() } : null;
}

/** Ids of matching papers, topics and cited works, papers first; null without a query. */
export function searchMap(data: PaperMapData, query: string): string[] | null {
  const term = query.trim().toLocaleLowerCase();
  if (!term) return null;
  const has = (values: string[]) => values.some(value => value.toLocaleLowerCase().includes(term));
  return [
    ...data.papers.filter(paper => has([paper.label, ...(paper.authors ?? []), ...(paper.topics ?? [])])).map(paper => paper.id),
    ...data.topics.filter(item => has([item.label])).map(item => topicId(item.label)),
    ...data.works.filter(work => has([work.title])).map(work => workId(work.id)),
  ];
}
