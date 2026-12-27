import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

function load(name, storage, fetch) {
  const source = readFileSync(new URL(`../src/${name}.ts`, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } });
  const exports = {};
  const modules = { "./types": { paperKey: paper => paper.local_id ?? paper.id }, react: {} };
  new Function("exports", "require", "localStorage", "fetch", outputText)(exports, id => modules[id], storage, fetch);
  return exports;
}

test("incomplete workspace snapshots preserve local notes", () => {
  let raw;
  const { projects } = load("projects", { getItem: () => raw, setItem: (_, s) => raw = s });
  const id = projects.create("a");
  projects.add({ id: "a" });
  projects.setNote("a", "saved");
  projects.syncPapers(id, []);
  projects.syncPapers(id, [{ id: "a", local_id: "new" }]);
  const { papers } = JSON.parse(raw).projects[0];
  assert.deepEqual(Object.keys(papers), ["new"]);
  assert.equal(papers.new.note, "saved");
});

test("invalid cached entries do not crash open", () => {
  const raw = JSON.stringify({ projects: [{ id: "a", name: "a", papers: { bad: null } }] });
  const { projects } = load("projects", { getItem: () => raw });
  projects.open({ id: "other" });
});

test("only missing papers fall back to remote lookup", async () => {
  let requests = 0;
  const { fetchPaper } = load("api", null, async () => {
    requests++;
    return new Response("{}", { status: 503 });
  });
  await assert.rejects(fetchPaper("abc"), { status: 503 });
  assert.equal(requests, 1);
});
