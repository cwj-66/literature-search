import json
import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

from app.infrastructure.db import connection
from app.schemas import PaperOut
from app.services.papers import documents, library, processing
from app.services.retrieval import qa_index
from app.tools import index_paper


class LibraryDeleteTests(unittest.TestCase):
    def test_delete_removes_memberships_and_derived_rows(self):
        with tempfile.TemporaryDirectory() as directory, patch.dict(os.environ, {
            "PAPER_DB_PATH": str(Path(directory) / "papers.sqlite3"),
        }):
            target, _ = library.save_paper(
                PaperOut(id="arxiv:2401.00001", arxiv_id="2401.00001", title="To delete", sources=["arxiv"]),
                "arxiv:2401.00001", workspace_id="w-test",
            )
            other, _ = library.save_paper(
                PaperOut(id="arxiv:2401.00002", arxiv_id="2401.00002", title="Keep", sources=["arxiv"]),
                "arxiv:2401.00002", workspace_id="w-test",
            )
            with connection() as db, db:
                db.execute("INSERT INTO paper_relations VALUES (?, ?, ?, ?)",
                           (target.local_id, "key", json.dumps({"recommendations": {"computed_at": "2026-01-01"}}), "2026-01-01"))
                db.execute("INSERT INTO citation_queries VALUES (?, 'ready', NULL, '{}', '2026-01-01')", (target.local_id,))

            result = library.delete_paper(target.local_id)

            self.assertEqual(result["status"], "deleted")
            self.assertIsNone(library.get_paper(target.local_id))
            self.assertIsNone(library.get_paper("arxiv:2401.00001"))
            self.assertIsNotNone(library.get_paper(other.local_id))
            self.assertEqual(library.list_papers(1, 20)["total"], 1)
            with connection() as db:
                self.assertEqual(db.execute("SELECT COUNT(*) FROM workspace_papers WHERE local_id=?", (target.local_id,)).fetchone()[0], 0)
                self.assertEqual(db.execute("SELECT COUNT(*) FROM paper_keys WHERE local_id=?", (target.local_id,)).fetchone()[0], 0)
                self.assertEqual(db.execute("SELECT COUNT(*) FROM analysis_tasks WHERE local_id=?", (target.local_id,)).fetchone()[0], 0)
                self.assertEqual(db.execute("SELECT COUNT(*) FROM paper_relations WHERE source_local_id=?", (target.local_id,)).fetchone()[0], 0)
                self.assertEqual(db.execute("SELECT COUNT(*) FROM citation_queries WHERE local_id=?", (target.local_id,)).fetchone()[0], 0)

    def test_delete_missing_paper_raises(self):
        with tempfile.TemporaryDirectory() as directory, patch.dict(os.environ, {
            "PAPER_DB_PATH": str(Path(directory) / "papers.sqlite3"),
        }):
            with self.assertRaises(LookupError):
                library.delete_paper("arxiv:404")


class DeleteDuringProcessingTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.enterContext(patch.dict(os.environ, {
            "PAPER_DB_PATH": str(Path(temp.name) / "papers.sqlite3"),
            "PAPER_FAISS_PATH": str(Path(temp.name) / "vectors.faiss"),
        }))
        self.paper, _ = library.save_paper(
            PaperOut(id="arxiv:2401.00001", arxiv_id="2401.00001", title="Removed during import"),
            "arxiv:2401.00001", workspace_id="workspace",
        )
        processing.enqueue(self.paper.local_id)

    async def index_text(self, local_id):
        async def embed(texts):
            return "offline", {text: [1., 0.] for text in texts}

        with patch("app.infrastructure.embeddings.embed_siliconflow", new=embed):
            result = await index_paper.index_paper(local_id, text="A full text for indexing")
        self.assertEqual(result["status"], "completed")

    async def test_failed_sql_delete_keeps_paper_and_vectors(self):
        await self.index_text(self.paper.local_id)
        original = index_paper.faiss_path().read_bytes()
        with connection() as db, db:
            db.execute("""CREATE TRIGGER fail_delete BEFORE DELETE ON papers
                          BEGIN SELECT RAISE(ABORT, 'simulated delete failure'); END""")
        with self.assertRaises(sqlite3.IntegrityError):
            library.delete_paper(self.paper.local_id)
        self.assertIsNotNone(library.get_paper(self.paper.local_id))
        self.assertIsNotNone(index_paper.get_index_status(self.paper.local_id))
        self.assertEqual(index_paper.faiss_path().read_bytes(), original)

    async def test_failed_index_delete_keeps_paper_and_vectors(self):
        await self.index_text(self.paper.local_id)
        original = index_paper.faiss_path().read_bytes()
        with patch.object(index_paper, "_write_index", side_effect=OSError("disk full")):
            with self.assertRaises(OSError):
                library.delete_paper(self.paper.local_id)
        self.assertIsNotNone(library.get_paper(self.paper.local_id))
        self.assertIsNotNone(index_paper.get_index_status(self.paper.local_id))
        self.assertEqual(index_paper.faiss_path().read_bytes(), original)

    async def test_delete_removes_only_this_papers_vectors(self):
        other, _ = library.save_paper(
            PaperOut(id="arxiv:2401.00002", arxiv_id="2401.00002", title="Keep"),
            "arxiv:2401.00002",
        )
        await self.index_text(self.paper.local_id)
        await self.index_text(other.local_id)
        library.delete_paper(self.paper.id)
        self.assertIsNone(index_paper.get_index_status(self.paper.local_id))
        self.assertEqual(index_paper.get_index_status(other.local_id)["chunk_count"], 1)
        self.assertEqual(index_paper._read_index(index_paper.faiss_path()).ntotal, 1)

    async def test_delete_while_parsing_cannot_restore_fulltext_or_queue_qa(self):
        async def finish_parse(_data):
            library.delete_paper(self.paper.local_id)
            return {"text": "Parsed after deletion"}

        self.enterContext(patch.object(processing, "acquire_paper_fulltext", new=AsyncMock(
            return_value={"status": "available", "pdf": b"%PDF"})))
        self.enterContext(patch.object(processing, "parse_paper", new=finish_parse))
        with patch.object(index_paper, "index_paper", new=AsyncMock(
                return_value={"status": "completed", "message": "ok"})) as index:
            self.assertTrue(await processing.run_one())
        self.assertIsNone(library.get_paper(self.paper.local_id))
        self.assertIsNone(documents.get_text(self.paper.id))
        self.assertIsNone(qa_index.status(self.paper.local_id))
        index.assert_not_awaited()

    async def test_delete_while_embedding_cannot_restore_vectors(self):
        async def finish_embedding(texts):
            library.delete_paper(self.paper.local_id)
            return "offline", {text: [1., 0.] for text in texts}

        documents.save(self.paper.local_id, self.paper.id, "Saved before deletion", "paper.pdf")
        with patch("app.infrastructure.embeddings.embed_siliconflow", new=finish_embedding):
            self.assertTrue(await processing.run_one())
        self.assertIsNone(library.get_paper(self.paper.local_id))
        self.assertIsNone(index_paper.get_index_status(self.paper.local_id))
        self.assertFalse(index_paper.faiss_path().exists())


if __name__ == "__main__":
    unittest.main()
