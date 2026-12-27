"""Workspace graph from metadata, saved keywords, and confirmed citations."""
import hashlib
import json
import re
import unicodedata
from datetime import datetime, timezone

import httpx

from app.infrastructure.db import connection
from app.services.knowledge_graph import concepts, paper_links
from app.services.papers import library

UNKNOWN = "论文未明确说明"
ALIASES = {
    "rag": "RAG",
    "retrieval-augmented generation": "RAG",
    "retrieval augmented generation": "RAG",
    "retrieval-augmented": "RAG",
    "retrieval augmented": "RAG",
    "检索增强生成": "RAG",
    "检索增强": "RAG",
    "hallucination": "Hallucination",
    "hallucinations": "Hallucination",
}
PREPRINT = re.compile(r"^\s*(?:arxiv|corr\b)", re.IGNORECASE)
REFERENCE_BATCH = 50
UNRELIABLE = ("未知", "暂不可用", "已停用", "无法核验", "不完整", "缺少")
HYPHEN = re.compile(r"[-_/]")


def _object(raw):
    try:
        value = json.loads(raw)
        return value if isinstance(value, dict) else {}
    except (ValueError, TypeError):
        return {}


def _clean(label: str) -> str:
    return " ".join(unicodedata.normalize("NFKC", label).replace("‐", "-").replace("–", "-").replace("—", "-").split())


def _stable(kind: str, identity: str) -> str:
    digest = hashlib.sha256(identity.casefold().encode()).hexdigest()[:20]
    return f"{kind}:{digest}"


def canonical_keyword(term: str) -> str | None:
    text = _clean(term)
    if not text or text in (UNKNOWN, "未知"):
        return None
    return ALIASES.get(text.casefold()) or concepts.canonical(text) or text


def expand_keywords(term: str) -> list[str]:
    label = canonical_keyword(term)
    if not label:
        return []
    result = [label]
    seen = {label.casefold()}
    for part in HYPHEN.split(_clean(term)):
        mapped = ALIASES.get(part.casefold())
        if mapped and mapped.casefold() not in seen:
            seen.add(mapped.casefold())
            result.append(mapped)
    return result


def fallback_keywords(title: str, abstract: str | None, allowed: set[str] | None = None) -> list[str]:
    """Topics for a paper without a saved analysis, taken literally from its title and abstract."""
    return concepts.extract(title, abstract, allowed)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _save_query(local_id: str, status: str, message: str, payload: dict) -> None:
    with connection() as db, db:
        db.execute(
            """INSERT INTO citation_queries (local_id, status, message, payload, queried_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(local_id) DO UPDATE SET status = excluded.status, message = excluded.message,
            payload = excluded.payload, queried_at = excluded.queried_at""",
            (local_id, status, message, json.dumps(payload, ensure_ascii=False), _now()),
        )


def _published(paper, payload: dict) -> str | None:
    """Best available publication date, as YYYY-MM when the month is known."""
    match = re.fullmatch(r"(\d{2})(0[1-9]|1[0-2])\.\d{4,5}", paper.arxiv_id or "")
    if match and paper.year and abs(paper.year - 2000 - int(match[1])) <= 1:
        return f"20{match[1]}-{match[2]}"
    stamp = payload.get("published")
    if isinstance(stamp, str) and re.match(r"\d{4}-\d{2}", stamp):
        return stamp[:7]
    return str(paper.year) if paper.year else None


def _load_query(db, local_id: str):
    return db.execute("SELECT * FROM citation_queries WHERE local_id = ?", (local_id,)).fetchone()


def build(limit: int = 80, references: list[str] | None = None) -> dict:
    nodes, edges, missing = {}, [], []

    def entity(kind, label, identity, provenance="metadata"):
        key = _stable(kind, identity)
        if key not in nodes:
            nodes[key] = {"id": key, "kind": kind, "label": label, "provenance": provenance}
        elif provenance == "model":
            nodes[key]["provenance"] = "model"
        return key

    with connection() as db:
        total = db.execute("SELECT COUNT(*) FROM papers").fetchone()[0]
        if references is None:
            rows = db.execute("SELECT * FROM papers ORDER BY imported_at DESC, local_id LIMIT ?", (limit,)).fetchall()
        else:
            resolved, found = {}, set()
            refs = list(dict.fromkeys(references))
            for offset in range(0, len(refs), 400):
                batch = refs[offset:offset + 400]
                marks = ",".join("?" for _ in batch)
                matches = db.execute(f"""SELECT p.*, k.key AS alias FROM papers p
                    LEFT JOIN paper_keys k ON p.local_id = k.local_id
                    WHERE p.local_id IN ({marks}) OR k.key IN ({marks})""", batch + batch).fetchall()
                for row in matches:
                    resolved[row["local_id"]] = row
                    found.add(row["local_id"])
                    found.add(row["alias"])
            missing = [ref for ref in refs if ref not in found]
            rows = sorted(resolved.values(), key=lambda row: (row["imported_at"], row["local_id"]), reverse=True)

        aliases = {}
        papers = []
        pending_fallback = []
        analyzed_terms = set()
        reference_lists = {}
        for row in rows:
            paper = library.as_paper(row)
            key = "paper:" + paper.local_id
            paper_aliases = [paper.local_id, paper.id]
            for alias in db.execute("SELECT key FROM paper_keys WHERE local_id = ?", (paper.local_id,)):
                aliases[alias[0]] = key
                paper_aliases.append(alias[0])
            aliases[paper.local_id] = aliases[paper.id] = key
            author_ids = list(paper.author_ids)
            query = _load_query(db, paper.local_id)
            saved = _object(query["payload"]) if query else {}
            reference_lists[key] = saved.get("references") if isinstance(saved.get("references"), list) else []
            nodes[key] = {
                "id": key, "kind": "paper", "label": paper.title, "year": paper.year,
                "paper_id": paper.id, "local_id": paper.local_id, "aliases": list(dict.fromkeys(paper_aliases)),
                "url": paper.url, "authors": paper.authors, "author_ids": author_ids,
                "abstract": paper.abstract, "venue": paper.venue, "sources": paper.sources,
                "published": _published(paper, saved), "references_ready": "references" in saved,
                "citation_count": saved.get("citation_count") if isinstance(saved.get("citation_count"), int) else paper.citation_count,
                "provenance": "metadata", "analysis": None,
                "citation_status": "not_queried", "citation_note": "尚未查询引用关系",
            }
            for index, author in enumerate(paper.authors):
                name = author.strip()
                if not name:
                    continue
                author_id = author_ids[index].strip() if index < len(author_ids) and isinstance(author_ids[index], str) else ""
                if author_id:
                    identity, origin = f"id:{author_id}", "metadata"
                else:
                    identity, origin = f"name:{_clean(name).casefold()}", "name_match"
                edges.append({"source": key, "target": entity("author", name, identity, origin), "relation": "authored_by", "provenance": origin})
            # Every preprint shares the same server. That relates nothing, so it is not an entity.
            if paper.venue and paper.venue.strip() and not PREPRINT.match(paper.venue):
                venue = _clean(paper.venue)
                edges.append({"source": key, "target": entity("venue", venue, venue.casefold()), "relation": "published_in", "provenance": "metadata"})
            result = db.execute("SELECT * FROM analysis_results WHERE local_id = ? ORDER BY generated_at DESC, result_id DESC LIMIT 1", (paper.local_id,)).fetchone()
            added = False
            if result:
                payload = _object(result["payload"])
                if payload:
                    nodes[key]["analysis"] = {
                        "technical_method": payload.get("technical_method") if isinstance(payload.get("technical_method"), str) else None,
                        "innovations": [item for item in payload.get("innovations", []) if isinstance(item, str)] if isinstance(payload.get("innovations"), list) else [],
                        **{field: result[field] for field in ("result_id", "analysis_basis", "model_name", "generated_at", "source_url", "degradation_reason")},
                    }
                    seen_terms = set()
                    for term in payload.get("keywords", [])[:12] if isinstance(payload.get("keywords"), list) else []:
                        if not isinstance(term, str):
                            continue
                        for label in expand_keywords(term[:80]):
                            if label.casefold() in seen_terms:
                                continue
                            seen_terms.add(label.casefold())
                            analyzed_terms.add(label)
                            target = entity("keyword", label, label.casefold(), "model")
                            edges.append({
                                "source": key, "target": target, "relation": "has_keyword", "provenance": "model",
                                "result_id": result["result_id"], "generated_at": result["generated_at"],
                                "analysis_basis": result["analysis_basis"], "source_url": result["source_url"],
                            })
                            added = True
            if not added:
                pending_fallback.append((key, paper))
            papers.append(nodes[key])
        # Link citations only once every alias is known, whatever the import order was.
        for paper in papers:
            _apply_citations(db, paper, aliases, edges)
        for key, paper in pending_fallback:
            seen_terms = set()
            for label in fallback_keywords(paper.title, paper.abstract, analyzed_terms):
                if label.casefold() in seen_terms:
                    continue
                seen_terms.add(label.casefold())
                target = entity("keyword", label, label.casefold(), "metadata")
                edges.append({"source": key, "target": target, "relation": "has_keyword", "provenance": "metadata"})

    edges = list({(item["source"], item["target"], item["relation"]): item for item in edges}.values())
    for paper in papers:
        linked = [item for item in edges if item["relation"] == "cites" and paper["id"] in (item["source"], item["target"])]
        if linked and paper["citation_status"] in ("not_queried", "none_in_scope"):
            paper["citation_status"] = "linked"
            paper["citation_note"] = f"已确认 {len(linked)} 条当前范围内的引用"
        elif linked and paper["citation_status"] == "failed":
            paper["citation_status"] = "partial"
            paper["citation_note"] = "部分引用信息获取失败，已保留查到的引用"
        elif linked and paper["citation_status"] == "partial":
            paper["citation_note"] = "部分引用信息获取失败，已保留查到的引用"
        elif paper["citation_status"] == "linked":
            if linked:
                paper["citation_note"] = f"已确认 {len(linked)} 条当前范围内的引用"
            else:
                paper["citation_status"] = "none_in_scope"
                paper["citation_note"] = "已查询，当前范围内未发现引用。这不表示该论文一定没有引用"
    paper_count = len(papers)
    scope = f"{'当前工作区' if references is not None else '本地最近入库'}的 {paper_count} 篇论文"
    return {
        "nodes": list(nodes.values()), "edges": edges, **_relations(papers, nodes, edges, reference_lists, aliases),
        "total_papers": paper_count if references is not None else total,
        "missing_references": missing, "scope": scope,
    }


def _relations(papers: list[dict], nodes: dict, edges: list[dict], reference_lists: dict, aliases: dict) -> dict:
    """Paper-to-paper links with their evidence, the groups they form, and the works they cite."""
    ids = [paper["id"] for paper in papers]
    topics, authors = {key: [] for key in ids}, {key: {} for key in ids}
    for edge in edges:
        if edge["relation"] == "has_keyword":
            topics[edge["source"]].append(nodes[edge["target"]]["label"])
        elif edge["relation"] == "authored_by":
            authors[edge["source"]][edge["target"]] = nodes[edge["target"]]["label"]
    references = {
        key: {ref["key"]: ref for ref in reference_lists.get(key) or [] if isinstance(ref, dict) and ref.get("key") and ref.get("title")}
        for key in ids
    }
    # A reference that is itself in scope is a citation, handled as such.
    in_scope = {ref["key"] for refs in references.values() for ref in refs.values() if any(item in aliases for item in ref.get("ids") or [])}
    cites = {(edge["source"], edge["target"]) for edge in edges if edge["relation"] == "cites"}
    similar = {(edge["source"], edge["target"]) for edge in edges if edge["relation"] == "similar"}
    links = paper_links.link_papers(ids, cites, references, topics, authors, similar)
    groups = paper_links.group_papers(ids, links, topics)
    member = {key: group["id"] for group in groups for key in group["papers"]}
    for paper in papers:
        paper["topics"] = topics[paper["id"]]
        paper["group"] = member.get(paper["id"])
        paper["reference_count"] = len(references[paper["id"]])
    return {"links": links, "groups": groups, "works": paper_links.works(references, in_scope),
            "broad_topics": sorted({term for terms in topics.values() for term in terms} & concepts.BROAD)}


def _apply_citations(db, paper: dict, aliases: dict, edges: list) -> None:
    query = _load_query(db, paper["local_id"])
    cached = db.execute(
        "SELECT payload, computed_at FROM paper_relations WHERE source_local_id = ? ORDER BY computed_at DESC LIMIT 1",
        (paper["local_id"],),
    ).fetchone()
    recorded = []
    similar = []
    unreliable = False
    if query:
        payload = _object(query["payload"])
        recorded.extend(payload.get("edges") or [])
        paper["citation_status"] = query["status"]
        paper["citation_note"] = query["message"] or paper["citation_note"]
        unreliable = query["status"] in ("failed", "partial", "missing_id")
    if cached:
        data = _object(cached["payload"])
        network = data.get("network") if isinstance(data.get("network"), dict) else {}
        for edge in network.get("edges") or []:
            if not isinstance(edge, dict):
                continue
            if edge.get("type") == "cites":
                recorded.append(edge)
            elif edge.get("type") == "similar":
                similar.append(edge)
        warnings = []
        recommendations = data.get("recommendations") if isinstance(data.get("recommendations"), dict) else {}
        if isinstance(recommendations.get("warnings"), list):
            warnings.extend(str(item) for item in recommendations["warnings"])
        unreliable = unreliable or any(any(token in item for token in UNRELIABLE) for item in warnings)
        if not query:
            if unreliable:
                paper["citation_status"] = "failed"
                paper["citation_note"] = "引用信息暂不可用，不能判断为没有引用"
            else:
                paper["citation_status"] = "linked"
                paper["citation_note"] = "已查询引用关系"
    for edge in recorded:
        _link_cached_edge(edge, "cites", aliases, edges, query, cached)
    for edge in similar:
        _link_cached_edge(edge, "similar", aliases, edges, query, cached)
    if not query and not cached:
        return
    if not query and cached and unreliable and paper["citation_status"] == "partial":
        return
    if not query and cached and not unreliable:
        paper["citation_status"] = "linked"


def _link_cached_edge(edge: dict, relation: str, aliases: dict, edges: list, query, cached) -> None:
    source, target = edge.get("source"), edge.get("target")
    if not isinstance(source, str) or not isinstance(target, str):
        return
    left, right = aliases.get(source), aliases.get(target)
    if not left or not right or left == right:
        return
    if relation == "similar":
        left, right = sorted((left, right))
    edges.append({
        "source": left, "target": right, "relation": relation,
        "provenance": "citation_query" if query and relation == "cites" else "citation_cache",
        "generated_at": query["queried_at"] if query and relation == "cites" else cached["computed_at"] if cached else None,
    })


def _reference(raw) -> dict | None:
    """One upstream reference, reduced to what identifies and names it."""
    if not isinstance(raw, dict) or not isinstance(raw.get("title"), str) or not raw["title"].strip():
        return None
    title = _clean(raw["title"])
    external = raw.get("externalIds") if isinstance(raw.get("externalIds"), dict) else {}
    ids = []
    if external.get("ArXiv"):
        ids.append(f"arxiv:{external['ArXiv']}")
    if external.get("DOI"):
        ids.append(f"doi:{str(external['DOI']).lower()}")
    if raw.get("paperId"):
        ids.append(f"s2:{raw['paperId']}")
    # Entries without an upstream identity can still be the same work.
    key = f"s2:{raw['paperId']}" if raw.get("paperId") else "title:" + re.sub(r"[^a-z0-9\u4e00-\u9fff]+", "", title.casefold())
    return {"key": key, "ids": ids, "paper_id": ids[0] if ids else None, "title": title,
            "year": raw.get("year") if isinstance(raw.get("year"), int) else None,
            "citation_count": raw.get("citationCount") if isinstance(raw.get("citationCount"), int) else None}


async def fill_citations(references: list[str]) -> dict:
    """Fetch reference lists in batches. They give both direct citations and shared references."""
    from app.services.retrieval import recommend, search

    papers, missing = await _papers(references)
    items = [{"id": ref, "title": ref, "status": "missing_id", "note": "这篇论文尚未入库，无法查询引用"} for ref in missing]

    def record(paper, status, note, payload=None):
        _save_query(paper.local_id, status, note, payload if payload is not None else _stored_payload(paper.local_id))
        items.append({"id": paper.id, "title": paper.title, "status": status, "note": note})

    ready = []
    for paper in papers:
        ref = recommend.s2_paper_ref(paper)
        if ref:
            ready.append((paper, ref))
        else:
            record(paper, "missing_id", "缺少可查询的论文标识，无法查询引用", {})
    if not search.semantic_enabled():
        for paper, _ in ready:
            record(paper, "failed", "引用信息暂不可用，不能判断当前范围内是否存在引用")
        return _summary(items)
    async with httpx.AsyncClient(timeout=httpx.Timeout(40.0, connect=10.0), follow_redirects=True) as client:
        for offset in range(0, len(ready), REFERENCE_BATCH):
            batch = ready[offset:offset + REFERENCE_BATCH]
            try:
                rows = await search.fetch_s2_references(client, [ref for _, ref in batch])
            except (search.SourceFailure, httpx.HTTPError) as exc:
                note = getattr(exc, "message", "") or "引用信息获取失败，暂不可用"
                for paper, _ in batch:
                    record(paper, "failed", note)
                continue
            for (paper, _), row in zip(batch, rows):
                if row is None:
                    record(paper, "missing_id", "Semantic Scholar 尚未收录这篇论文", {})
                    continue
                found = [ref for ref in map(_reference, row.get("references") or []) if ref]
                payload = {
                    "references": found, "citation_count": row.get("citationCount"), "published": row.get("publicationDate"),
                    "edges": [{"source": paper.id, "target": target} for ref in found for target in ref["ids"]],
                }
                if found:
                    record(paper, "linked", "已获取引用记录，图谱只显示当前范围内能够对应上的引用", payload)
                else:
                    record(paper, "none_in_scope", "Semantic Scholar 没有这篇论文的参考文献记录；这不表示该论文一定没有引用", payload)
    return _summary(items)


async def fill_similar(references: list[str]) -> dict:
    from app.services.retrieval import recommend

    papers, missing = await _papers(references)
    items = [{"id": ref, "title": ref, "status": "missing_id", "note": "这篇论文尚未入库，无法计算相似关系"} for ref in missing]
    for paper in papers:
        try:
            await recommend.bundle(paper.local_id, False)
            items.append({"id": paper.id, "title": paper.title, "status": "linked", "note": "已写入相似关系缓存，图谱只显示当前工作区内的相似边"})
        except Exception:
            items.append({"id": paper.id, "title": paper.title, "status": "failed", "note": "相似关系计算失败，已保留原图"})
    return _summary(items)


async def _papers(references: list[str]):
    import asyncio

    def load():
        found, missing, seen = [], [], set()
        for ref in dict.fromkeys(references):
            paper = library.get_paper(ref)
            if paper and paper.local_id not in seen:
                seen.add(paper.local_id)
                found.append(paper)
            elif not paper:
                missing.append(ref)
        return found, missing

    return await asyncio.to_thread(load)


def _stored_payload(local_id: str) -> dict:
    with connection() as db:
        row = _load_query(db, local_id)
    return _object(row["payload"]) if row else {}


def _summary(items: list[dict]) -> dict:
    return {
        "items": items,
        "queried": len(items),
        "failed": sum(item["status"] in ("failed", "partial", "missing_id") for item in items),
        "linked": sum(item["status"] == "linked" for item in items),
    }
