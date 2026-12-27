import unittest

from app.services.knowledge_graph import concepts, paper_links


def refs(*names):
    return {name: {"key": name, "title": f"Reference {name}", "year": 2020} for name in names}


class ConceptTests(unittest.TestCase):
    def test_never_returns_truncated_phrases(self):
        title = "Learning From Failure: Integrating Negative Examples when Fine-tuning Large Language Models as Agents"
        abstract = ("Large language models succeed as agents. Fine-tuning large language models on successful trajectories "
                    "drops failures. Additional scaffolding does not help. We integrate negative examples.")
        terms = concepts.extract(title, abstract)
        for fragment in ("large language", "fine-tuning large", "integrating negative", "additional scaffolding does"):
            self.assertNotIn(fragment, terms)
        self.assertIn("从失败中学习", terms)
        self.assertIn("模型微调", terms)

    def test_spellings_share_one_label(self):
        for form in ("Tool-Use", "tool calling", "Function calling", "tool-integrated reasoning"):
            self.assertEqual(concepts.canonical(form), "工具调用", form)
        self.assertIsNone(concepts.canonical("tool"))

    def test_unknown_field_still_gets_complete_phrases(self):
        terms = concepts.extract("Soil Moisture Retention in Alpine Meadows",
                                 "Soil moisture retention controls alpine meadows. Rapidly changing alpine meadows lose soil moisture retention.")
        self.assertEqual(set(terms), {"soil moisture retention", "alpine meadows"})

    def test_empty_and_generic_text(self):
        self.assertEqual(concepts.extract("Note", None), [])
        self.assertEqual(concepts.extract("A novel approach", "We propose a new method. The results show improvements."), [])


class LinkTests(unittest.TestCase):
    def links(self, papers, **kwargs):
        values = dict(cites=set(), references={}, topics={}, authors={}, similar=set())
        values.update(kwargs)
        for field in ("references", "authors"):
            values[field] = {paper: values[field].get(paper, {}) for paper in papers}
        values["topics"] = {paper: values["topics"].get(paper, []) for paper in papers}
        return paper_links.link_papers(papers, **values)

    def test_every_link_states_its_evidence(self):
        found = self.links(["a", "b"], cites={("b", "a")}, references={"a": refs("x", "y"), "b": refs("x", "z")},
                           topics={"a": ["工具调用"], "b": ["工具调用"]}, authors={"a": {"n1": "Ann"}, "b": {"n1": "Ann"}})
        self.assertEqual([reason["type"] for reason in found[0]["reasons"]], ["cites", "references", "topics", "authors"])
        self.assertEqual((found[0]["reasons"][0]["source"], found[0]["reasons"][0]["target"]), ("b", "a"))
        self.assertTrue(0 < found[0]["strength"] < 1)

    def test_broad_topic_alone_does_not_link(self):
        self.assertEqual(self.links(["a", "b"], topics={"a": ["大语言模型"], "b": ["大语言模型"]}), [])

    def test_more_shared_references_make_a_stronger_link(self):
        shared = [f"s{i}" for i in range(8)]
        found = self.links(["a", "b", "c"], references={
            "a": refs(*shared, "a1", "a2"), "b": refs(*shared, "b1", "b2"), "c": refs("s0", *[f"c{i}" for i in range(9)])})
        self.assertEqual((found[0]["source"], found[0]["target"]), ("a", "b"))
        self.assertGreater(found[0]["strength"], found[-1]["strength"])

    def test_dense_sets_keep_the_strongest_links_and_every_citation(self):
        papers = [f"p{i:02}" for i in range(30)]
        found = self.links(papers, topics={paper: ["工具调用", "强化学习"] for paper in papers[:15]}, cites={("p20", "p21")},
                           references={paper: refs("common", paper) for paper in papers})
        self.assertLess(len(found), 30 * paper_links.PER_PAPER)
        self.assertTrue(any(reason["type"] == "cites" for link in found for reason in link["reasons"]))

    def test_groups_are_named_by_what_sets_them_apart(self):
        papers = list("abcdef")
        topics = {**{paper: ["大语言模型", "工具调用"] for paper in "abc"}, **{paper: ["大语言模型", "扩散模型"] for paper in "def"}}
        groups = paper_links.group_papers(papers, self.links(papers, topics=topics), topics)
        self.assertEqual({group["label"]: "".join(group["papers"]) for group in groups}, {"工具调用": "abc", "扩散模型": "def"})

    def test_works_skip_papers_in_the_collection_and_put_shared_ones_first(self):
        found = paper_links.works({"a": refs("a1", "x", "y"), "b": refs("x", "y")}, {"y"})
        self.assertEqual([(item["id"], item["papers"]) for item in found], [("x", ["a", "b"]), ("a1", ["a"])])

    def test_works_carry_the_specific_topics_in_their_title(self):
        self.assertEqual(concepts.mentions("Tool-calling language models: a survey of reinforcement learning"), ["工具调用", "强化学习"])


if __name__ == "__main__":
    unittest.main()
