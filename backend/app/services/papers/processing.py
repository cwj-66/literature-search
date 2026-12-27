"""Durable, idempotent background PDF import queue shared across workspaces."""

import asyncio
import sqlite3
import logging
from datetime import datetime, timedelta, timezone

from app.infrastructure.db import connection
from app.services.papers import documents, library
from app.tools.acquire_paper_fulltext import acquire_paper_fulltext
from app.tools.parse_paper import parse_paper
from app.tools import index_paper as index_tool


def _ensure(db):
    db.execute("""CREATE TABLE IF NOT EXISTS paper_processing (
        local_id TEXT PRIMARY KEY, status TEXT NOT NULL, message TEXT, source_url TEXT, updated_at TEXT NOT NULL)""")


def status(local_id):
    with connection() as db:
        _ensure(db)
        row = db.execute("SELECT * FROM paper_processing WHERE local_id = ?", (local_id,)).fetchone()
        return dict(row) if row else None


def enqueue(local_id):
    stamp = datetime.now(timezone.utc).isoformat()
    with connection() as db, db:
        _ensure(db)
        db.execute("INSERT OR IGNORE INTO paper_processing VALUES (?, 'pending', NULL, NULL, ?)", (local_id, stamp))
    return status(local_id)


def ensure_queued(local_id, retry_failed=False):
    """Membership dedupe and processing retry are decided separately.

    Missing records are queued; a previous `failed` run is re-queued only on an explicit user action
    (retry_failed). `unavailable` (no public PDF) and finished/in-flight records are left untouched.
    """
    current = status(local_id)
    if current is None:
        return enqueue(local_id)
    if retry_failed and current["status"] == "failed":
        with connection() as db, db:
            _ensure(db)
            db.execute("UPDATE paper_processing SET status='pending', message=?, updated_at=? WHERE local_id=? AND status='failed'",
                       ("用户重新加入，重试处理", datetime.now(timezone.utc).isoformat(), local_id))
        return status(local_id)
    return current


def _finish(claim, state, message=None, source_url=None):
    with connection() as db, db:
        _ensure(db)
        db.execute("""UPDATE paper_processing SET status=?, message=?, source_url=?, updated_at=?
                      WHERE local_id=? AND status='running' AND updated_at=?""",
                   (state, message, source_url, datetime.now(timezone.utc).isoformat(), *claim))


def _claim():
    with connection() as db, db:
        _ensure(db)
        db.execute("BEGIN IMMEDIATE")
        expired = (datetime.now(timezone.utc) - timedelta(minutes=30)).isoformat()
        db.execute("UPDATE paper_processing SET status='pending' WHERE status='running' AND updated_at < ?", (expired,))
        row = db.execute("SELECT local_id FROM paper_processing WHERE status='pending' ORDER BY updated_at, local_id LIMIT 1").fetchone()
        if row:
            stamp = datetime.now(timezone.utc).isoformat()
            db.execute("UPDATE paper_processing SET status='running', updated_at=? WHERE local_id=?", (stamp, row[0]))
            return row[0], stamp


def _renew(claim):
    stamp = datetime.now(timezone.utc).isoformat()
    with connection() as db, db:
        changed = db.execute("""UPDATE paper_processing SET updated_at=?
                                WHERE local_id=? AND status='running' AND updated_at=?""", (stamp, *claim))
        return (claim[0], stamp) if changed.rowcount else None


async def process(local_id):
    paper = await asyncio.to_thread(library.get_paper, local_id)
    if not paper:
        raise ValueError("论文未入库")
    existing = await asyncio.to_thread(documents.get_text, local_id)
    indexed = (await asyncio.to_thread(index_tool.get_index_status, local_id)
               or await asyncio.to_thread(index_tool.get_index_status, paper.id))
    if existing and indexed and indexed["status"] == "completed":
        return {"status": "completed", "reused": True}
    acquired = await acquire_paper_fulltext(local_id)
    if acquired["status"] == "unavailable":
        return {"status": "unavailable", "message": acquired["message"]}
    source = acquired.get("source_url")
    if acquired["status"] == "available":
        parsed = await parse_paper(acquired["pdf"])
        text = parsed["text"] or parsed["markdown"]
        if len(text) > index_tool.MAX_TEXT:
            raise ValueError("全文超过索引长度限制，未截断保存，请人工处理")
        saved = await asyncio.to_thread(documents.save, local_id, paper.id, text, "paper.pdf", parsed)
        if not saved:
            return {"status": "failed", "message": "文献记录已移除，已停止处理"}
    else:
        text = existing
    result = await index_tool.index_paper(local_id, text=text, title=paper.title, require_library_paper=True)
    return {"status": result["status"], "message": result["message"], "source_url": source}


async def worker():
    while True:
        try:
            await _worker_loop()
        except (sqlite3.Error, OSError):
            logging.exception("Worker storage error; retrying")
            await asyncio.sleep(1)


async def _worker_loop():
    from app.services.retrieval import qa_index
    # Claims are transactional; expired leases recover after an abrupt process exit.
    while True:
        try:
            await qa_index.run_one()
        except asyncio.CancelledError:
            raise
        except Exception:
            logging.exception("QA index queue polling failed; paper processing continues")
        if not await run_one():
            await asyncio.sleep(1)


async def run_one():
    claim = await asyncio.to_thread(_claim)
    if not claim:
        return False
    task = asyncio.create_task(process(claim[0]))
    try:
        while not task.done():
            done, _ = await asyncio.wait({task}, timeout=300)
            if not done:
                renewed = await asyncio.to_thread(_renew, claim)
                if not renewed:
                    return True
                claim = renewed
        result = task.result()
        await asyncio.to_thread(_finish, claim, result["status"], result.get("message"), result.get("source_url"))
    except asyncio.CancelledError:
        await asyncio.to_thread(_finish, claim, "pending", "等待服务恢复后继续")
        raise
    except Exception:
        logging.exception("Paper processing failed for %s", claim[0])
        await asyncio.to_thread(_finish, claim, "failed", "论文处理失败，请检查全文来源、MinerU 和向量服务配置")
    finally:
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
    return True
