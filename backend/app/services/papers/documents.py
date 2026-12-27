"""Markdown produced by MinerU for an uploaded PDF."""

from datetime import datetime, timezone
import json

from app.infrastructure.db import connection


def _ensure(db) -> None:
    db.execute("""
        CREATE TABLE IF NOT EXISTS paper_documents (
            local_id TEXT PRIMARY KEY,
            paper_id TEXT NOT NULL UNIQUE,
            filename TEXT,
            text TEXT NOT NULL,
            created_at TEXT NOT NULL
        )
    """)
    if "structure" not in {row[1] for row in db.execute("PRAGMA table_info(paper_documents)")}:
        db.execute("ALTER TABLE paper_documents ADD COLUMN structure TEXT")


def save(local_id: str, paper_id: str, text: str, filename: str, structure: dict | None = None) -> bool:
    with connection() as db, db:
        # A download or parse may have outlived the library entry. Check the
        # exact local ID under the same writer lock as the document and QA job.
        db.execute("BEGIN IMMEDIATE")
        current = db.execute("SELECT json_extract(data, '$.id') FROM papers WHERE local_id=?", (local_id,)).fetchone()
        if current is None:
            return False
        save_in_transaction(db, local_id, current[0] or paper_id, text, filename, structure)
        return True


def save_in_transaction(db, local_id: str, paper_id: str, text: str, filename: str, structure: dict | None = None) -> None:
    stamp = datetime.now(timezone.utc).isoformat()
    _ensure(db)
    db.execute(
        """INSERT INTO paper_documents (local_id, paper_id, filename, text, created_at, structure)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(local_id) DO UPDATE SET
            paper_id = excluded.paper_id,
            filename = excluded.filename,
            text = excluded.text,
            created_at = excluded.created_at,
            structure = excluded.structure""",
        (local_id, paper_id, filename, text, stamp, json.dumps(structure, ensure_ascii=False) if structure else None),
    )
    from app.services.retrieval import qa_index
    qa_index.enqueue_in_transaction(db, local_id, paper_id, text, structure)


def rekey_in_transaction(db, local_id: str, paper_id: str) -> None:
    """Keep the chosen document and its QA job attached to the merged catalog entry."""
    _ensure(db)
    doc = db.execute("SELECT text, structure FROM paper_documents WHERE local_id=?", (local_id,)).fetchone()
    if doc is not None:
        from app.services.retrieval import qa_index
        db.execute("UPDATE paper_documents SET paper_id=? WHERE local_id=?", (paper_id, local_id))
        qa_index.enqueue_in_transaction(db, local_id, paper_id, doc["text"], json.loads(doc["structure"] or "null"))


def get_text(*ids: str | None, preserve_whitespace: bool = False) -> str | None:
    keys = [item.strip() for item in ids if item and item.strip()]
    if not keys:
        return None
    with connection() as db:
        _ensure(db)
        marks = ",".join("?" for _ in keys)
        row = db.execute(
            f"""SELECT text FROM paper_documents WHERE local_id IN ({marks}) OR local_id IN
                (SELECT local_id FROM paper_keys WHERE key IN ({marks})) LIMIT 1""",
            (*keys, *keys),
        ).fetchone()
    if row is None:
        return None
    text = row["text"] or ""
    return (text if preserve_whitespace else text.strip()) if text.strip() else None


def get_structure(local_id: str) -> dict | None:
    with connection() as db:
        _ensure(db)
        row = db.execute("SELECT structure FROM paper_documents WHERE local_id = ?", (local_id,)).fetchone()
    return json.loads(row[0]) if row and row[0] else None
