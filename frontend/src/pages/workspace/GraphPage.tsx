import { pageTitle } from "../../presentation";
import { useEffect, useMemo } from "react";
import { Alert, Button, Skeleton } from "antd";
import { GraphEmpty } from "../../components/EmptyState";
import { KnowledgeExplorer } from "../../components/KnowledgeExplorer";
import { useKnowledgeGraph, withWorkspaceMetadata } from "../../useKnowledgeGraph";
import { MissingWorkspace, useWorkspaceProject } from "./shared";

export default function GraphPage() {
  const { id, project } = useWorkspaceProject();
  const references = Object.entries(project?.papers ?? {}).flatMap(([key, item]) => [key, item.paper.id]);
  const { data: raw, error, refresh } = useKnowledgeGraph(references, id);
  const data = useMemo(() => raw && project ? withWorkspaceMetadata(raw, project) : null, [raw, project]);
  useEffect(() => { document.title = pageTitle(project ? `${project.name} - 知识图谱` : "工作区"); }, [project]);
  if (!project) return <MissingWorkspace />;
  const count = Object.keys(project.papers).length;
  return <main className="ws-page kg-page">
    <h1 className="sr-only">知识图谱</h1>
    {!count ? <GraphEmpty workspaceId={id} /> : <>
      {error ? <Alert type="error" showIcon message={error} action={<Button size="small" onClick={refresh}>重试</Button>} /> : null}
      {!raw && !error ? <Skeleton active paragraph={{ rows: 8 }} /> : null}
      {data ? <KnowledgeExplorer key={id} data={data} scope={`workspace-${id}`} project={project} references={references} onRefresh={refresh} /> : null}
    </>}
  </main>;
}
