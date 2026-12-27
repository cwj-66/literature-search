import { pageTitle } from "../presentation";
import { useEffect, useState } from "react";
import { Alert, Button, Empty, Input, Pagination, Popconfirm, Skeleton } from "antd";
import { DeleteOutlined, PlusOutlined, SearchOutlined } from "@ant-design/icons";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { deletePaper, fetchLibrary } from "../api";
import { AnalysisBadge, AnalysisGlance, useAnalysisStates } from "../components/AnalysisBadge";
import { ImportPanel } from "../components/ImportPaper";
import { PaperBrowser } from "../components/PaperBrowser";
import { projects } from "../projects";
import type { LibraryResponse, Paper } from "../types";
import { paperKey } from "../types";
import { graphLocation, paperLocation } from "../workspace";

export default function LibraryPage() {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const here = location.pathname + location.search;
  const requested = Number(params.get("page"));
  const page = Number.isInteger(requested) && requested >= 1 && requested <= 1000000 ? requested : 1;
  const importOpen = params.get("import") === "1";
  const patch = (values: Record<string, string | null>) => setParams(current => {
    const next = new URLSearchParams(current);
    for (const [key, value] of Object.entries(values)) { if (value) next.set(key, value); else next.delete(key); }
    return next;
  });
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [data, setData] = useState<LibraryResponse | null>(null);
  const [filter, setFilter] = useState("");
  const [deleting, setDeleting] = useState("");
  const [actionError, setActionError] = useState("");
  const ids = data?.papers.map(paperKey) ?? [];
  const states = useAnalysisStates(ids);
  useEffect(() => { document.title = pageTitle("文献库 - 文献检索"); }, []);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError("");
    fetchLibrary(page, controller.signal).then(result => {
      if (!controller.signal.aborted) setData(result);
    }).catch((err: Error) => {
      if (!controller.signal.aborted) setError(err.message || "文献库加载失败");
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [page, retry]);
  const needle = filter.trim().toLocaleLowerCase();
  const visible = data?.papers.filter(paper => !needle || [paper.title, ...paper.authors, paper.year, paper.venue].filter(Boolean).join(" ").toLocaleLowerCase().includes(needle)) ?? [];
  const empty = data && !data.total;

  async function removePaper(paper: Paper) {
    const key = paperKey(paper);
    if (deleting) return;
    setDeleting(key);
    setActionError("");
    try {
      await deletePaper(key);
      projects.removePaperEverywhere(key);
      const remaining = (data?.papers ?? []).filter(item => paperKey(item) !== key);
      if (!remaining.length && page > 1) {
        patch({ page: page === 2 ? null : String(page - 1) });
      } else {
        setData(current => current ? {
          ...current,
          papers: current.papers.filter(item => paperKey(item) !== key),
          total: Math.max(0, current.total - 1),
        } : current);
        setRetry(value => value + 1);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "删除论文失败");
    } finally {
      setDeleting("");
    }
  }

  return <main className="desk">
    <header className="desk-bar">
      <h1>文献库</h1>
      {data ? <span className="desk-count" title="包括全部工作区及未分组的论文，按导入时间排列">{needle ? `本页匹配 ${visible.length} / ${data.papers.length} 篇` : `${data.total.toLocaleString("zh-CN")} 篇`}</span> : null}
      <div className="desk-tools">
        {data?.papers.length ? <Input allowClear prefix={<SearchOutlined aria-hidden />} value={filter} onChange={event => setFilter(event.target.value)} aria-label="筛选本页论文" placeholder="筛选本页标题、作者或年份" /> : null}
        <Link to={graphLocation(here)} className="desk-link">集合图谱</Link>
        <Button type={empty ? "primary" : "default"} icon={<PlusOutlined />} aria-expanded={importOpen || Boolean(empty)} onClick={() => patch({ import: importOpen ? null : "1" })}>导入论文</Button>
      </div>
    </header>
    {importOpen || empty ? <div className="panel import-wrap"><ImportPanel autoFocus={importOpen} onImported={() => { patch({ page: null }); setRetry(v => v + 1); }} /></div> : null}
    {actionError ? <Alert type="error" showIcon closable message={actionError} onClose={() => setActionError("")} /> : null}
    {error ? <Alert type="error" showIcon message={error} action={<Button size="small" onClick={() => setRetry(v => v + 1)}>重试</Button>} /> : null}
    {loading && !data ? <div className="row-skeletons">{[0, 1, 2, 3].map(i => <Skeleton key={i} active title={{ width: "60%" }} paragraph={{ rows: 1 }} />)}</div> : null}
    {empty ? <Empty description={<>文献库为空。<Link to="/search">检索论文</Link>后点“加入文献库”，或用上方输入框导入。</>} /> : null}
    {data && data.papers.length ? <PaperBrowser label="文献列表" busy={loading}
      citations={false}
      reading="pdf"
      entries={visible.map(paper => ({ key: paperKey(paper), paper, href: paperLocation(paperKey(paper), here) }))}
      status={{ label: "分析", cell: ({ key }) => <AnalysisBadge state={states[key]} /> }}
      about={({ key }) => <AnalysisGlance state={states[key]} />}
      quick={({ key, paper }) => <Popconfirm
        title="从文献库删除这篇论文？"
        description="会从所有工作区中移除，相关分析与本地笔记也会删除，且不可恢复。"
        okText="删除" cancelText="取消" okButtonProps={{ danger: true }}
        onConfirm={() => removePaper(paper)}
      >
        <Button type="text" size="small" danger className="library-delete" icon={<DeleteOutlined />}
          aria-label={`删除：${paper.title}`} title="删除论文" loading={deleting === key} disabled={Boolean(deleting) && deleting !== key} />
      </Popconfirm>}
      empty={<Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="本页没有匹配论文"><Button onClick={() => setFilter("")}>清除筛选</Button></Empty>}
      footer={data.total > 20 ? <Pagination size="small" current={page} pageSize={20} total={data.total} showSizeChanger={false} onChange={value => { setFilter(""); patch({ page: value === 1 ? null : String(value) }); }} /> : null} /> : null}
  </main>;
}
