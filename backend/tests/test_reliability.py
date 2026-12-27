import asyncio
import sqlite3
from unittest.mock import patch

import pytest

from app.infrastructure.db import connection
from app.schemas.models import PaperOut
from app.services.papers import documents, library, processing
from app.services.analysis import analysis
from app.tools import index_paper


@pytest.fixture(autouse=True)
def isolated(tmp_path, monkeypatch):
    monkeypatch.setenv("PAPER_DB_PATH", str(tmp_path / "papers.sqlite3"))
    monkeypatch.setattr(index_paper, "faiss_path", lambda: tmp_path / "probe.faiss")


def test_restore_while_writer_locked():
    locked = []
    def restore(path, snapshot):
        with sqlite3.connect(path.with_name("papers.sqlite3"), timeout=0) as other:
            with pytest.raises(sqlite3.OperationalError, match="locked"):
                other.execute("BEGIN IMMEDIATE")
            locked.append(True)
    with patch.object(index_paper, "_replace_chunks", side_effect=ValueError), patch.object(index_paper, "_restore", restore):
        with pytest.raises(ValueError):
            index_paper._persist("A", None, "A", "text", "model", [(0, "test")], [[1., 0.]])
    assert locked


def test_merge_retains_document():
    a = PaperOut(id="a", title="First")
    b = PaperOut(id="b", title="Second")
    library.save_paper(a, a.id)
    old, _ = library.save_paper(b, b.id, document=dict(text="original", filename="a.pdf", structure={"pages": [1]}))
    merged, _ = library.save_paper(a, b.id)
    assert documents.get_structure(merged.local_id) == {"pages": [1]}
    assert library.get_paper(old.local_id).local_id == merged.local_id


@pytest.mark.parametrize("module,method", [(processing, "_claim"), (analysis.store, "next_pending")])
def test_worker_retries_poll(module, method):
    async def run():
        with patch.object(module, method, side_effect=[sqlite3.OperationalError("busy"), asyncio.CancelledError()]) as claim, patch("app.services.retrieval.qa_index.run_one", return_value=False):
            with pytest.raises(asyncio.CancelledError):
                await asyncio.wait_for(processing.worker() if module is processing else analysis.worker(asyncio.Queue()), 6)
            assert claim.call_count == 2
    asyncio.run(run())


def test_merged_pages():
    from app.services.retrieval import search
    def papers(prefix):
        return [PaperOut(id=prefix+str(i), title=prefix+" distinct "+str(i)) for i in range(4)]
    async def s2(client, query, offset, limit, *args):
        search._CACHE_STATUS.get()["windowed"] = True
        return papers("s")[offset:offset+limit], 4
    async def run():
        ids = set()
        with patch.object(search, "semantic_enabled", return_value=True), patch.object(search, "arxiv_with_index_fallback", return_value=(papers("a"), 4)), patch.object(search, "search_semantic_scholar", s2):
            for page in range(1, 5):
                result = await search.search_papers("test", page, 2, "relevance", "all", None, None)
                assert result["total"] >= 8
                ids.update(p.id for p in result["papers"])
        assert len(ids) == 8
    asyncio.run(run())


def test_bad_embeddings():
    from app.infrastructure import embeddings
    from unittest.mock import Mock
    for payload in ([1], {"data": [{"index": 0, "embedding": [1]}, {"index": 0, "embedding": [2]}]}):
        with patch.object(embeddings.httpx.AsyncClient, "post", return_value=Mock(status_code=200, json=lambda: payload)):
            with pytest.raises(embeddings.EmbeddingError):
                asyncio.run(embeddings.fetch_vectors("model", ["a", "b"], "dummy", "dummy"))


def test_resume_cancel():
    from app.agents import agent
    with patch.object(agent.store, "claim_resume", return_value="waiting"), patch.object(agent.store, "release_claim") as release, patch.object(agent, "_snapshot", side_effect=asyncio.CancelledError):
        with pytest.raises(asyncio.CancelledError):
            asyncio.run(agent._prepare_resume("cancel", True))
        assert agent._runtime_id("cancel") not in agent._ACTIVE
        release.assert_called_once_with("cancel", "waiting")


def test_stale_finish():
    processing.enqueue("old")
    first = processing._claim()
    with connection() as db, db:
        db.execute("UPDATE paper_processing SET updated_at='2000'")
    processing._claim()
    processing._finish(first, "failed")
    assert processing.status("old")["status"] == "running"


def test_channel_history_is_bounded(monkeypatch):
    from app.agents import agent
    monkeypatch.setattr(agent, "_CHANNELS", {})
    for n in range(100):
        agent._claim_local(str(n))
        agent._release_local(str(n))
    assert len(agent._CHANNELS) <= 32
    assert agent._runtime_id("99") in agent._CHANNELS


def test_page_bounds():
    import httpx
    from app.main import app
    async def run():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            result = await client.get("/api/papers", params={"page": 10**20})
            assert result.status_code in (400, 422)
    asyncio.run(run())
