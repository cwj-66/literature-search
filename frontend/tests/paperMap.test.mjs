import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import ts from 'typescript';

async function load(name) {
  const { outputText } = ts.transpileModule(readFileSync(new URL(`../src/${name}.ts`, import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 } });
  const source = outputText.replace('"d3-force"', JSON.stringify(import.meta.resolve('d3-force')));
  return import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
}
const { mapData, buildNetwork, focusOf, searchMap, drawnTopics, linkLabel, reasonText, PAPER_LIMIT } = await load('paperMap');
const { starLayout, timeLayout, fitCamera } = await load('paperMapLayout');

const link = (a, b, strength, reasons) => ({ id: `${a}|${b}`, source: a, target: b, strength, reasons });
const topics = (...items) => ({ type: 'topics', count: items.length, items });
/** `count` papers, each citing `own` works of its own and one that its neighbour cites as well. */
function graphOf(count, own = 6, groupSize = 4) {
  const nodes = Array.from({ length: count }, (_, i) => ({
    id: `p${String(i).padStart(3, '0')}`, kind: 'paper', label: `Paper ${i}: about it`, authors: [`Author ${i}`], topics: [`主题${Math.floor(i / groupSize)}`, '大语言模型', `只此一篇${i}`],
    published: i % 5 === 4 ? null : `202${i % 5}-0${1 + i % 9}`, year: null, citation_count: i * 10,
  }));
  const links = nodes.slice(1).map((node, i) => link(nodes[i].id, node.id, 0.2 + (i % 7) / 10, [topics('RAG')]));
  const works = nodes.slice(1).map((node, i) => ({ id: `s${i}`, title: `Shared ${i}`, year: 2017, citation_count: 9000, papers: [nodes[i].id, node.id], topics: ['强化学习'] }));
  for (const node of nodes) for (let i = 0; i < own; i++) works.push({ id: `${node.id}w${i}`, title: `Work ${i} of ${node.id}`, year: i ? 2000 + i * 3 : null, citation_count: 10 ** i, papers: [node.id], topics: [] });
  const groups = [];
  for (let i = 0; i + groupSize <= count; i += groupSize) groups.push({ id: `group:${i / groupSize}`, label: `组${i}`, topics: [], papers: nodes.slice(i, i + groupSize).map(node => node.id) });
  return { nodes: [...nodes, { id: 'a', kind: 'author', label: 'Someone' }], edges: [], links, groups, works, broad_topics: ['大语言模型'], total_papers: count, scope: 'test' };
}
const at = (network, layout, id) => layout.points[network.index.get(id)];

test('the network holds papers, the works they cite and the topics that connect things', () => {
  const data = mapData(graphOf(8)), { nodes, edges, index } = buildNetwork(data);
  assert.equal(nodes.filter(node => node.kind === 'paper').length, 8);
  assert.equal(nodes.filter(node => node.kind === 'work').length, data.works.length);
  assert.deepEqual(drawnTopics(data).map(item => item.label).sort(), ['主题0', '主题1', '强化学习']);
  assert.ok(edges.every(edge => nodes[edge.a] && nodes[edge.b]));
  // A work cited from two groups belongs to neither colour.
  assert.equal(nodes[index.get('ref:s0')].hue, 0);
  assert.equal(nodes[index.get('ref:s3')].hue, -1);
  // Fame and being shared make a work larger.
  assert.ok(nodes[index.get('ref:p000w5')].r > nodes[index.get('ref:p000w1')].r);
});

test('papers without groups each get a colour of their own', () => {
  const data = mapData({ ...graphOf(5), groups: [] });
  assert.equal(new Set(data.hues.values()).size, 5);
});

test('a large library is capped, the cap is reported, and nothing points at a hidden paper', () => {
  const large = mapData(graphOf(PAPER_LIMIT + 20)), ids = new Set(large.papers.map(paper => paper.id));
  assert.equal(large.papers.length, PAPER_LIMIT);
  assert.equal(large.hidden, 20);
  assert.ok(large.links.every(item => ids.has(item.source) && ids.has(item.target)));
  assert.ok([...large.groups, ...large.works, ...large.topics].every(item => item.papers.every(id => ids.has(id))));
});

test('every size of map has finite positions, room around each paper, and comes out the same each time', () => {
  for (const count of [0, 1, 2, 5, 14, 45]) {
    const network = buildNetwork(mapData(graphOf(count, 20))), layout = starLayout(network, 1.4);
    assert.equal(layout.points.length, network.nodes.length);
    assert.ok(layout.points.every(p => Number.isFinite(p.x) && Number.isFinite(p.y)));
    assert.deepEqual(layout, starLayout(network, 1.4));
    const papers = network.nodes.flatMap((node, i) => node.kind === 'paper' ? [layout.points[i]] : []);
    papers.forEach((a, i) => papers.slice(i + 1).forEach(b => assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > 50, `${count}: papers too close`)));
    const { k } = fitCamera(layout.bounds, { w: 1000, h: 700 }, { left: 20, right: 360, top: 20, bottom: 50 });
    assert.ok(k > 0 && Number.isFinite(k));
  }
});

test('a paper keeps its own references near it', () => {
  const network = buildNetwork(mapData(graphOf(10, 20))), layout = starLayout(network, 1.4);
  let nearest = 0, total = 0;
  for (const node of network.nodes) if (node.kind === 'work' && node.papers.length === 1) {
    const p = at(network, layout, node.id);
    const order = network.nodes.filter(item => item.kind === 'paper').map(item => ({ id: item.id, d: Math.hypot(at(network, layout, item.id).x - p.x, at(network, layout, item.id).y - p.y) })).sort((a, b) => a.d - b.d);
    total++; if (order[0].id === node.papers[0]) nearest++;
  }
  assert.ok(nearest / total > 0.9, `${nearest} of ${total}`);
});

test('the timeline runs left to right, and one single date breaks nothing', () => {
  const network = buildNetwork(mapData(graphOf(12))), layout = timeLayout(network, 1.6);
  const x = id => at(network, layout, id).x;
  assert.ok(x('p000') < x('p001') && x('p001') < x('p002') && x('p002') < x('p003'));
  assert.ok(x('p004') < x('p000'), 'undated papers stand to the left');
  assert.ok(x('ref:p000w1') < x('ref:p000w5'));
  assert.deepEqual(layout.years.map(item => item.year), [...layout.years.map(item => item.year)].sort((a, b) => a - b));
  for (const count of [0, 1]) assert.ok(timeLayout(buildNetwork(mapData(graphOf(count, 0))), 1.6).points.every(p => Number.isFinite(p.x) && Number.isFinite(p.y)));
});

test('choosing something lights up exactly what belongs to it', () => {
  const data = mapData(graphOf(8, 2)), network = buildNetwork(data), lit = id => focusOf(id, data, network)?.nodes;
  for (const id of ['p001', 'p000', 'p002', 'ref:s0', 'ref:s1', 'ref:p001w0', 'topic:主题0']) assert.ok(lit('p001').has(id), id);
  assert.ok(!lit('p001').has('p003') && !lit('p001').has('ref:p000w0'));
  // A line between two papers shows its evidence: only what both of them share.
  assert.deepEqual([...lit('p000|p001')].sort(), ['p000', 'p001', 'ref:s0', 'topic:主题0']);
  assert.deepEqual([...lit('ref:s0')].sort(), ['p000', 'p001', 'ref:s0', 'topic:强化学习']);
  assert.ok(lit('group:0').has('p003') && !lit('group:0').has('p004'));
  // A topic of a single paper is not drawn, but can still be chosen in the panel.
  assert.deepEqual([...lit('topic:只此一篇3')], ['p003']);
  assert.equal(focusOf('gone', data, network), null);
  assert.equal(focusOf('', data, network), null);
});

test('search covers papers, authors, topics and cited works, with papers first', () => {
  const data = mapData(graphOf(4, 2));
  assert.equal(searchMap(data, '  '), null);
  assert.deepEqual(searchMap(data, 'author 3'), ['p003']);
  assert.deepEqual(searchMap(data, 'shared 1'), ['ref:s1']);
  assert.deepEqual(searchMap(data, '强化'), ['topic:强化学习']);
  assert.equal(searchMap(data, 'nothing').length, 0);
});

test('a line names its most telling reason, and citations keep their direction', () => {
  const references = { type: 'references', count: 14, items: [{ title: 'PPO' }] };
  assert.equal(linkLabel(link('a', 'b', 1, [references, topics('RAG')])), '14 篇共同参考文献');
  assert.equal(linkLabel(link('a', 'b', 1, [{ ...references, count: 2 }, topics('RAG')])), 'RAG');
  assert.equal(linkLabel(link('a', 'b', 1, [{ type: 'similar' }])), '主题相似');
  const cites = { type: 'cites', source: 'a', target: 'b' };
  assert.equal(linkLabel(link('a', 'b', 1, [cites, references])), '引用');
  assert.equal(reasonText(cites, 'a'), '引用了这篇');
  assert.equal(reasonText(cites, 'b'), '被这篇引用');
});

test('laying out the map is quick enough to run while the page opens', () => {
  for (const [count, own] of [[5, 45], [14, 46], [PAPER_LIMIT, 6]]) {
    const network = buildNetwork(mapData(graphOf(count, own)));
    for (const [name, run] of [['star', starLayout], ['time', timeLayout]]) {
      const started = performance.now(); run(network, 1.4);
      const spent = performance.now() - started;
      console.log(`${name}: ${count} papers, ${network.nodes.length} nodes, ${Math.round(spent)} ms`);
      assert.ok(spent < 3000);
    }
  }
});
