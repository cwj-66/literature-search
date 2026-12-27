import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { test } from "node:test";
import ts from "typescript";

const source = readFileSync(new URL("../src/knowledgeMap.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
});
const { mapLayout, bounds, separated, mapCurves } = await import(
  `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`
);

function fixture(count, extra) {
  const points = Array.from({ length: count }, (_, i) => ({
    id: "p" + i,
    label: "Paper " + i,
    kind: "paper",
  }));
  const edges = points.slice(1).map((n) => ({ source: "p0", target: n.id, relation: "similar" }));
  for (let i = 0; i < extra; i++) {
    const id = "k" + i;
    points.push({ id, label: "Topic " + i, kind: "keyword" });
    edges.push({ source: "p" + (i % count), target: id, relation: "has_keyword" });
    if (i < 3 && count > 1)
      edges.push({ source: "p" + ((i + 1) % count), target: id, relation: "has_keyword" });
  }
  return { points, edges: edges.map((e, i) => ({ ...e, id: "edge-" + i })) };
}

function assertFits(marks, w, h) {
  const boxes = [];
  for (const [id, m] of marks) {
    const b = bounds(m);
    const msg = JSON.stringify({ id, b, w, h });
    assert.ok(b.left >= -w / 2 && b.right <= w / 2 && b.top >= -h / 2 && b.bottom <= h / 2, msg);
    assert.ok(
      boxes.every((other) => separated(b, other, 0)),
      msg,
    );
    boxes.push(b);
  }
}

test("knowledge map reserves non-overlapping icon and caption boxes at different densities", () => {
  for (const count of [1, 2, 3, 4, 5, 6, 8, 14, 36]) {
    const graph = fixture(count, count === 36 ? 90 : 18);
    const { points, edges } = graph;
    const before = JSON.stringify(graph);
    for (const [width, height] of [
      [292, 441],
      [404, 285],
      [623, 353],
      [806, 439],
      [1318, 469],
      [1640, 744],
    ]) {
      for (const all of [true, false]) {
        const view = mapLayout(points, edges, width, height, all);
        assertFits(view.marks, width, height);
        if (all) {
          assert.equal(view.marks.size, points.length);
          assert.deepEqual(view.edges, edges);
        }
      }
    }
    assert.equal(JSON.stringify(graph), before);
  }
});
test("overview retains papers, local view contains just one hop and the original edge IDs", () => {
  const { points, edges } = fixture(5, 57);
  const overview = mapLayout(points, edges, 1318, 469, false);
  assert.ok(overview.marks.size < points.length);
  assert.deepEqual(overview, mapLayout(points, edges, 1318, 469, false));
  for (const paper of points.filter((p) => p.kind === "paper")) assert.ok(overview.marks.get(paper.id).rows);
  for (const id of ["p0", "p1", "k1", "k20"]) {
    const local = mapLayout(points, edges, 960, 470, false, id);
    assert.deepEqual(
      local.edges,
      edges.filter((e) => e.source === id || e.target === id),
    );
    assert.ok(local.marks.get(id).hub);
    assertFits(local.marks, 960, 470);
  }
  const full = mapLayout(points, edges, 302, 448, true);
  assert.equal(full.marks.size, 62);
  assertFits(full.marks, 302, 448);
});
test("filtered views support zero papers and an isolated single paper", () => {
  assert.equal(mapLayout([], [], 800, 480, false).marks.size, 0);
  const { points } = fixture(1, 0);
  assert.ok(mapLayout(points, [], 800, 480, false).marks.get("p0").rows);
});

test("the subject shared across papers connects every branch in both views", () => {
  const { points, edges } = fixture(5, 16);
  const papers = points.filter((n) => n.kind === "paper");
  points.push(
    { id: "shared", label: "RAG", kind: "keyword" },
    { id: "venue", label: "Archive", kind: "venue" },
  );
  for (const p of papers) {
    edges.push({ source: p.id, target: "shared", id: p.id + "-kw", relation: "has_keyword" });
    edges.push({ source: p.id, target: "venue", id: p.id + "-venue", relation: "published_in" });
  }
  for (const [w, h] of [
    [1318, 469],
    [310, 440],
  ]) {
    for (const all of [false, true]) {
      const { marks, edges: links } = mapLayout(points, edges, w, h, all);
      assert.ok(marks.get("shared").hub);
      assert.equal(links.filter((e) => e.target === "shared").length, 5);
      assert.equal(links.filter((e) => e.target === "venue").length, 5);
      assertFits(marks, w, h);
      const curves = mapCurves(marks, links, w, h);
      assert.ok(links.every((e) => Number.isFinite(curves.get(e))));
    }
  }
});

test("a paper's byline and its other direct connections fit on opposite sides", () => {
  const { points, edges } = fixture(5, 24);
  for (let i = 0; i < 12; i++) {
    const id = "a" + i;
    points.push({ id, kind: "author", label: "Author " + i });
    edges.push({ source: "p0", target: id, relation: "authored_by", id: "authored-" + i });
  }
  const { marks, edges: local } = mapLayout(points, edges, 960, 469, false, "p0");
  assertFits(marks, 960, 469);
  assert.equal(marks.size, local.length + 1);
  for (const [id, m] of marks) {
    if (id === "p0") continue;
    assert.equal(m.side, id.startsWith("a") ? -1 : 1);
    assert.ok(m.rows > 0);
  }
  assert.deepEqual(
    local,
    edges.filter((e) => e.source === "p0" || e.target === "p0"),
  );
});
