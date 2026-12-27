import json
import unittest
from unittest.mock import AsyncMock, patch

from app.agents import agent
from app.infrastructure import llm

GOOD = {"mode": "react", "interaction": "act", "research_intent": "discover", "domains": ["discovery"], "post_actions": []}


class RouteFormatTests(unittest.IsolatedAsyncioTestCase):
    async def test_harmless_variations_need_no_second_call(self):
        for index, raw in enumerate((
            "好的，结果如下：\n```json\n" + json.dumps(GOOD) + "\n```",
            json.dumps({**GOOD, "post_actions": None, "missing_slots": ["年份"], "domains": "discovery", "rationale": None}),
            json.dumps({**GOOD, "post_actions": ["search"]}),
        )):
            with self.subTest(raw=raw), patch.object(llm, "complete", new=AsyncMock(return_value=raw)) as complete:
                route = await agent._llm_route(f"找两篇综述 {index}")
            self.assertEqual(route["mode"], "react")
            self.assertEqual(route["post_actions"], [])
            complete.assert_awaited_once()

    async def test_wrong_shape_is_asked_again_with_the_fault_named(self):
        with patch.object(llm, "complete", new=AsyncMock(side_effect=['{"mode":"search"}', json.dumps(GOOD)])) as complete:
            route = await agent._llm_route("随便聊聊")
        self.assertEqual(route["mode"], "react")
        self.assertIn("mode", complete.await_args_list[1].args[0][-1]["content"])

    async def test_two_failures_still_search_when_papers_were_asked_for(self):
        with patch.object(llm, "complete", new=AsyncMock(return_value="抱歉")) as complete:
            route = await agent._llm_route("多智能体强化学习里智能体之间怎么通信？先找两篇综述")
        self.assertEqual((route["mode"], route["research_intent"]), ("react", "discover"))
        self.assertEqual(complete.await_count, 2)

    async def test_two_failures_on_an_unclear_goal_say_why(self):
        with patch.object(llm, "complete", new=AsyncMock(return_value="抱歉")):
            result = await agent.router_node(agent.initial_state("它的第二点再说说"))
        self.assertEqual(result["stop_reason"], "需求理解暂不可用")
        self.assertIn("格式不对", result["answer"])


if __name__ == "__main__":
    unittest.main()