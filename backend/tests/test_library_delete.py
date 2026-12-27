import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from app.infrastructure.db import connection
from app.schemas import PaperOut
from app.services.papers import library
from app.services.retrieval import recommend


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


if __name__ == "__main__":
    unittest.main()
