"""What to read next, worked out from data already stored about the selected papers. No external calls.

Two sources are combined: the reference lists behind the literature map, and the
candidates that the background relation job saved for each paper.
"""
import json
import math
import re

from app.infrastructure.db import connection
from app.services.knowledge_graph import knowledge_graph
from app.services.papers import library
from app.services.papers.paper_merge import identity_keys
from app.services.retrieval import recommend, relation_precompute

PER_KIND = 24
KINDS = ("shared", "cited", "citing", "similar")
# Words that nearly every paper in the field contains. Alone they relate nothing.
GENERIC = set("""large language languages model models llm llms learning training data dataset datasets method methods approach
task tasks performance results paper framework system systems using based via new novel neural network networks deep
improve improving evaluation knowledge information text natural processing""".split())


def _title_key(title: str) -> str:
    return re.sub(r"\W+", "", title).casefold()


def telling_terms(terms: list[str], limit: int = 4) -> list[str]:
    """"fine-tuning large language" says "fine-tuning"; "large language" says nothing."""
    kept: list[str] = []
    for term in terms:
        words = term.split()
        while words and words[0].casefold() in GENERIC:
            words.pop(0)
        while words and words[-1].casefold() in GENERIC:
            words.pop()
        text = " ".join(words)
        if len(text) > 2 and not any(text.casefold() in other.casefold() for other in kept):
            kept = [other for other in kept if other.casefold() not in text.casefold()] + [text]
    return kept[:limit]


def saved_candidates(local_id: str) -> list[dict]:
    """The full candidate list when it is cached, otherwise the short snapshot kept for every paper."""
    with connection() as db:
        row = db.execute("SELECT payload FROM paper_relations WHERE source_local_id = ? ORDER BY computed_at DESC LIMIT 1",
                         (local_id,)).fetchone()
    payload = None
    if row:
        try:
            payload = json.loads(row["payload"])
        except ValueError:
            pass
    payload = payload or relation_precompute.read(local_id)["payload"] or {}
    recommendations = payload.get("recommendations") or {}
    found = {}
    for item in [*(recommendations.get("items") or []), *(entry for group in recommendations.get("groups") or [] for entry in group.get("items") or [])]:
        if item.get("id") and item.get("title"):
            found.setdefault(item["id"], item)
    return list(found.values())


class _Pool:
    """Candidates merged across papers and providers."""

    def __init__(self):
        self.items: list[dict] = []
        self.by_key: dict[str, dict] = {}

    def add(self, keys: list[str], values: dict) -> dict:
        names = [*keys, "title:" + _title_key(values["title"])]
        entry = next((self.by_key[name] for name in names if name in self.by_key), None)
        if entry is None:
            entry = {"id": keys[0], "aliases": [], "authors": [], "abstract": None, "venue": None, "url": None, "year": None,
                     "citation_count": None, "sources": [], "cited_by": [], "cites": [], "alike": {}, **values}
            self.items.append(entry)
        else:
            for field, value in values.items():
                if value and not entry.get(field):
                    entry[field] = value
            entry["citation_count"] = max((n for n in (entry["citation_count"], values.get("citation_count")) if n is not None), default=None)
        # Title-only references participate in matching, but cannot be opened.
        aliases = dict.fromkeys([*entry["aliases"], *keys])
        entry["aliases"] = [key for key in aliases if not key.startswith("ref:")]
        if entry["aliases"]:
            entry["id"] = entry["aliases"][0]
        for name in names:
            self.by_key[name] = entry
        return entry


def _note(owners: list[str], owner: str) -> None:
    if owner not in owners:
        owners.append(owner)


def suggest(ids: list[str]) -> dict:
    seeds = {}
    for raw in ids:
        seed = library.get_paper(raw)
        if seed is not None:
            seeds.setdefault(seed.local_id, seed)
    own = {key for seed in seeds.values() for key in identity_keys(seed) | {seed.id, seed.local_id, recommend.canonical_id(seed)}}
    own_titles = {_title_key(seed.title) for seed in seeds.values()}
    pool, pending = _Pool(), []

    graph = knowledge_graph.build(references=list(seeds)) if seeds else {"works": []}
    for work in graph["works"]:
        entry = pool.add([work["paper_id"] or f"ref:{work['id']}"], {
            "title": work["title"], "year": work.get("year"), "citation_count": work.get("citation_count")})
        for owner in work["papers"]:
            _note(entry["cited_by"], owner.removeprefix("paper:"))

    for local_id in seeds:
        relation_precompute.ensure_job(local_id)
        if relation_precompute.read(local_id)["status"] in {"queued", "running"}:
            pending.append(local_id)
        for item in saved_candidates(local_id):
            keys = list(dict.fromkeys([item["id"], *(item.get("aliases") or [])]))
            directions = {evidence.get("type") for evidence in item.get("evidence") or []}
            terms = telling_terms(item.get("shared_keywords") or [])
            close = isinstance(item.get("semantic_score"), (int, float)) and item["semantic_score"] >= 0.6
            # One common word such as "fine-tuning" is a coincidence; two, or a phrase, is a subject.
            alike = close or len(terms) > 1 or any(" " in term for term in terms)
            if not directions & {"in", "out"} and not alike:
                continue
            entry = pool.add(keys, {field: item.get(field) for field in
                                    ("title", "authors", "year", "venue", "abstract", "url", "citation_count", "sources")})
            if "out" in directions:
                _note(entry["cited_by"], local_id)
            if "in" in directions:
                _note(entry["cites"], local_id)
            if terms or close:
                entry["alike"][local_id] = {"terms": terms, "score": max(item.get("semantic_score") or 0, item.get("keyword_score") or 0)}

    ranked: dict[str, list] = {kind: [] for kind in KINDS}
    for entry in pool.items:
        if entry["id"].startswith("ref:") or own & set(entry["aliases"]) or _title_key(entry["title"]) in own_titles:
            continue
        fame = math.log10((entry["citation_count"] or 0) + 1)
        alike = sum(match["score"] for match in entry["alike"].values())
        kind = "shared" if len(entry["cited_by"]) > 1 else "citing" if entry["cites"] else "cited" if entry["cited_by"] else "similar"
        # Something with an abstract can be judged on the page, so it goes first among near equals.
        order = {"shared": (len(entry["cited_by"]), fame), "cited": (bool(entry["abstract"]), fame + alike),
                 "citing": (len(entry["cites"]), alike + fame / 10), "similar": (len(entry["alike"]), alike)}[kind]
        ranked[kind].append((order, entry))
    items = []
    for kind in KINDS:
        for _, entry in sorted(ranked[kind], key=lambda pair: (pair[0], pair[1]["title"]), reverse=True)[:PER_KIND]:
            alike = [{"paper": owner, "terms": match["terms"]} for owner, match in entry.pop("alike").items()]
            items.append({**entry, "kind": kind, "alike": alike})
    return {"papers": [{"id": seed.local_id, "title": seed.title} for seed in seeds.values()], "items": items, "pending_ids": pending}