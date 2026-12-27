"""Persistent local analysis library; no external URLs are fetched directly."""

import json
import re
from datetime import datetime, timezone
from urllib.parse import unquote, urlparse
from uuid import uuid4

from app.infrastructure.db import connection
from app.schemas import LocalPaperOut, PaperOut
from app.services.papers import ccf
from app.services.papers.paper_merge import combine, identity_keys


def normalize_reference(value: str) -> str:
    value = value.strip()
    if value.startswith(("https://", "http://")):
        parsed = urlparse(value)
        host = (parsed.hostname or "").lower()
        path = unquote(parsed.path)
        if host in ("arxiv.org", "www.arxiv.org", "export.arxiv.org"):
            match = re.fullmatch(r"/(?:abs|pdf)/(.+?)(?:\.pdf)?/?", path)
            value = "arxiv:" + match[1] if match else ""
        elif host in ("doi.org", "dx.doi.org"):
            value = "doi:" + path.lstrip("/")
        elif host in ("semanticscholar.org", "www.semanticscholar.org") and path.startswith("/paper/"):
            value = "s2:" + path.rstrip("/").rsplit("/", 1)[-1]
        else:
            raise ValueError("仅支持 arXiv、DOI 或 Semantic Scholar 的论文链接")
    if value.startswith("arxiv:"):
        ref = re.sub(r"v\d+$", "", value[6:], flags=re.I)
        if re.fullmatch(r"(?:\d{4}\.\d{4,5}|[a-zA-Z-]+(?:\.[a-zA-Z-]+)?/\d{7})", ref):
            return "arxiv:" + ref
    elif value.startswith("s2:") and re.fullmatch(r"[a-fA-F0-9]{40}", value[3:]):
        return "s2:" + value[3:].lower()
    elif value.startswith("doi:") and re.fullmatch(r"10\.\d{4,9}/\S+", value[4:]):
        return "doi:" + value[4:].lower()
    elif re.fullmatch(r"\d{4}\.\d{4,5}(?:v\d+)?", value):
        return normalize_reference("arxiv:" + value)
    elif value.startswith("10."):
        return normalize_reference("doi:" + value)
    raise ValueError("请输入有效的 arXiv ID、DOI、Semantic Scholar ID 或论文链接")


def as_paper(row) -> LocalPaperOut:
    paper = ccf.annotate(PaperOut.model_validate_json(row["data"]))
    return LocalPaperOut(**paper.model_dump(), local_id=row["local_id"], imported_at=row["imported_at"])


def paper_from_snapshot(reference: str, snapshot) -> PaperOut | None:
    """Build a PaperOut from client-supplied metadata, avoiding a live upstream fetch.

    The reference stays the source of truth for external identity; only descriptive
    fields come from the snapshot. Returns None when the snapshot lacks a usable title.
    """
    title = snapshot.title.strip()
    if not reference.startswith(("arxiv:", "doi:", "s2:")) or not title:
        return None
    scheme, value = reference.split(":", 1)
    authors = [name.strip() for name in snapshot.authors if name.strip()][:200]
    url = snapshot.url
    paper = PaperOut(id=reference, title=title, authors=authors,
                     abstract=snapshot.abstract, year=snapshot.year, venue=snapshot.venue,
                     citation_count=snapshot.citation_count)
    if scheme == "arxiv":
        paper.sources = ["arxiv"]
        paper.arxiv_id = value
        paper.url = url or f"https://arxiv.org/abs/{value}"
        paper.pdf_url = f"https://arxiv.org/pdf/{value}"
        if not paper.venue:
            paper.venue = "arXiv（预印本）"
    elif scheme == "doi":
        paper.sources = ["semantic_scholar"]
        paper.doi = value
        paper.url = url or f"https://doi.org/{value}"
    else:
        paper.sources = ["semantic_scholar"]
        paper.semantic_scholar_id = value
        paper.url = url or f"https://www.semanticscholar.org/paper/{value}"
    if not paper.pdf_url and snapshot.pdf_url:
        # Outside the short-lived provider cache, only accept a PDF from an
        # existing supported public source. An unusable link cannot block saving.
        from app.services.analysis.fulltext import normalize_url
        try:
            paper.pdf_url = normalize_url(snapshot.pdf_url)
        except ValueError:
            pass
    return paper


def _find_paper(db, ref: str) -> LocalPaperOut | None:
    row = db.execute("""SELECT * FROM papers WHERE local_id = ? OR local_id IN
        (SELECT local_id FROM paper_keys WHERE key = ?) LIMIT 1""", (ref, ref)).fetchone()
    return as_paper(row) if row else None


def get_paper(ref: str) -> LocalPaperOut | None:
    with connection() as db:
        return _find_paper(db, ref)


def fill_missing_pdf(local_id: str, pdf_url: str) -> LocalPaperOut | None:
    """Enrich an old import without replacing newer metadata or scheduling another job."""
    with connection() as db, db:
        db.execute("""UPDATE papers SET data = json_set(data, '$.pdf_url', ?)
            WHERE local_id = ? AND COALESCE(json_extract(data, '$.pdf_url'), '') = ''""",
            (pdf_url, local_id))
        return _find_paper(db, local_id)


def _delete_evidence(db, tables, local_id, paper_id=None):
    # FTS has no foreign key. During a merge, only remove the superseded local record.
    if "paper_fts" in tables and "paper_chunks" in tables:
        db.execute(
            """DELETE FROM paper_fts WHERE paper_id = ? OR chunk_id IN
               (SELECT chunk_id FROM paper_chunks WHERE paper_id = ? OR local_id = ?)""",
            (paper_id, paper_id, local_id),
        )
    for table in ("paper_chunks", "qa_parent_chunks", "qa_index_jobs", "paper_documents"):
        if table in tables:
            db.execute(f"DELETE FROM {table} WHERE paper_id = ? OR local_id = ?", (paper_id, local_id))


def _merge_related(db, old, target, write_index):
    tables = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    for table in ("paper_fields", "field_identifications", "relation_snapshots"):
        if table in tables:
            db.execute(f"UPDATE OR IGNORE {table} SET local_id=? WHERE local_id=?", (target, old))
    if "paper_processing" in tables:
        # A running worker can only finish the old local ID it claimed.
        db.execute("""UPDATE OR IGNORE paper_processing SET local_id=?,
                      status=CASE WHEN status='running' THEN 'pending' ELSE status END WHERE local_id=?""",
                   (target, old))
        db.execute("DELETE FROM paper_processing WHERE local_id=?", (old,))
    if "paper_documents" in tables:
        moved = db.execute("UPDATE OR IGNORE paper_documents SET local_id=? WHERE local_id=?", (target, old))
        if moved.rowcount:
            for table in ("paper_chunks", "qa_parent_chunks"):
                if table in tables:
                    db.execute(f"UPDATE {table} SET local_id=? WHERE local_id=?", (target, old))
    if "vector_papers" in tables and db.execute("SELECT 1 FROM vector_papers WHERE paper_id=?", (old,)).fetchone():
        indexed = db.execute("SELECT 1 FROM vector_papers WHERE paper_id=?", (target,)).fetchone()
        conflict = "paper_documents" in tables and db.execute(
            """SELECT 1 FROM paper_documents a JOIN paper_documents b ON b.local_id=?
               WHERE a.local_id=? AND a.text != b.text""", (target, old)).fetchone()
        if indexed or conflict:
            from app.tools import index_paper
            index_paper.drop_vectors_in_transaction(db, old, write_index)
            if not indexed and "paper_processing" in tables:
                db.execute("""UPDATE paper_processing SET status='pending', message=NULL
                              WHERE local_id=? AND status!='running'""", (target,))
        else:
            db.execute("UPDATE vector_papers SET paper_id=? WHERE paper_id=?", (target, old))
            db.execute("UPDATE vector_chunks SET paper_id=? WHERE paper_id=?", (target, old))
    _delete_evidence(db, tables, old)


def save_paper(paper: PaperOut, reference: str, *, document: dict | None = None, workspace_id: str | None = None) -> tuple[LocalPaperOut, bool]:
    from app.tools import index_paper
    paper = ccf.annotate(paper)
    keys = identity_keys(paper) | {paper.id, reference}
    with connection() as db, index_paper.vector_transaction(db) as write_index:
        marks = ",".join("?" for _ in keys)
        rows = db.execute(f"""SELECT DISTINCT p.* FROM papers p JOIN paper_keys k
            ON p.local_id = k.local_id WHERE k.key IN ({marks}) ORDER BY p.imported_at, p.local_id""", tuple(keys)).fetchall()
        created = not rows
        local_id = rows[0]["local_id"] if rows else uuid4().hex
        imported_at = rows[0]["imported_at"] if rows else datetime.now(timezone.utc).isoformat()
        # A DOI import can later bridge an arXiv and S2 entry. Merge transactionally.
        for row in rows:
            paper = combine(PaperOut.model_validate_json(row["data"]), paper)
            keys.update(r[0] for r in db.execute("SELECT key FROM paper_keys WHERE local_id = ?", (row["local_id"],)))
        db.execute("INSERT INTO papers VALUES (?, ?, ?) ON CONFLICT(local_id) DO UPDATE SET data = excluded.data", (local_id, paper.model_dump_json(), imported_at))
        for row in rows[1:]:
            keys.add(row["local_id"])
            _merge_related(db, row["local_id"], local_id, write_index)
            db.execute("""INSERT OR IGNORE INTO workspace_papers (workspace_id, local_id, added_at)
                SELECT workspace_id, ?, added_at FROM workspace_papers WHERE local_id = ?""",
                (local_id, row["local_id"]))
            db.execute("""UPDATE analysis_tasks SET local_id = ?, paper_ref = CASE WHEN paper_ref = ? THEN ? ELSE paper_ref END
                WHERE local_id = ?""", (local_id, row["local_id"], local_id, row["local_id"]))
            db.execute("UPDATE analysis_results SET local_id = ? WHERE local_id = ?", (local_id, row["local_id"]))
            db.execute("DELETE FROM papers WHERE local_id = ?", (row["local_id"],))
        keys.update(identity_keys(paper))
        keys.add(paper.id)
        db.executemany("INSERT OR REPLACE INTO paper_keys VALUES (?, ?)", ((key, local_id) for key in keys))
        if workspace_id:
            stamp = datetime.now(timezone.utc).isoformat()
            db.execute("INSERT OR IGNORE INTO workspaces VALUES (?, ?, ?)", (workspace_id, workspace_id, stamp))
            db.execute("INSERT OR IGNORE INTO workspace_papers VALUES (?, ?, ?)", (workspace_id, local_id, stamp))
        if document is not None:
            # Uploaded text is visible before either background worker can claim this paper.
            from app.services.papers import documents
            documents.save_in_transaction(db, local_id, paper.id, **document)
        elif rows and (len(rows) > 1 or json.loads(rows[0]["data"])["id"] != paper.id):
            # Resolve collisions before assigning the final, unique document ID.
            from app.services.papers import documents
            documents.rekey_in_transaction(db, local_id, paper.id)
        # Durable enqueue in the same transaction as import. No network work blocks saving.
        db.execute("INSERT OR IGNORE INTO relation_jobs (local_id, requested_at) VALUES (?, ?)",
                   (local_id, datetime.now(timezone.utc).isoformat()))
        # Reuse the analysis store's identity/result checks; import never waits on a model.
        from app.infrastructure import llm
        from app.services.analysis import analysis_store
        analysis_store.create_task_in_transaction(db, local_id, keys, local_id, False,
                                                  llm.model_name(), llm.PROMPT_VERSION)
        return LocalPaperOut(**paper.model_dump(), local_id=local_id, imported_at=imported_at), created


def list_recent(limit: int) -> list[LocalPaperOut]:
    with connection() as db:
        rows = db.execute(
            "SELECT * FROM papers ORDER BY imported_at DESC, local_id LIMIT ?",
            (limit,),
        ).fetchall()
        return [as_paper(row) for row in rows]


def list_papers(page: int, page_size: int) -> dict:
    with connection() as db:
        total = db.execute("SELECT COUNT(*) FROM papers").fetchone()[0]
        rows = db.execute("SELECT * FROM papers ORDER BY imported_at DESC, local_id LIMIT ? OFFSET ?", (page_size, (page - 1) * page_size)).fetchall()
        return {"papers": [as_paper(row) for row in rows], "total": total, "page": page, "page_size": page_size}


def delete_paper(ref: str) -> dict:
    """Delete one library paper from every workspace, including derived local data."""
    from app.tools import index_paper
    with connection() as db, index_paper.vector_transaction(db) as write_index:
        paper = _find_paper(db, ref)
        if paper is None:
            raise LookupError("论文不存在或已删除")
        local_id, paper_id = paper.local_id, paper.id
        tables = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}

        def cleanup(table: str, sql: str, params: tuple) -> None:
            if table in tables:
                db.execute(sql, params)

        _delete_evidence(db, tables, local_id, paper_id)
        cleanup("paper_processing", "DELETE FROM paper_processing WHERE local_id = ?", (local_id,))
        cleanup("paper_relations", "DELETE FROM paper_relations WHERE source_local_id = ?", (local_id,))
        cleanup("citation_queries", "DELETE FROM citation_queries WHERE local_id = ?", (local_id,))
        if "vector_papers" in tables:
            index_paper.drop_vectors_in_transaction(db, local_id, write_index)
        # paper_keys, workspace_papers, analysis_*, relation_* and field rows cascade from papers.
        db.execute("DELETE FROM papers WHERE local_id = ?", (local_id,))
    return {"paper_id": local_id, "status": "deleted"}
