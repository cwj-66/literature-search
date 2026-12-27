import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import ts from 'typescript';

function load(name, imports = {}) {
  const source = readFileSync(new URL(`../src/${name}.ts`, import.meta.url), 'utf8');
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  const values = new Map();
  const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  const require = createRequire(import.meta.url);
  new Function('require', 'exports', 'localStorage', js)(id => imports[id] ?? require(id), exports, storage);
  return exports;
}
const search = load('searchView');
const { scrollPageKey } = load('routeScroll', { './searchView': search });

test('choosing a lower field retains the same scrollable page',()=>{
  assert.equal(scrollPageKey('/w/rag/fields','?field=first'),scrollPageKey('/w/rag/fields','?field=third'));
  assert.notEqual(scrollPageKey('/w/rag/fields',''),scrollPageKey('/w/other/fields',''));
});
test('paper details and separate list pages retain separate return positions',()=>{
  assert.notEqual(scrollPageKey('/w/rag/library',''),scrollPageKey('/w/rag/p/paper-one',''));
  assert.notEqual(scrollPageKey('/library','?page=1'),scrollPageKey('/library','?page=2'));
});
test('graph selection never resets the graph scroll position',()=>{
  assert.equal(scrollPageKey('/w/rag/graph','?focus=a'),scrollPageKey('/w/rag/graph','?focus=b'));
  assert.equal(scrollPageKey('/graph','?focus=a'),scrollPageKey('/graph','?focus=b'));
});

test('search controls keep the same viewport inside and outside workspaces', () => {
  for (const path of ['/search', '/w/rag/search']) {
    const initial = scrollPageKey(path, '?q=hybrid%20retrieval');
    for (const change of ['sort=date', 'source=arxiv', 'year_from=2024&year_to=2025', 'page_size=20', 'page=2']) {
      assert.equal(scrollPageKey(path, `?${change}&q=hybrid+retrieval`), initial);
    }
    assert.notEqual(scrollPageKey(path, '?q=other'), initial);
    assert.notEqual(scrollPageKey(path, ''), initial);
  }
  assert.notEqual(scrollPageKey('/search', '?q=rag'), scrollPageKey('/w/rag/search', '?q=rag'));
});

test('the first filter on a bare search route preserves the current default or recent query', () => {
  for (const query of [search.FIRST_QUERY, 'knowledge graph']) {
    search.saveSearches(query === search.FIRST_QUERY ? [] : [query]);
    for (const path of ['/search', '/w/rag/search']) {
      const initial = scrollPageKey(path, '');
      assert.equal(initial, scrollPageKey(path, `?sort=date&q=${encodeURIComponent(query)}`));
      assert.equal(initial, scrollPageKey(path, '?q=%20&source=arxiv'));
      assert.notEqual(initial, scrollPageKey(path, '?q=another'));
    }
  }
  search.saveSearches([]);
});

test('progress-only frames retain the list until there are papers or a final result', () => {
  const progress = { pending_sources: ['arxiv'], papers: [] };
  const partial = { ...progress, papers: [{ id: 'a' }] };
  for (const cached of [false, true]) {
    assert.equal(search.showSearchFrame(progress, cached), false);
    assert.equal(search.showSearchFrame(partial, cached), !cached);
    assert.equal(search.showSearchFrame({ pending_sources: [], papers: [] }, cached), true);
    assert.equal(search.showSearchFrame({ papers: [{ id: 'b' }] }, cached), true);
  }
});

test('changing a selection within a panel leaves the outer page in place', () => {
  for (const [path, key] of [['/w/rag/compare', 'seeds'], ['/w/rag/compare/table', 'pick'],
    ['/w/rag/library', 'sort'], ['/w/rag/library', 'status'], ['/w/rag/library', 'q'], ['/w/rag/research', 'conversation'],
    ['/w/rag/studio', 'chat'], ['/library', 'import']]) {
    assert.equal(scrollPageKey(path, ''), scrollPageKey(path, `?${key}=1`));
  }
  assert.notEqual(scrollPageKey('/paper', '?id=one'), scrollPageKey('/paper', '?id=two'));
  assert.notEqual(scrollPageKey('/w/rag/compare', ''), scrollPageKey('/w/rag/compare/table', ''));
  assert.notEqual(scrollPageKey('/w/rag/library', ''), scrollPageKey('/w/other/library', ''));
});
