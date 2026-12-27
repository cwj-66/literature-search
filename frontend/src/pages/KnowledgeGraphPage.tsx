import { pageTitle } from "../presentation";
import { useEffect, useMemo } from "react";
import { Alert, Button, Skeleton } from "antd";
import { Link, useSearchParams } from "react-router-dom";
import { KnowledgeExplorer } from "../components/KnowledgeExplorer";
import { useProjects } from "../projects";
import { useKnowledgeGraph, withWorkspaceMetadata } from "../useKnowledgeGraph";
import { safeReturn } from "../workspace";

export default function KnowledgeGraphPage() {
  const { current: project } = useProjects();
  const [params] = useSearchParams();
  const inProject = (params.get("mode") === "project" || !params.has("mode")) && Boolean(project);
  const references = inProject ? Object.entries(project!.papers).flatMap(([key, item]) => [key, item.paper.id]) : undefined;
  const { data: raw, error, refresh } = useKnowledgeGraph(references, inProject ? project?.id : undefined);
  const data = useMemo(() => raw && inProject && project ? withWorkspaceMetadata(raw, project) : raw, [raw, inProject, project]);
  const from = safeReturn(params.get("from"), "/library");
  useEffect(() => { document.title = pageTitle("知识图谱 - 文献检索"); }, []);
  return <main className="page page-wide kg-page">
    <header className="page-head"><Link to={from} className="back-link">← 返回</Link><div><h1 className="page-title">知识图谱</h1><p className="muted">{inProject ? `工作区「${project!.name}」` : "本地文献库"}</p></div></header>
    {error ? <Alert type="error" showIcon message={error} action={<Button onClick={refresh}>重试</Button>} /> : null}
    {!data && !error ? <Skeleton active paragraph={{ rows: 8 }} /> : null}
    {data ? <>{!inProject && data.total_papers > data.nodes.filter(n => n.kind === "paper").length ? <p className="kg-inline-notice">文献库共 {data.total_papers} 篇，此处统计最近 2000 篇。进入具体工作区可按其论文范围探索。</p> : null}<KnowledgeExplorer key={inProject ? project?.id : "library"} data={data} scope={inProject ? `workspace-${project!.id}` : "library"} project={inProject ? project : undefined} references={references} onRefresh={refresh} /></> : null}
  </main>;
}
