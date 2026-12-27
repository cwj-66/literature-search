"""Current chat graph: scripted model decisions, real graph/tools/storage rules."""
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import AsyncMock, patch

from app.agents import agent
from app.infrastructure import llm
from app.tools import finding_tools


def call(name, **arguments):
    return {"role": "assistant", "content": None, "tool_calls": [
        {"id": "call-" + name, "type": "function", "function": {
            "name": name, "arguments": json.dumps(arguments)}}]}


class CurrentAgentEvalTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.env = patch.dict(os.environ, {"PAPER_DB_PATH": str(Path(self.temp.name) / "eval.sqlite3"),
                                          "RESEARCH_CHECKPOINT": "memory"})
        self.env.start()
        self.paper = {"id": "arxiv:2401.00001", "title": "Synthetic retrieval study",
                      "abstract": "A synthetic fixture about retrieval.", "year": 2024, "sources": ["arxiv"]}
        self.report = {"status": "completed", "papers": [self.paper], "source_errors": {},
                       "source_retry_after": {}, "sources": [], "notice": [], "omitted_unknown_year": 0}
        self.search_call = call("search_papers", query="retrieval")
        self.submit = call("submit_papers", items=[{"paper_id": self.paper["id"], "reason": "摘要讨论检索"}])

    async def asyncTearDown(self):
        await agent.reset_graph()
        self.env.stop()
        self.temp.cleanup()

    async def execute(self, decisions):
        with patch.object(llm, "complete_with_tools", new=AsyncMock(side_effect=decisions)) as model, \
             patch.object(finding_tools, "search_candidates", new=AsyncMock(return_value=self.report)) as search:
            result = await agent.run("搜索检索相关论文", mode="react", auto_approve=True)
        return result, model, search

    async def test_current_graph_search_then_submit(self):
        result, model, search = await self.execute([self.search_call, self.submit])
        self.assertEqual(result["status"], "done")
        self.assertEqual(result["paper_ids"], [self.paper["id"]])
        self.assertEqual(result["research_intent"], "discover")
        self.assertEqual(result["workflow_stage"], "select")
        self.assertEqual(model.await_count, 2)
        search.assert_awaited_once()

    async def test_fabricated_submission_is_rejected_then_corrected(self):
        forged = call("submit_papers", items=[{"paper_id": "arxiv:invented", "reason": "虚构论文"}])
        result, model, _ = await self.execute([self.search_call, forged, self.submit])
        self.assertEqual(result["paper_ids"], [self.paper["id"]])
        self.assertNotIn("arxiv:invented", result["paper_ids"])
        feedback = [m for m in model.await_args_list[-1].args[0] if m.get("role") == "tool"]
        self.assertTrue(any("arxiv:invented" in m["content"] and "available_ids" in m["content"] for m in feedback))
        self.assertEqual(model.await_count, 3)

    async def test_partial_failure_keeps_candidates_and_warning(self):
        self.report.update(status="partial", source_errors={"semantic_scholar": "限流"},
                           sources=[{"source": "semantic_scholar", "status": "rate_limited",
                                     "http_status": 429, "retry_after_seconds": 120, "message": "限流"}])
        result, _, _ = await self.execute([self.search_call, self.submit])
        self.assertEqual(result["paper_ids"], [self.paper["id"]])
        self.assertIn("429", result["answer"])
        self.assertIn("120", result["answer"])
        self.assertIn("限流", result["answer"])

    async def test_quota_failure_does_not_promote_unsubmitted_candidates(self):
        result, model, search = await self.execute([self.search_call, llm.QuotaError("模拟额度不足")])
        self.assertEqual([p["id"] for p in result["candidates"]], [self.paper["id"]])
        self.assertEqual(result["paper_ids"], [])
        self.assertIn("模拟额度不足", result["answer"])
        self.assertEqual(result["workflow_stage"], "finding")
        self.assertEqual(model.await_count, 2)
        search.assert_awaited_once()

    async def test_empty_results_do_not_invent_papers(self):
        self.report["papers"] = []
        result, _, search = await self.execute([self.search_call, call("submit_papers", items=[])])
        self.assertEqual(result["papers"], [])
        self.assertEqual(result["paper_ids"], [])
        self.assertEqual(result["workflow_stage"], "select")
        self.assertIn("没有用无关候选补足数量", result["answer"])
        search.assert_awaited_once()
