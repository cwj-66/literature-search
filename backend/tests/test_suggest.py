import unittest
from unittest.mock import patch

from app.schemas import LocalPaperOut
from app.services.retrieval import suggest


def seed(number: int) -> LocalPaperOut:
    return LocalPaperOut(id=f"arxiv:{number}", arxiv_id=str(number), title=f"Seed {number}", year=2025, sources=["arxiv"],
                         abstract="", local_id=f"local-{number}", imported_at="2025-01-01T00:00:00+00:00")


def candidate(key: str, title: str, evidence=(), terms=(), **extra) -> dict:
    return {"id": key, "title": title, "year": 2024, "authors": ["A"], "abstract": "text", "evidence": [{"type": kind} for kind in evidence],
            "shared_keywords": list(terms), "semantic_score": None, "keyword_score": 0.2, **extra}


class SuggestTests(unittest.TestCase):
    def run_with(self, works, candidates):
        seeds = {f"local-{n}": seed(n) for n in (1, 2)}
        with patch.object(suggest.library, "get_paper", side_effect=seeds.get), \
             patch.object(suggest.knowledge_graph, "build", return_value={"works": works}), \
             patch.object(suggest.relation_precompute, "ensure_job"), \
             patch.object(suggest.relation_precompute, "read", return_value={"status": "ready", "payload": None}), \
             patch.object(suggest, "saved_candidates", side_effect=lambda local_id: candidates.get(local_id, [])):
            return suggest.suggest(["local-1", "local-2", "missing"])

    def test_same_paper_from_both_sources_is_one_suggestion(self):
        result = self.run_with(
            [{"id": "k", "title": "Reflexion: Language Agents", "year": 2023, "citation_count": 10, "paper_id": "s2:9", "papers": ["paper:local-1", "paper:local-2"]}],
            {"local-1": [candidate("arxiv:9", "Reflexion: language agents", ["out"], ["verbal feedback"], citation_count=12)]})
        self.assertEqual(len(result["items"]), 1)
        item = result["items"][0]
        self.assertEqual((item["kind"], item["cited_by"], item["citation_count"], item["abstract"]), ("shared", ["local-1", "local-2"], 12, "text"))
        self.assertEqual(item["alike"], [{"paper": "local-1", "terms": ["verbal feedback"]}])

    def test_unidentified_reference_keeps_a_later_resolvable_candidate(self):
        result = self.run_with(
            [{"id": "title:retrievalsystems", "title": "Retrieval systems", "paper_id": None,
              "papers": ["paper:local-1"]},
             {"id": "title:unknown", "title": "Unknown work", "paper_id": None,
              "papers": ["paper:local-2"]}],
            {"local-2": [candidate("arxiv:2401.12345", "Retrieval Systems", ["out"])]})
        self.assertEqual([item["id"] for item in result["items"]], ["arxiv:2401.12345"])
        match = result["items"][0]
        self.assertEqual(match["kind"], "shared")
        self.assertEqual(match["cited_by"], ["local-1", "local-2"])
        self.assertEqual(match["aliases"], ["arxiv:2401.12345"])

    def test_kinds_and_papers_already_collected(self):
        result = self.run_with([], {"local-1": [
            candidate("arxiv:2", "Seed 2", ["out"]), candidate("x:1", "Cited", ["out"]), candidate("x:2", "Newer", ["in"]),
            candidate("x:3", "Alike", terms=["tool selection"]), candidate("x:4", "Vague", terms=["large language", "llms"])]})
        self.assertEqual({item["title"]: item["kind"] for item in result["items"]}, {"Cited": "cited", "Newer": "citing", "Alike": "similar"})

    def test_generic_words_are_not_a_reason(self):
        self.assertEqual(suggest.telling_terms(["fine-tuning large", "fine-tuning large language", "llms", "language", "negative examples"]),
                         ["fine-tuning", "negative examples"])


if __name__ == "__main__":
    unittest.main()