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
  new Function("exports", "require", "localStorage", "fetch", "window", outputText)(exports, id => modules[id], storage, fetch, new EventTarget());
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

test("collection registers the target and attaches the saved local id even on an existing import", async () => {
  const paper = { id: "arxiv:2401.12345", local_id: "local-one" };
  const calls = [];
  const { collectPaper } = load("api", null, async (path, options) => {
    calls.push([path, JSON.parse(options.body)]);
    return Response.json(path === "/api/papers/import" ? { paper, created: false } : { failed: 0 });
  });
  const saved = await collectPaper("w", "Workspace", paper.id, { title: "Example" });
  assert.deepEqual(saved, paper);
  assert.deepEqual(calls, [
    ["/api/workspaces/register", { workspace_id: "w", name: "Workspace" }],
    ["/api/papers/import", { external_id: paper.id, snapshot: { title: "Example" } }],
    ["/api/workspaces/papers/add", { workspace_id: "w", paper_ids: ["local-one"] }],
  ]);
});

test("a failed membership response cannot be reported as a successful collection", async () => {
  const { collectPaper } = load("api", null, async path => {
    if (path.endsWith("/import")) return Response.json({ paper: { id: "arxiv:2401.12345" } });
    if (path.endsWith("/add")) return Response.json({ failed: 1, results: [{ status: "failed", message: "保存失败" }] });
    return Response.json({});
  });
  await assert.rejects(collectPaper("w", "Workspace", "arxiv:2401.12345"), /保存失败/);
});

test("a pending removal cannot switch the active workspace or remove its copy", () => {
  let raw;
  const { projects } = load("projects", { getItem: () => raw, setItem: (_, s) => raw = s });
  const a = projects.create("A");
  projects.add({ id: "shared" });
  const b = projects.create("B");
  projects.add({ id: "shared" });
  projects.removePaper("shared", a);
  const state = JSON.parse(raw);
  assert.equal(state.currentId, b);
  assert.equal(state.projects[0].papers.shared, undefined);
  assert.equal(state.projects[1].papers.shared.paper.id, "shared");
});

test("first PDF upload registers a human-readable workspace name before sending the file", async () => {
  const calls = [];
  const { uploadPaper } = load("api", null, async (path, { body }) => {
    calls.push([path, body instanceof FormData ? body.get("workspace_id") : JSON.parse(body)]);
    return Response.json({});
  });
  await uploadPaper(new Blob(["%PDF"]), "w", "Reading group");
  assert.deepEqual(calls, [
    ["/api/workspaces/register", { workspace_id: "w", name: "Reading group" }],
    ["/api/papers/upload", "w"],
  ]);
});
