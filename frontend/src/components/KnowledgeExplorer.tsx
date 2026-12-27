import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Drawer, Input, Segmented } from "antd";
import { ReloadOutlined, SearchOutlined } from "@ant-design/icons";
import { useSearchParams } from "react-router-dom";
import { fillGraphCitations } from "../api";
import type { EntityGraph } from "../graphData";
import { useMediaQuery } from "../hooks";
import { buildNetwork, focusOf, mapData, searchMap } from "../paperMap";
import { projects, type Project } from "../projects";
import type { Paper } from "../types";
import { PaperMap } from "./PaperMap";
import { PaperMapPanel, type PaperActions } from "./PaperMapPanel";

const TopicEvolution = lazy(() => import("./TopicEvolution").then(module => ({ default: module.TopicEvolution })));
const BATCH = 50;

/** Reference lists come from Semantic Scholar. Missing ones are fetched once per visit, in the background. */
function useReferences(data: EntityGraph, scope: string, refresh: () => void) {
  const papers = data.nodes.filter(node => node.kind === "paper" && node.local_id);
  const missing = papers.filter(node => !node.references_ready && node.citation_status !== "missing_id").map(node => node.local_id!);
  const [state, setState] = useState<{ busy: boolean; error: string }>({ busy: false, error: "" });
  const started = useRef("");
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  async function load(ids: string[]) {
    setState({ busy: true, error: "" });
    let error = "";
    try {
      for (let offset = 0; offset < ids.length && !error; offset += BATCH) {
        const result = await fillGraphCitations(ids.slice(offset, offset + BATCH));
        // One rate limit stops the rest as well; further requests would only prolong it.
        error = result.items.find(item => item.status === "failed")?.note ?? "";
      }
    } catch (reason) {
      error = reason instanceof Error ? reason.message : "参考文献查询失败";
    }
    if (!alive.current) return;
    setState({ busy: false, error });
    refresh();
  }
  useEffect(() => {
    if (!missing.length || started.current === scope) return;
    started.current = scope;
    void load(missing);
  }, [scope, missing.join(",")]);
  return { ...state, total: papers.length, ready: papers.filter(node => node.reference_count).length, reload: () => void load(missing.length ? missing : papers.map(node => node.local_id!)) };
}

export function KnowledgeExplorer({ data: graph, scope, project, references, onRefresh }: {
  data: EntityGraph; scope: string; project?: Project; references?: string[]; onRefresh: () => void;
}) {
  const workspaceId = project?.id;
  const narrow = useMediaQuery("(max-width: 960px)");
  const [params, setParams] = useSearchParams();
  const sources = useReferences(graph, scope, onRefresh);
  const view = params.get("view") === "timeline" ? "timeline" : params.get("tab") === "evolution" && !workspaceId ? "evolution" : "network";
  const query = params.get("q") ?? "";
  const update = (values: Record<string, string>) => setParams(current => {
    const next = new URLSearchParams(current);
    for (const [key, value] of Object.entries(values)) if (value) next.set(key, value); else next.delete(key);
    return next;
  }, { replace: true });

  const data = useMemo(() => mapData(graph), [graph]);
  const network = useMemo(() => buildNetwork(data), [data]);
  // `focus` is what other pages link with; it names a paper by any of its identifiers.
  const wanted = params.get("selected") || data.papers.find(paper => [paper.paper_id, paper.local_id, ...(paper.aliases ?? [])].includes(params.get("focus") ?? "-"))?.id || "";
  const focus = useMemo(() => focusOf(wanted, data, network), [wanted, data, network]);
  const selected = focus ? wanted : "";
  const matches = useMemo(() => searchMap(data, query), [data, query]);
  const matched = useMemo(() => matches && new Set(matches), [matches]);
  const [pointed, setPointed] = useState("");
  const select = (id: string) => update({ selected: id, focus: "" });

  const activeSelection = useRef("");
  useEffect(() => {
    activeSelection.current = selected;
    return () => { activeSelection.current = ""; };
  }, [scope, selected]);
  const [saved, setSaved] = useState(() => new Map<string, Paper>());
  const actions: PaperActions = {
    project, saved,
    onSaved: (id, paper) => {
      if (project) projects.addTo(project.id, paper);
      setSaved(previous => new Map(previous).set(id, paper));
      // A saved reference becomes a paper node. Follow it only if the reader stayed on it.
      if (project && selected && selected === activeSelection.current) {
        update({ focus: paper.local_id ?? paper.id, selected: "" });
      }
    },
  };
  const status = <div className={`lm-status${sources.error ? " is-warning" : ""}`} role="status">
    <p>{sources.busy ? "正在查询参考文献，完成后图会自动更新"
      : sources.error ? `参考文献没有取全：${sources.error}`
      : `${sources.ready}/${sources.total} 篇有参考文献数据`}</p>
    <button type="button" disabled={sources.busy || !sources.total} onClick={sources.reload}><ReloadOutlined spin={sources.busy} /> {sources.error ? "重试" : "重新查询"}</button>
  </div>;
  const panel = <PaperMapPanel {...{ data, matches, selected, actions, status }} onSelect={id => { setPointed(""); select(id); }} onPoint={setPointed} />;

  // On a wide screen the controls lie on the chart, so it gets the whole page.
  const onChart = !narrow && view !== "evolution";
  const bar = <div className={`lm-bar${onChart ? " is-on-chart" : ""}`}>
      <Segmented value={view} onChange={value => update({ view: value === "timeline" ? "timeline" : "", tab: value === "evolution" ? "evolution" : "" })}
        options={[{ value: "network", label: "星图" }, { value: "timeline", label: "时间线" }, ...(workspaceId ? [] : [{ value: "evolution", label: "主题变化" }])]} />
      {view !== "evolution" && <>
        <Input allowClear prefix={<SearchOutlined />} placeholder="查找论文、作者、主题或参考文献" aria-label="在图中查找" value={query} onChange={event => update({ q: event.target.value })} />
        {matches && <span className="lm-count" role="status">{matches.length ? `找到 ${matches.length} 个` : "图中没有找到"}</span>}
      </>}
    </div>;

  return <div className="lm">
    {onChart ? null : bar}
    {view === "evolution" ? <Suspense fallback={<p className="lm-hint">正在加载主题变化…</p>}>
      <TopicEvolution references={references} onExploreTheme={theme => update({ q: theme.keywords[0] ?? theme.name, tab: "", selected: "" })} />
    </Suspense> : <div className="lm-body">
      <PaperMap data={data} network={network} view={view} focus={focus} matches={matched} selected={selected} pointed={pointed} onSelect={select} panel={narrow ? undefined : panel} bar={onChart ? bar : undefined} />
      {narrow && <>
        {!selected && status}
        <Drawer rootClassName="lm-drawer" placement="bottom" height="62%" title={null} closable={false} open={Boolean(selected)} onClose={() => select("")}>{panel}</Drawer>
      </>}
    </div>}
  </div>;
}
