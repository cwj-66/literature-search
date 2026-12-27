"""Offline browser tests. Start Vite and run python tests/search_interactions.py.

Requires Python Playwright and Chromium. PAPER_TEST_URL selects a local Vite URL,
PAPER_TEST_CHANNEL=msedge uses the installed Edge instead of bundled Chromium.
"""
import json
import os
import re
import unittest
from urllib.parse import parse_qs, urlencode, urlsplit

from playwright.sync_api import expect, sync_playwright


BASE = os.getenv("PAPER_TEST_URL", "http://127.0.0.1:5173").rstrip("/")
if urlsplit(BASE).hostname not in {"127.0.0.1", "localhost", "::1"}:
    raise ValueError("PAPER_TEST_URL must be a local Vite server")


class SearchInteractions(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        pw = sync_playwright().start()
        cls.addClassCleanup(pw.stop)
        cls.browser = pw.chromium.launch(channel=os.getenv("PAPER_TEST_CHANNEL"), headless=True)
        cls.addClassCleanup(cls.browser.close)

    def setUp(self):
        self.mode = "ok"
        self.calls = []
        self.page = self.browser.new_page(reduced_motion="reduce", service_workers="block")
        self.addCleanup(self.page.close)
        self.page.route("**/*", self.respond)
        self.box = self.page.get_by_role("combobox", name="论文关键词")
        self.results = self.page.get_by_role("region", name="检索结果", exact=True)

    def respond(self, route):
        url = route.request.url
        if not url.startswith(BASE + "/"):
            return route.abort()
        path = urlsplit(url).path
        if not path.startswith("/api/"):
            return route.continue_()
        if path == "/api/runtime":
            return route.fulfill(json={"mode": "public_preview"})
        if path == "/api/sources":
            return route.fulfill(json={"semantic_scholar": {"enabled": True}})
        if path != "/api/papers/search":
            return route.fulfill(status=404, json={})

        params = {key: value[0] for key, value in parse_qs(urlsplit(url).query).items()}
        self.calls.append(params)
        q, page, size = params["q"], int(params["page"]), int(params["page_size"])
        if q == "waiting":
            self.delayed = route
            return
        data = {
            "query": q, "page": page, "page_size": size, "source_errors": {},
            "total": size + 1 if self.mode == "end" else 1, "source_counts": {"arxiv": 1},
            "papers": [{"id": f"arxiv:{q}.{page}", "title": f"Paper {q} {page}",
                        "authors": ["Lee"], "sources": ["arxiv"], "year": 2025, "abstract": "Abstract"}],
        }
        if self.mode in {"error", "limited", "empty"} or (self.mode == "end" and page > 1):
            data.update(papers=[], total=0, source_counts={})
        if self.mode in {"error", "limited"}:
            data["source_errors"] = {"arxiv": "test outage"}
        if self.mode == "limited":
            data["source_retry_after"] = {"arxiv": 60}
        if self.mode == "interrupted":
            data["pending_sources"] = ["semantic_scholar"]
        if params.get("stream"):
            return route.fulfill(content_type="application/x-ndjson", body=json.dumps(data) + "\n")
        return route.fulfill(json=data)

    def open(self, mode="ok", **filters):
        self.mode = mode
        query = urlencode({"q": "alpha", **filters})
        self.page.goto(f"{BASE}/search?{query}", wait_until="networkidle", timeout=90000)
        expect(self.results).to_have_attribute("aria-busy", "false")
        self.calls.clear()

    def test_clear_discards_unsubmitted_draft(self):
        self.open()
        self.box.fill("UnsubmittedDraft")
        self.page.locator(".ant-input-clear-icon").click()
        expect(self.box).to_have_value("")
        expect(self.page).to_have_url(f"{BASE}/search?q=alpha")
        self.assertFalse(self.calls)

    def test_year_filter_does_not_overwrite_new_keywords(self):
        self.open()
        self.box.fill("newkeywords")
        self.page.get_by_label("起始年份").fill("2021")
        self.page.get_by_label("结束年份").focus()
        expect(self.page).to_have_url(re.compile("year_from=2021"))
        expect(self.box).to_have_value("newkeywords")
        self.box.press("Enter")
        expect(self.results).to_contain_text("Paper newkeywords 1")
        self.assertEqual(self.calls[-1]["year_from"], "2021")

    def test_failed_refresh_keeps_papers_and_exposes_retry(self):
        self.open()
        self.open("error")
        expect(self.results).to_contain_text("Paper alpha 1")
        expect(self.results).to_contain_text("test outage")
        expect(self.results).to_contain_text("上次检索结果")
        self.mode = "ok"
        self.results.get_by_role("button", name="重试").click()
        expect(self.results).not_to_contain_text("test outage")
        expect(self.results).to_have_attribute("aria-busy", "false")
        self.assertEqual(len(self.calls), 1)

    def test_successful_empty_refresh_clears_stale_rows(self):
        self.open()
        self.open("empty")
        expect(self.results).to_contain_text("没有找到")
        self.open("error")
        expect(self.results).to_contain_text("test outage")
        expect(self.results).not_to_contain_text("Paper alpha 1")

    def test_same_failed_query_can_be_retried_with_enter(self):
        self.open("error")
        self.mode = "ok"
        self.box.press("Enter")
        expect(self.results).to_contain_text("Paper alpha 1")
        self.assertEqual(len(self.calls), 1)

    def test_enter_respects_provider_retry_window(self):
        self.open("limited")
        expect(self.results.get_by_role("button", name=re.compile("秒后重试"))).to_be_disabled()
        self.box.press("Enter")
        expect(self.results).to_contain_text("test outage")
        self.assertFalse(self.calls)

    def test_invalid_range_requires_correction(self):
        self.open(year_from=2024, year_to=2021)
        expect(self.results).to_contain_text("起始年份不能晚于结束年份")
        expect(self.results.get_by_role("button", name="重试")).to_have_count(0)
        end = self.page.get_by_label("结束年份")
        end.fill("2025")
        end.press("Enter")
        expect(self.results).to_contain_text("Paper alpha 1")

    def test_empty_page_can_return_to_first_page(self):
        self.open("end")
        self.page.locator(".ant-pagination-item-2").click()
        expect(self.results).to_contain_text("没有找到")
        self.results.get_by_role("button", name="返回第一页").click()
        expect(self.results).to_contain_text("Paper alpha 1")
        expect(self.page).to_have_url(f"{BASE}/search?q=alpha")

    def test_truncated_stream_keeps_received_rows(self):
        self.open("interrupted")
        expect(self.results).to_contain_text("结果传输中断")
        expect(self.results).to_contain_text("Paper alpha 1")
        self.mode = "ok"
        self.results.get_by_role("button", name="重试").click()
        expect(self.results).not_to_contain_text("结果传输中断")
        expect(self.results).to_have_attribute("aria-busy", "false")
        self.assertEqual(len(self.calls), 1)

    def test_keyboard_suggestions_on_narrow_screen(self):
        self.page.set_viewport_size({"width": 390, "height": 844})
        self.open()
        self.box.fill("Recommender")
        self.box.press("ArrowDown")
        self.box.press("Enter")
        expect(self.results).to_contain_text("Paper Recommender Systems 1")
        expect(self.box).to_have_value("Recommender Systems")

    def test_slow_search_cannot_replace_newer_query(self):
        self.open()
        self.box.fill("waiting")
        with self.page.expect_request("**/api/papers/search?q=waiting&*"):
            self.box.press("Enter")
        expect(self.results).to_have_attribute("aria-busy", "true")
        self.box.fill("newquery")
        self.box.press("Enter")
        expect(self.results).to_contain_text("Paper newquery 1")
        self.delayed.fulfill(status=503, json={"detail": "late failure"})
        self.page.wait_for_load_state("networkidle")
        expect(self.results).to_contain_text("Paper newquery 1")
        expect(self.results).not_to_contain_text("late failure")


if __name__ == "__main__":
    unittest.main(verbosity=2)
