import { pageTitle } from "../presentation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Button, Empty, Pagination, Skeleton, Tabs } from "antd";
import { LoadingOutlined, ReloadOutlined } from "@ant-design/icons";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { fetchLibrary, fetchNetwork, fetchRecommendations } from "../api";
import { compareBlockReason, useAnalysisStates } from "../components/AnalysisBadge";
import { CollectButton } from "../components/CollectButton";
import { PaperContext } from "../components/PaperContext";
import { PaperBrowser } from "../components/PaperBrowser";
import { RelationGraph } from "../components/RelationGraph";
import { findKey, useProjects } from "../projects";
import type { Paper, PaperNetwork, RecommendationItem, Recommendations } from "../types";
import { paperKey } from "../types";
import { paperLocation, recommendLocation, safeReturn, workspacePaperPath } from "../workspace";

const POLL_MS = 2500;
const MAX_WAIT_MS = 180000;

function scoreText(value: number | null) {
  return value == null ? "未知／暂不可用" : value.toFixed(2);
}

function citationText(value: number | null) {
  if (value == null) return "未知／暂不可用";
  return value >= 1 ? "直接引用" : value > 0 ? "间接关联" : "未发现";
}

function asPaper(item: RecommendationItem): Paper {
  return {
    id: item.id,
    title: item.title,
    authors: item.authors ?? [],
    abstract: item.abstract ?? null,
    year: item.year,
    venue: item.venue ?? null,
    sources: item.sources ?? [],
    url: item.url ?? null,
    pdf_url: null,
    citation_count: item.citation_count ?? null,
    arxiv_id: item.id.startsWith("arxiv:") ? item.id.slice(6) : null,
    doi: item.id.startsWith("doi:") ? item.id.slice(4) : null,
    semantic_scholar_id: item.id.startsWith("s2:") ? item.id.slice(3) : null,
    ccf_rank: null,
    cas_partition: null,
  };
}

function RelationLabel({ item }: { item: RecommendationItem }) {
  return <span className="relation-labels">
    {item.relations.includes("cites") ? <span className="relation relation-cites">引用关系</span> : null}
    {item.relations.includes("similar") ? <span className="relation relation-similar">主题相似（算法推算）</span> : null}
    {item.categories?.includes("citation") && !item.relations.includes("cites") ? <span className="relation relation-cites">间接引用关联</span> : null}
    {item.relations.includes("keyword") ? <span className="relation relation-keyword">关键词关联</span> : null}
    {!item.relations.length ? <span className="relation relation-weak">弱关联</span> : null}
  </span>;
}

function RecommendCard({ item, from }: { item: RecommendationItem; from: string }) {
  const { current } = useProjects();
  const paper = asPaper(item);
  const key = findKey(current, paper);
  const states = useAnalysisStates(key ? [key] : []);
  const reason = key ? compareBlockReason(states[key]) : "未分析";
  const ready = Boolean(key && current && reason === null);
  return <li className="recommend-item">
    <div className="recommend-top"><RelationLabel item={item} /><span className="muted">{item.year ?? "年份未知"}</span></div>
    <h3 className="paper-title"><Link to={paperLocation(item.id, from)}>{item.title}</Link></h3>
    <div className="strength" aria-label={`关联强度 ${item.strength}`}>
      <span className="strength-bar"><i style={{ width: `${Math.max(0, Math.min(100, item.strength))}%` }} /></span>
      <span>关联强度 {item.strength}</span>
      <span className="muted">语义 {scoreText(item.semantic_score)}，关键词 {item.keyword_score.toFixed(2)}，引用 {citationText(item.citation_score)}</span>
      <span className="muted">被引 {item.citation_count == null ? "未知／暂不可用" : item.citation_count}</span>
    </div>
    {item.reasons.length ? <ul className="reasons">{item.reasons.map(reasonItem => <li key={reasonItem.type}>{reasonItem.text}</li>)}</ul> : null}
    {item.evidence?.length ? <details className="explain"><summary>查看引用依据</summary><ul>{item.evidence.map(e => <li key={`${e.type}:${e.via}`}>
      {{ out: "当前论文的参考文献", in: "当前论文的被引文献", bibliographic_coupling: "共同参考文献", co_citation: "共同引用者" }[e.type] ?? e.type}：
      <Link to={paperLocation(e.via, from)}>{e.via}</Link>（Semantic Scholar）
    </li>)}</ul></details> : null}
    <div className="recommend-actions">
      <CollectButton paper={paper} />
      {ready ? <Link to={`/w/${current!.id}/compare/table?pick=${encodeURIComponent(key)}`}>加入研究内容对比</Link> : null}
      {key && current && !ready ? <Link to={workspacePaperPath(current.id, key, from)}>前往分析</Link> : null}
      {ready ? null : <span className="muted">{!key ? "收藏后完成单篇分析，才能加入研究内容对比" : reason === "状态读取中" ? "正在确认分析状态" : "完成单篇分析后，才能加入研究内容对比"}</span>}
    </div>
  </li>;
}

function StartPicker() {
  const location = useLocation();
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [choices, setChoices] = useState<Paper[] | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController(); setError("");
    setChoices(null);
    fetchLibrary(page, controller.signal).then(data => {
      if (controller.signal.aborted) return;
      setChoices(data.papers);
      setTotal(data.total);
    })
      .catch(err => { if (!controller.signal.aborted) setError(err.message || "文献库加载失败"); });
    return () => controller.abort();
  }, [page, retry]);
  const here = location.pathname + location.search;
  return <main className="desk">
    <header className="desk-bar"><h1>论文相似度搜索</h1><span className="desk-count">选一篇论文作为起点</span></header>
    {error ? <Alert type="error" showIcon message={error} action={<Button size="small" onClick={() => setRetry(v => v + 1)}>重试</Button>} /> : null}
    {!choices && !error ? <Skeleton active /> : null}
    {choices && !total ? <Empty description={<>文献库还没有论文，<Link to="/search">先检索并加入一篇</Link>。</>} /> : null}
    {choices?.length ? <PaperBrowser label="可作为起点的论文" entries={choices.map(paper => ({ key: paperKey(paper), paper, href: paperLocation(paperKey(paper), here) }))}
      status={{ label: "", cell: ({ key }) => <Link className="desk-link" to={recommendLocation(key, "/library")}>以此为起点</Link> }}
      footer={total > 20 ? <Pagination size="small" current={page} pageSize={20} total={total} showSizeChanger={false} onChange={setPage} /> : null} /> : null}
  </main>;
}

function NetworkLegend() {
  return <p className="legend">
    <span><i className="swatch" />实线箭头：引用（Semantic Scholar 元数据）</span>
    <span><i className="swatch similar" />虚线：主题相似（算法推算，不是引用）</span>
    <span><i className="swatch keyword" />赭色点线：关键词关联</span>
    <span><i className="swatch indirect" />棕色点划线：共同参考文献／共被引（抽样）</span>
  </p>;
}

function RecommendProgress({ elapsed }: { elapsed: number }) {
  return <div className="rec-progress panel" role="status" aria-live="polite" aria-busy="true">
    <div className="rec-progress-top">
      <span className="rec-progress-spin" aria-hidden><LoadingOutlined spin /></span>
      <div>
        <h2>正在生成相似度推荐</h2>
        <p>计算在后台进行，页面会自动更新，不需要一直停留在这里。</p>
      </div>
    </div>
    <ul className="rec-progress-facts">
      <li>检索 arXiv 与 Semantic Scholar 候选</li>
      <li>计算引用、主题与关键词关联</li>
      <li>生成可交互的关系网络</li>
    </ul>
    <div className="rec-progress-foot">
      <span>已用时 <strong>{elapsed}</strong> 秒</span>
      <span>通常需要 20–60 秒；可以先离开，稍后回来查看结果。</span>
    </div>
    <div className="row-skeletons rec-progress-skeletons" aria-hidden>
      {[0, 1, 2].map(i => <Skeleton key={i} active paragraph={{ rows: 2 }} />)}
    </div>
  </div>;
}

export default function RecommendPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const id = params.get("id")?.trim() ?? "";
  const from = safeReturn(params.get("from"));
  const current = `/recommend?${params}`;
  const [request, setRequest] = useState<{ seq: number; refresh: boolean; baseline?: string }>({ seq: 0, refresh: false });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [networkError, setNetworkError] = useState("");
  const [recommendations, setRecommendations] = useState<Recommendations | null>(null);
  const [network, setNetwork] = useState<PaperNetwork | null>(null);
  const [category, setCategory] = useState("all");
  const [startedAt, setStartedAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const lastId = useRef("");

  const openPaper = useCallback((paperId: string) => { navigate(paperLocation(paperId, current)); }, [current, navigate]);

  useEffect(() => {
    document.title = pageTitle(recommendations ? `${recommendations.paper_title} - 论文相似度搜索 - 文献检索` : "论文相似度搜索 - 文献检索");
  }, [recommendations]);

  useEffect(() => {
    if (!loading) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [loading]);

  useEffect(() => {
    if (!id) {
      lastId.current = "";
      setLoading(false); setError(""); setRecommendations(null); setNetwork(null);
      return;
    }
    if (lastId.current !== id) {
      lastId.current = id;
      setRecommendations(null); setNetwork(null); setCategory("all");
    }
    const controller = new AbortController();
    let stopped = false;
    let timer = 0;
    const refreshFirst = request.refresh;
    const baseline = request.baseline;
    const started = Date.now();
    setLoading(true); setError(""); setNetworkError("");
    setStartedAt(started); setNow(started);

    const finish = () => { if (!stopped) setLoading(false); };
    const schedule = () => {
      if (stopped) return;
      if (Date.now() - started >= MAX_WAIT_MS) {
        setRecommendations(null);
        setNetwork(null);
        setError("推荐生成耗时较长。计算仍在后台进行，稍后点击重试即可查看结果。");
        finish();
        return;
      }
      timer = window.setTimeout(() => { void tick(false); }, POLL_MS);
    };
    const tick = async (first: boolean) => {
      const [recResult, netResult] = await Promise.allSettled([
        fetchRecommendations(id, first && refreshFirst, controller.signal),
        fetchNetwork(id, first && refreshFirst, controller.signal),
      ]);
      if (stopped || controller.signal.aborted) return;
      let keepPolling = false;
      if (recResult.status === "fulfilled") {
        const value = recResult.value;
        if (value.status === "failed") {
          setRecommendations(null);
          setError(value.warnings?.[0] || "推荐还没有生成成功，请重试。");
        } else {
          setRecommendations(value);
          if (value.status === "pending" || value.status === "refreshing") keepPolling = true;
          // An explicit refresh may be served from a still-fresh cache while the new job runs.
          // Keep waiting until the background job publishes a newer computed_at.
          const missingNewResult = baseline !== undefined && (value.computed_at || "") === baseline;
          const stillWorking = value.job_status === "queued" || value.job_status === "running";
          if (missingNewResult && stillWorking) keepPolling = true;
        }
      } else {
        setRecommendations(currentValue => currentValue?.status === "pending" ? null : currentValue);
        setError(recResult.reason instanceof Error ? recResult.reason.message : "相关推荐加载失败");
      }
      if (netResult.status === "fulfilled") {
        const value = netResult.value;
        if (value.status === "failed") {
          setNetwork(null);
          setNetworkError(value.warnings?.[0] || "关系网络还没有生成成功，请重试。");
        } else {
          setNetwork(value);
          if (value.status === "pending" || value.status === "refreshing") keepPolling = true;
        }
      } else {
        setNetwork(currentValue => currentValue?.status === "pending" ? null : currentValue);
        setNetworkError(netResult.reason instanceof Error ? netResult.reason.message : "关系网络加载失败");
      }
      if (keepPolling) schedule();
      else finish();
    };

    void tick(true);
    return () => { stopped = true; window.clearTimeout(timer); controller.abort(); };
  }, [id, request]);

  if (!id) return <StartPicker />;

  const recStatus = recommendations?.status ?? (loading ? "pending" : "ready");
  const waiting = recStatus === "pending" || (!recommendations && (loading || !error));
  const refreshing = recStatus === "refreshing";
  const elapsed = startedAt ? Math.max(0, Math.floor((now - startedAt) / 1000)) : 0;
  const warnings = Array.from(new Set([...(recommendations?.warnings ?? []), ...(network?.warnings ?? [])]));
  const selectedGroup = recommendations?.groups?.find(group => group.key === category);
  const items = category === "all" ? recommendations?.items ?? [] : selectedGroup?.items ?? [];
  const categoryIds = new Set(items.map(item => item.id));
  const graphEdges = network?.edges.filter(edge => category === "all" || (edge.category === category && (categoryIds.has(edge.source) || categoryIds.has(edge.target)))) ?? [];
  const connected = new Set(graphEdges.flatMap(edge => [edge.source, edge.target]));
  const filteredNetwork = network ? { ...network, edges: graphEdges, nodes: network.nodes.filter(node => node.center || connected.has(node.id)) } : null;
  const networkWaiting = !network || network.status === "pending";
  const reload = () => setRequest(r => ({ seq: r.seq + 1, refresh: false }));
  const refresh = () => setRequest(r => ({ seq: r.seq + 1, refresh: true, baseline: recommendations?.computed_at ?? "" }));
  const retry = refresh;

  return <>
    <PaperContext id={id} from={from} />
    <main className="page page-wide recommend-page">
      <header className="page-head">
        <div>
          <h1 className="page-title">论文相似度搜索</h1>
          <p className="page-sub">{recommendations ? <>起点：<Link to={paperLocation(id, from)}>{recommendations.paper_title}</Link></> : loading || !error ? "正在读取起点论文…" : "暂时无法加载推荐"}</p>
        </div>
        <div className="page-actions"><Button icon={<ReloadOutlined />} loading={loading} disabled={loading} onClick={refresh}>重新计算</Button></div>
      </header>
      {error ? <Alert type="error" showIcon message={error} action={<Button size="small" onClick={retry}>重试</Button>} /> : null}
      {warnings.map(warning => <Alert key={warning} type="warning" showIcon message={warning} />)}
      <p className="muted">从 arXiv 与 Semantic Scholar 获取候选，每类独立保留最多 24 篇，再分别排序。结果由后台计算，只保存推荐结果和依据，本次候选向量用后释放。</p>
      {waiting ? (
        <div className="recommend-layout">
          <section className="recommend-list" aria-busy="true">
            <RecommendProgress elapsed={elapsed} />
          </section>
          <section className="panel network-panel" aria-labelledby="network-title-waiting">
            <h2 id="network-title-waiting">关系网络</h2>
            <NetworkLegend />
            <div className="rec-network-wait" role="status"><LoadingOutlined spin aria-hidden /><span>正在构建关系网络</span></div>
            <p className="muted small-print">推荐生成后会在这里显示引用、主题与关键词关系，可拖动和缩放。</p>
          </section>
        </div>
      ) : recommendations ? (
        <>
          {refreshing ? <p className="rec-update-bar" role="status"><LoadingOutlined spin aria-hidden /><span>正在后台更新推荐结果，当前展示上一次的计算结果。</span></p> : null}
          <Tabs activeKey={category} onChange={setCategory} items={[
            { key: "all", label: "综合推荐" },
            ...([ ["citation", "引用关联"], ["semantic", "主题相似"], ["keyword", "关键词关联"] ] as const).map(([key, label]) => {
              const group = recommendations.groups?.find(g => g.key === key);
              return { key, label: `${label}${group ? ` (${group.items.length})` : ""}` };
            }),
          ]} />
          {selectedGroup ? <p className="muted">该通道召回 {selectedGroup.recall_count} 篇，合并候选中符合本类条件 {selectedGroup.matched_count} 篇，展示 {selectedGroup.items.length} 篇{selectedGroup.status !== "completed" ? "，本类数据暂不完整" : ""}。同一论文可属于多类；引用扩展为抽样，主题分数仅描述本次候选。</p> : null}
          <div className="recommend-layout">
            <section className="recommend-list" aria-label="推荐列表" aria-busy={loading}>
              <details className="explain">
                <summary>推荐分数如何计算</summary>
                <p>{recommendations.formula}</p>
                <p>{recommendations.note}</p>
                {recommendations.search_plan?.semantic?.length ? <p>主题检索：{recommendations.search_plan.semantic.join(" / ")}；关键词检索：{(recommendations.search_plan.keyword ?? []).join(" / ")}</p> : null}
                {recommendations.source_status?.map((source, index) => <p className="muted" key={index}>{source.source}，{source.query ?? "引用查询"}：{source.status === "completed" ? `${source.count} 篇` : source.message || "暂不可用"}</p>)}
                {recommendations.computed_at ? <p className="muted">算法 {recommendations.algorithm_version}，计算于 {new Date(recommendations.computed_at).toLocaleString("zh-CN")}。结果会保存以便再次查看，推荐论文不会自动进入文献库。</p> : null}
              </details>
              {!items.length ? <Empty description={selectedGroup?.status === "unavailable" ? "本类数据暂不可用，可查看其他关系类型" : "本次候选中没有符合该类别的论文"} /> : null}
              <ol className="recommend-items">{items.map(item => <RecommendCard key={item.id} item={item} from={current} />)}</ol>
            </section>
            <section className="panel network-panel" aria-labelledby="network-title">
              <h2 id="network-title">关系网络</h2>
              <NetworkLegend />
              {networkError ? <Alert type="error" showIcon message={networkError} action={<Button size="small" onClick={reload}>重试</Button>} /> : null}
              {networkWaiting && loading ? <div className="rec-network-wait" role="status"><LoadingOutlined spin aria-hidden /><span>正在构建关系网络</span></div> : null}
              {!networkWaiting && filteredNetwork && filteredNetwork.nodes.length > 1 ? <RelationGraph data={filteredNetwork} onOpen={openPaper} /> : null}
              {!networkWaiting && filteredNetwork && filteredNetwork.nodes.length <= 1 ? <p className="muted">当前类别暂无可连接的候选。</p> : null}
              <p className="muted small-print">点击节点查看详情或加入文献库，可拖动和缩放画布。</p>
            </section>
          </div>
        </>
      ) : (
        <section className="panel rec-progress">
          <h2>暂时无法加载推荐</h2>
          <p>{error || "请稍后重试。"}</p>
          <div><Button type="primary" icon={<ReloadOutlined />} onClick={retry}>重试</Button></div>
        </section>
      )}
    </main>
  </>;
}
