"""Why are two papers related? Pure functions over data that is already loaded.

Every link carries its evidence: a citation, references both papers cite, topics both
cover, or people who wrote both. Strength combines that evidence; it ranks and
filters links and is never shown as a similarity percentage.
"""
import math
from collections import Counter, defaultdict
from itertools import combinations

from app.services.knowledge_graph import concepts

PER_PAPER = 3        # strongest links kept for each paper
MIN_STRENGTH = 0.15  # below this, a link says nothing useful
MAX_POSTING = 60     # something shared by more papers than this does not tell them apart
WORK_LIMIT = 900
SHOWN_REFERENCES = 12


def _noise(title: str) -> bool:
    """Upstream sometimes parses a running head such as "LANGUAGE MODELS" as a reference."""
    return title.isupper() and len(title.split()) <= 3


def _pairs(owners: dict[str, list[str]]):
    for item, papers in owners.items():
        if 2 <= len(papers) <= MAX_POSTING:
            for pair in combinations(sorted(papers), 2):
                yield pair, item


def _combine(parts) -> float:
    miss = 1.0
    for part in parts:
        miss *= 1 - part
    return 1 - miss


def topic_weights(topics: dict[str, list[str]]) -> dict[str, float]:
    """Rarer topics count more. A broad topic, or a genre such as "survey", counts for nothing."""
    total = len(topics)
    usage = Counter(topic for terms in topics.values() for topic in set(terms))
    scale = math.log(total + 1) or 1
    return {topic: 0.0 if topic in concepts.BROAD | concepts.GENRE else math.log((total + 1) / count) / scale for topic, count in usage.items()}


def _salience(terms: list[str], topic: str) -> float:
    """Topics are ranked, so the first one is what the paper is about."""
    return 1 / (1 + 0.3 * terms.index(topic))


def link_papers(papers: list[str], cites: set[tuple[str, str]], references: dict[str, dict[str, dict]],
                topics: dict[str, list[str]], authors: dict[str, dict[str, str]], similar: set[tuple[str, str]]) -> list[dict]:
    """`references` maps paper -> {reference key: {title, year, ...}}; `authors` maps paper -> {identity: name}."""
    evidence: dict[tuple, dict] = defaultdict(dict)
    for source, target in cites:
        evidence[tuple(sorted((source, target)))].setdefault("cites", []).append((source, target))

    def index(values):
        owners = defaultdict(list)
        for paper in papers:
            for item in set(values.get(paper) or ()):
                owners[item].append(paper)
        return owners

    clean = {paper: {key: ref for key, ref in refs.items() if not _noise(ref["title"])} for paper, refs in references.items()}
    for kind, values in (("references", clean), ("topics", topics), ("authors", authors)):
        for pair, item in _pairs(index(values)):
            evidence[pair].setdefault(kind, []).append(item)
    for pair in similar:
        evidence[tuple(sorted(pair))]["similar"] = [True]

    weights = topic_weights(topics)
    links = []
    for (left, right), found in evidence.items():
        reasons, parts = [], []
        for source, target in sorted(found.get("cites", [])):
            reasons.append({"type": "cites", "source": source, "target": target})
        if reasons:
            parts.append(0.75)
        shared = found.get("references", [])
        if shared:
            coupling = len(shared) / math.sqrt(len(clean[left]) * len(clean[right]))
            parts.append(1 - math.exp(-6 * coupling))
            listed = sorted((clean[left][key] for key in shared), key=lambda ref: (-(ref.get("year") or 0), ref["title"]))
            reasons.append({"type": "references", "count": len(shared), "items": [
                {"title": ref["title"], "year": ref.get("year")} for ref in listed[:SHOWN_REFERENCES]]})
        shares = {topic: weights[topic] * math.sqrt(_salience(topics[left], topic) * _salience(topics[right], topic))
                  for topic in found.get("topics", []) if weights[topic] > 0}
        common = sorted(shares, key=lambda topic: (-shares[topic], topic))
        if common:
            parts.append(1 - math.exp(-0.9 * sum(shares.values())))
            reasons.append({"type": "topics", "count": len(common), "items": common})
        people = sorted(authors[left][key] for key in found.get("authors", []))
        if people:
            parts.append(1 - math.exp(-0.25 * len(people)))
            reasons.append({"type": "authors", "count": len(people), "items": people})
        if "similar" in found:
            parts.append(0.3)
            reasons.append({"type": "similar"})
        strength = _combine(parts)
        if strength >= MIN_STRENGTH:
            links.append({"id": f"{left}|{right}", "source": left, "target": right, "strength": round(strength, 3), "reasons": reasons})

    links.sort(key=lambda link: (-link["strength"], link["id"]))
    used, kept = Counter(), []
    for link in links:
        ends = (link["source"], link["target"])
        cited = any(reason["type"] == "cites" for reason in link["reasons"])
        if cited or any(used[end] < PER_PAPER for end in ends):
            kept.append(link)
            used.update(ends)
    return kept


def group_papers(papers: list[str], links: list[dict], topics: dict[str, list[str]]) -> list[dict]:
    """Communities of linked papers, named by the topics that set each one apart."""
    import networkx as nx

    graph = nx.Graph()
    graph.add_nodes_from(papers)
    graph.add_weighted_edges_from((link["source"], link["target"], link["strength"]) for link in links)
    found = [sorted(group) for group in nx.community.louvain_communities(graph, weight="weight", seed=42) if len(group) > 1]
    if len(found) == 1 and len(found[0]) == len(papers):
        return []  # one group holding everything says nothing
    found.sort(key=lambda group: (-len(group), group[0]))
    weights = topic_weights(topics)
    groups, taken = [], set()
    for index, members in enumerate(found):
        count = Counter(topic for paper in members for topic in set(topics.get(paper) or ()))
        usage = Counter(topic for terms in topics.values() for topic in set(terms))
        # Shared inside the group first, then distinctive outside it.
        ranked = sorted((topic for topic in count if topic not in concepts.BROAD and topic not in concepts.GENRE), key=lambda topic: (
            -(count[topic] / len(members)) * (count[topic] / usage[topic]) * (1 if count[topic] > 1 else 0.3), -weights[topic], topic))
        names = [topic for topic in ranked if topic not in taken and count[topic] > 1][:2] or [topic for topic in ranked if topic not in taken][:1]
        taken.update(names)
        groups.append({"id": f"group:{index}", "label": " · ".join(names) or f"第 {index + 1} 组", "topics": ranked[:6], "papers": members})
    return groups


def works(references: dict[str, dict[str, dict]], in_scope: set[str]) -> list[dict]:
    """Cited works that are not in the collection, those shared by most papers first."""
    owners, details = defaultdict(list), {}
    for paper, refs in references.items():
        for key, ref in refs.items():
            if key not in in_scope and not _noise(ref["title"]):
                owners[key].append(paper)
                details[key] = ref
    ranked = sorted(owners, key=lambda key: (-len(owners[key]), -(details[key].get("citation_count") or 0), details[key]["title"], key))
    return [{"id": key, "title": details[key]["title"], "year": details[key].get("year"),
             "citation_count": details[key].get("citation_count"), "paper_id": details[key].get("paper_id"),
             "papers": sorted(owners[key]), "topics": concepts.mentions(details[key]["title"])} for key in ranked[:WORK_LIMIT]]
