import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Button, Select } from "antd";
import { glassMenuProps } from "../glass/Glass";
import { CloseOutlined } from "@ant-design/icons";
import { Link } from "react-router-dom";
import {
  buildSpaceGraph,
  citationPairs,
  edgeMainPaperId,
  type SpaceEdge,
  type SpaceNode,
} from "../relationGraph";
import { CATEGORY_ORDER, metricText, type RelationCategory } from "../relationLayout";
import type { RecommendationItem, RelateResponse } from "../types";
import { paperLocation, workspacePaperPath } from "../workspace";
import { Atlas } from "./Atlas";
const META: Record<RelationCategory, { name: string; color: string; dash: number[] }> = {
  citation: { name: "引用关联", color: "#365da9", dash: [] },
  semantic: { name: "主题相似", color: "#098477", dash: [7, 5] },
  keyword: { name: "关键词关联", color: "#bc7817", dash: [2, 5] },
};
// The legend and the canvas share the same ink and dash patterns.
const linesByRelation = {
  cites: { ...META.citation, width: 2.5 },
  indirect: { ...META.citation, dash: [8, 4, 2, 4], width: 2 },
  similar: { ...META.semantic, width: 2.1 },
  keyword: { ...META.keyword, width: 2.3 },
};
export function RelationBoard({
  data,
  workspaceId,
  from,
  busy,
  preparing,
  saving,
  error,
  libraryIds,
  onSave,
  onRemove,
}: {
  data: RelateResponse;
  workspaceId: string;
  from: string;
  busy: boolean;
  saving: boolean;
  error: string;
  preparing: boolean;
  libraryIds: string[];
  onSave: (item: RecommendationItem) => Promise<void>;
  onRemove: (id: string) => void;
}) {
  const graph = useMemo(() => buildSpaceGraph(data), [data]);
  const [active, setActive] = useState<string | null>(null);
  const [activeEdge, setActiveEdge] = useState<string | null>(null);
  const selectNode = (id: string | null) => {
    setActiveEdge(null);
    setActive(id);
  };
  const [categories, setCategories] = useState<RelationCategory[]>([...CATEGORY_ORDER]);
  const boardRef = useRef<HTMLDivElement>(null);
  const [year, setYear] = useState("");
  const years = [...new Set(graph.nodes.flatMap((n) => (n.year ? [n.year] : [])))].sort((a, b) => b - a);
  const matches = new Set(
    graph.nodes.filter((n) => n.center || !year || String(n.year) === year).map((n) => n.id),
  );
  const visibleEdges = graph.edges.filter(
    (e) => categories.includes(e.category) && matches.has(e.source) && matches.has(e.target),
  );
  const visibleIds = new Set([
    ...graph.nodes.filter((n) => n.center).map((n) => n.id),
    ...visibleEdges.flatMap((e) => [e.source, e.target]),
  ]);
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const colorOf = (n: SpaceNode) =>
    n.center
      ? "#1f4a52"
      : META[n.categories[0] ?? "semantic"].color;
  const panel = graph.nodes.find((n) => n.id === active && visibleIds.has(n.id)) ?? null;
  const lastPanel = useRef<SpaceNode | null>(null);
  const [leaving, setLeaving] = useState<SpaceNode | null>(null);
  useEffect(() => {
    if (panel) {
      lastPanel.current = panel;
      setLeaving(null);
      return;
    }
    const last = lastPanel.current;
    if (!last) return;
    lastPanel.current = null;
    setLeaving(last);
    const timer = window.setTimeout(() => setLeaving(null), 220);
    return () => window.clearTimeout(timer);
  }, [panel?.id]);
  const shown = panel ?? leaving;
  const paperLabel = (id: string) => {
    const node = byId.get(id);
    return `${node?.center ? `主论文 ${data.centers.indexOf(node.center) + 1}` : "关联论文"}《${node?.title ?? id}》`;
  };
  const citationDescription = (edge: SpaceEdge) => {
    const pairs = citationPairs(edge);
    return pairs.length
      ? pairs.map(([source, target]) => `${paperLabel(source)} 引用 ${paperLabel(target)}`).join("；")
      : `${paperLabel(edge.source)} 与 ${paperLabel(edge.target)} 存在间接引用关联，未确认直接引用方向。`;
  };

  const renderPanel = (node: SpaceNode) => {
    const saved = [node.id, ...(node.item?.aliases ?? [])].some((id) => libraryIds.includes(id));
    const relations = visibleEdges.filter((e) => e.source === node.id || e.target === node.id);
    const kind = node.center
      ? `主论文 ${data.centers.indexOf(node.center) + 1}`
      : node.owners.length > 1
        ? `${node.owners.length} 篇主论文共享`
        : META[relations[0]?.category ?? "semantic"].name;
    return (
      <div className="space-panel-body" key={node.id}>
        <span className="space-panel-kind" style={{ "--node-color": colorOf(node) } as CSSProperties}>
          <i />
          {kind}
        </span>
        <h2>{node.title}</h2>
        <p className="space-panel-meta">
          {node.year ?? "年份未知"}，
          {(node.center?.authors ?? node.item?.authors ?? []).slice(0, 3).join("，") || "作者未知"}
        </p>
        {activeEdge && relations.some((edge) => edge.id === activeEdge) ? (
          <div className="space-selected-relation" role="status">
            <strong>所选连线，{META[relations.find((edge) => edge.id === activeEdge)!.category].name}</strong>
            <p>
              {(() => {
                const edge = relations.find((edge) => edge.id === activeEdge)!;
                return edge.category === "citation"
                  ? citationDescription(edge)
                  : `${paperLabel(edge.source)} 与 ${paperLabel(edge.target)}：${metricText(edge.item, edge.category)}`;
              })()}
            </p>
          </div>
        ) : null}
        {!node.center && node.item ? (
          <div className="space-actions">
            <Button
              type="primary"
              loading={saving}
              disabled={busy || saved}
              onClick={() => void onSave(node.item!)}
            >
              {saved ? "已在文献库" : "加入文献库"}
            </Button>
          </div>
        ) : (
          <Button className="space-collapse" onClick={() => onRemove(node.id)} disabled={busy || saving}>
            收起这篇主论文
          </Button>
        )}
        {error ? (
          <p className="space-action-error" role="alert">
            {error}
          </p>
        ) : null}
        {relations.length ? (
          <>
            <h3>关联依据</h3>
            <div className="space-evidence">
              {relations.map((edge) => {
                const otherId = edge.source === node.id ? edge.target : edge.source;
                const meta = META[edge.category];
                return (
                  <div key={edge.id}>
                    <span className="space-evidence-kind" style={{ color: meta.color }}>
                      <svg width="18" height="6" aria-hidden="true">
                        <line
                          x1="1"
                          y1="3"
                          x2="17"
                          y2="3"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeDasharray={meta.dash.join(" ") || undefined}
                        />
                      </svg>
                      {meta.name}
                      {edge.category === "citation"
                        ? citationPairs(edge).length
                          ? "，直接引用"
                          : "，间接关联"
                        : `，${metricText(edge.item, edge.category)}`}
                    </span>
                    {edge.category === "citation" ? (
                      <p className="space-citation-direction">{citationDescription(edge)}</p>
                    ) : null}
                    <button onClick={() => selectNode(otherId)}>
                      查看
                      {byId.get(otherId)?.center
                        ? `主论文 ${data.centers.indexOf(byId.get(otherId)!.center!) + 1}`
                        : "关联论文"}
                      ：{byId.get(otherId)?.title}
                    </button>
                    {edge.item.reasons
                      .filter((r) => edge.category !== "citation" && r.type === edge.category)
                      .map((r) => (
                        <p key={r.type + r.text}>{r.text}</p>
                      ))}
                    {edge.category === "citation" ? (
                      <p>
                        {citationPairs(edge).length
                          ? "依据：Semantic Scholar 引用记录。箭头指向被引用的论文。"
                          : "间接关联不显示方向箭头。"}
                      </p>
                    ) : null}
                    {edge.category === "citation"
                      ? edge.item.reasons
                          .filter((r) => ["bibliographic_coupling", "co_citation"].includes(r.type))
                          .map((r) => (
                            <p key={r.type + r.text}>
                              {r.text
                                .replaceAll("当前论文", paperLabel(edge.source))
                                .replaceAll("该论文", paperLabel(edge.target))}
                            </p>
                          ))
                      : null}
                  </div>
                );
              })}
            </div>
          </>
        ) : null}
        {node.item?.abstract ? (
          <>
            <h3>摘要</h3>
            <p className="space-abstract">{node.item.abstract}</p>
          </>
        ) : null}
        <div className="space-panel-links">
          <Link
            to={
              node.center
                ? workspacePaperPath(workspaceId, node.center.local_id ?? node.id, from)
                : paperLocation(node.item!.id, from)
            }
          >
            查看论文详情
          </Link>
          {node.item?.url ? (
            <a href={node.item.url} target="_blank" rel="noreferrer">
              原文链接
            </a>
          ) : null}
        </div>
      </div>
    );
  };

  const lines = visibleEdges.flatMap((e) => {
    const pairs = citationPairs(e);
    if (pairs.length)
      return pairs.map(([source, target]) => ({ id: e.id, source, target, relation: "cites" }));
    return [
      {
        id: e.id,
        source: e.source,
        target: e.target,
        relation: e.category === "semantic" ? "similar" : e.category === "citation" ? "indirect" : "keyword",
      },
    ];
  });
  return (
    <section className={`space-board${shown ? " has-panel" : ""}`} ref={boardRef} aria-label="论文空间关系网">
      <Atlas
        points={graph.nodes
          .filter((n) => visibleIds.has(n.id))
          .map((n) => ({
            id: n.id,
            label: n.title,
            year: n.year,
            kind: "paper",
            color: colorOf(n),
            center: !!n.center,
            ordinal: n.center ? data.centers.indexOf(n.center) + 1 : undefined,
          }))}
        lines={lines}
        lineStyles={linesByRelation}
        selected={active || ""}
        onSelect={selectNode}
        onClear={() => selectNode(null)}
        onLine={(id) => {
          const edge = visibleEdges.find((e) => e.id === id);
          if (edge) {
            setActiveEdge(id);
            setActive(edgeMainPaperId(edge, graph.nodes));
          }
        }}
        onFullscreen={() => {
          if (document.fullscreenElement) void document.exitFullscreen();
          else void boardRef.current?.requestFullscreen();
        }}
      />
      <div className="space-legend" aria-label="筛选关系类型">
        <Select
          {...glassMenuProps}
          aria-label="关联论文年份"
          value={year}
          getPopupContainer={node => node.parentElement!}
          options={[{ value: "", label: "全部年份" }, ...years.map(y => ({ value: String(y), label: String(y) }))]}
          onChange={value => { selectNode(null); setYear(value); }}
        />
        {CATEGORY_ORDER.map((key) => (
          <button
            key={key}
            aria-pressed={categories.includes(key)}
            title={`${categories.includes(key) ? "隐藏" : "显示"}${META[key].name}${key === "citation" ? "。箭头指向被引用的论文，点划线表示间接引用" : ""}`}
            onClick={() => {
              selectNode(null);
              setCategories((current) =>
                current.includes(key) ? current.filter((c) => c !== key) : [...current, key],
              );
            }}
          >
            <svg width="22" height="8" aria-hidden="true">
              <line
                x1="1"
                y1="4"
                x2="21"
                y2="4"
                stroke={META[key].color}
                strokeWidth="2"
                strokeLinecap="round"
                strokeDasharray={META[key].dash.join(" ") || undefined}
              />
            </svg>
            {META[key].name}
          </button>
        ))}
        {busy || preparing ? <span className="space-loading" role="status">{preparing ? "后台正在准备关联" : "正在读取关系"}</span> : null}
      </div>
      {shown ? (
        <aside
          className={`space-panel${panel ? "" : " is-leaving"}`}
          aria-label="论文关系详情"
          aria-hidden={panel ? undefined : true}
        >
          <button className="space-panel-close" aria-label="关闭详情" onClick={() => selectNode(null)}>
            <CloseOutlined />
          </button>
          {renderPanel(shown)}
        </aside>
      ) : null}
    </section>
  );
}
