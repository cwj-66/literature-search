import { pageTitle } from "../../presentation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Alert, Button, Select } from "antd";
import {
  ArrowLeftOutlined, CheckCircleOutlined, ClockCircleOutlined, ExportOutlined, ReadOutlined,
  ReloadOutlined, StarOutlined, UnorderedListOutlined,
} from "@ant-design/icons";
import { glassMenuProps } from "../../glass/Glass";
import { Link, useLocation, useParams, useSearchParams } from "react-router-dom";
import { fetchPaper, startAnalysis } from "../../api";
import { useAnalysisPolling } from "../../useAnalysisPolling";
import { Abstract, ExternalLinks, formatAuthors, placeLabel } from "../../components/PaperRow";
import { AnalysisProgress } from "../../components/AnalysisProgress";
import { projects } from "../../projects";
import type { AnalysisClaim, AnalysisResult, AnalysisState, ClaimKind, Paper } from "../../types";
import { ccfLabel } from "../../types";
import { safeReturn } from "../../workspace";
import { MissingWorkspace, useWorkspaceProject } from "./shared";

const ACTIVE = new Set(["pending", "preparing", "analyzing"]);
const GROUPS: { no: string; title: string; kinds: ClaimKind[] }[] = [
  { no: "02", title: "研究内容", kinds: ["research_problem", "main_content"] },
  { no: "03", title: "技术方案", kinds: ["technical_method", "method_step"] },
  { no: "04", title: "创新点与主要贡献", kinds: ["innovation"] },
  { no: "05", title: "实验结果与局限性", kinds: ["evaluation", "limitation"] },
];
const CHAPTERS = [{ no: "01", title: "一句话摘要" }, ...GROUPS];

function claimsOf(result: AnalysisResult | null, kinds: ClaimKind[]) {
  return result?.claims?.filter(claim => kinds.includes(claim.kind) && claim.status === "supported" && claim.text && claim.text !== "论文未明确说明") ?? [];
}

function sourceLabel(claims: AnalysisClaim[]) {
  const names = [...new Set(claims.flatMap(claim => claim.evidence.map(item => item.paragraph_id)).slice(0, 3))];
  return names.length ? `段落 ${names.join("、")}` : "分析结论";
}

function sectionText(result: AnalysisResult | null, kinds: ClaimKind[], legacy: string[]) {
  const claims = claimsOf(result, kinds);
  if (claims.length) return claims.map(claim => claim.text).join("\n");
  return legacy.filter(item => item && item !== "论文未明确说明").join("\n");
}

type ReadingTab = "analysis" | "source";
type Bookmark = { tab: ReadingTab; chapter: string; open: string; analysis: number; source: number; offset?: number };
// A fresh visit starts at the beginning. Browser Back reuses the original history entry.
const bookmarks = new Map<string, Bookmark>();

function useReadingPosition(ready: boolean) {
  const location = useLocation();
  const entry = location.key + location.pathname;
  const bookmark = useRef<Bookmark>(bookmarks.get(entry) ?? {
    tab: "analysis", chapter: "01", open: "", analysis: 0, source: 0,
  });
  const [tab, setTab] = useState(bookmark.current.tab);
  const [chapter, setChapter] = useState(bookmark.current.chapter);
  const [open, setOpen] = useState(bookmark.current.open);
  const reader = useRef<HTMLElement>(null);
  const articles = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    bookmark.current.open = open;
    bookmark.current.tab = tab;
    bookmarks.delete(entry);
    bookmarks.set(entry, bookmark.current);
    if (bookmarks.size > 100) bookmarks.delete(bookmarks.keys().next().value!);
  }, [entry, open, tab]);

  // The desktop reader scrolls independently. Small screens use the document.
  function viewport() {
    const node = reader.current!;
    const page = getComputedStyle(node).overflowY === "visible";
    return {
      view: page ? document.documentElement : node,
      y: page ? 0 : node.getBoundingClientRect().top + node.clientTop,
      toolbar: node.querySelector<HTMLElement>(".read-toolbar")?.offsetHeight ?? 0,
    };
  }

  function remember(no?: string) {
    const saved = bookmark.current;
    const { view, y, toolbar } = viewport();
    const top = view.scrollTop;
    if (tab === "source") { saved.source = top; return; }
    if (!articles.current || (!no && top === saved.analysis)) return;
    const bottom = top + view.clientHeight >= view.scrollHeight - 1;
    const line = y + toolbar + 24;
    const cards = Array.from(articles.current.querySelectorAll("article"));
    const active = cards.reverse().find(card => no ? card.dataset.chapter === no : bottom || card.getBoundingClientRect().top <= line);
    saved.analysis = top;
    saved.chapter = active?.dataset.chapter ?? "01";
    saved.offset = active ? active.getBoundingClientRect().top - y : undefined;
    setChapter(saved.chapter);
  }

  useLayoutEffect(() => {
    const node = reader.current;
    if (!node || !ready) return;
    const saved = bookmark.current;
    const { view, y } = viewport();
    const card = articles.current?.querySelector<HTMLElement>(`#chapter-${saved.chapter}`);
    let top = saved[tab];
    if (card && top && saved.offset !== undefined) {
      top = view.scrollTop + card.getBoundingClientRect().top - y - saved.offset;
    }
    view.scrollTo({ top, behavior: "instant" });
    saved[tab] = view.scrollTop;
    const follow = () => remember();
    node.addEventListener("scroll", follow);
    window.addEventListener("scroll", follow);
    return () => {
      node.removeEventListener("scroll", follow);
      window.removeEventListener("scroll", follow);
    };
  }, [tab, ready]);

  function jumpTo(no: string) {
    const target = articles.current?.querySelector<HTMLElement>(`#chapter-${no}`);
    if (!target) return;
    target.focus({ preventScroll: true });
    const { view, y, toolbar } = viewport();
    view.scrollTo({ top: view.scrollTop + target.getBoundingClientRect().top - y - toolbar, behavior: "instant" });
    remember(no);
  }
  return { reader, articles, tab, setTab, open, setOpen, chapter, jumpTo };
}

export default function PaperReadPage() {
  const { paperKey: key = "" } = useParams();
  const { id, project } = useWorkspaceProject();
  const [params] = useSearchParams();
  const workspace = `/w/${id}`;
  const parent = `${workspace}/library`;
  const requestedBack = safeReturn(params.get("from"), parent);
  const backPath = requestedBack.split(/[?#]/, 1)[0];
  const allowed = [workspace, parent, `${workspace}/home`, `${workspace}/fields`, `${workspace}/compare`,
    `${workspace}/compare/table`, `${workspace}/studio`, `${workspace}/graph`, "/graph"];
  const valid = allowed.includes(backPath);
  const back = valid ? requestedBack : parent;
  const backLabel = !valid || backPath === parent ? "返回文献库" : "返回上一级";
  const stored = project?.papers[key];
  const [paper, setPaper] = useState<Paper | null>(stored?.paper ?? null);
  const [state, setState] = useState<AnalysisState | null>(null);
  const [starting, setStarting] = useState(false);
  const [actionError, setActionError] = useState("");
  const [repoll, setRepoll] = useState(false);
  const connectionError = useAnalysisPolling(key, repoll, setState);
  const { reader, articles, tab, setTab, open, setOpen, chapter, jumpTo } = useReadingPosition(state !== null || !!connectionError);

  useEffect(() => { document.title = pageTitle(paper ? `${paper.title} - 论文详情` : "论文详情"); }, [paper]);
  useEffect(() => { if (stored) { projects.select(id); projects.open(stored.paper); } }, [id, key]);
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    fetchPaper(key, controller.signal).then(setPaper).catch(() => undefined);
    return () => controller.abort();
  }, [key]);

  if (!project) return <MissingWorkspace />;
  if (!stored || !paper) return <main className="page page-medium"><h1 className="page-title">这篇论文不在当前工作区</h1><Link to={`/w/${id}/library`}>返回文献库</Link></main>;

  const result = state?.result ?? null;
  const running = Boolean(state?.task && ACTIVE.has(state.task.status));
  const summary = claimsOf(result, ["summary"]).map(claim => claim.text).join("") || (result?.summary && result.summary !== "论文未明确说明" ? result.summary : "");
  const legacy: Record<string, string[]> = {
    "02": [result?.research_problem ?? "", result?.main_content ?? ""],
    "03": [result?.technical_method ?? ""],
    "04": result?.innovations ?? [],
    "05": [result?.experimental_results ?? "", result?.limitations ?? ""],
  };

  function exportAnalysis() {
    const lines = [`# ${paper!.title}`, "", summary && `> ${summary}`, ""];
    for (const group of GROUPS) lines.push(`## ${group.no} ${group.title}`, "", sectionText(result, group.kinds, legacy[group.no]) || "未分析", "");
    const blob = new Blob([lines.filter(line => line !== undefined).join("\n")], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url; anchor.download = `${paper!.title.slice(0, 40)}.md`; anchor.click();
    URL.revokeObjectURL(url);
  }
  const busy = running;
  async function runAnalysis(reanalyze: boolean) {
    setStarting(true);
    setActionError("");
    try {
      setState(await startAnalysis(key, reanalyze));
      setRepoll(value => !value);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "分析启动失败，请重试");
    } finally {
      setStarting(false);
    }
  }
  const keywords = claimsOf(result, ["keyword"]).map(claim => claim.text);
  const tags = [...new Set([ccfLabel(paper), ...(keywords.length ? keywords : result?.keywords ?? [])])]
    .filter((item): item is string => Boolean(item) && item !== "论文未明确说明").slice(0, 8);
  const facts = [paper.year ? String(paper.year) : "年份未知", placeLabel(paper), paper.citation_count != null ? `被引 ${paper.citation_count.toLocaleString("zh-CN")}` : null, paper.doi ? `DOI ${paper.doi}` : null].filter(Boolean);
  const pill = (text: string) => busy
    ? <span className="read-pill is-blue">分析中</span>
    : text ? <span className="read-pill is-green">已分析</span>
    : <span className="read-pill"><ClockCircleOutlined aria-hidden />{result ? "未说明" : "尚未分析"}</span>;

  const status = state?.task?.status ?? (state ? result ? "success" : "idle" : "loading");
  const complete = status === "success" && !starting;

  return <div className="read-page">
    <main className="read-main" ref={reader}>
      <div className="read-navigation">
        <Link className="back-link" to={back}><ArrowLeftOutlined aria-hidden />{backLabel}</Link>
        <div className="read-actions">
          {complete && <span className="read-complete" role="status"><CheckCircleOutlined aria-hidden />分析完成</span>}
          <Button icon={<ExportOutlined />} disabled={!result} onClick={exportAnalysis}>导出分析</Button>
          {result || state?.task?.status === "failed"
            ? <Button icon={<ReloadOutlined />} disabled={running} loading={starting}
                onClick={() => void runAnalysis(Boolean(result))}>{state?.task?.status === "failed" && !result ? "重试分析" : "重新分析"}</Button>
            : <Button icon={<StarOutlined />} disabled={running} loading={starting} onClick={() => void runAnalysis(false)}>开始分析</Button>}
        </div>
      </div>
      <header className="read-hero">
        <h1>{paper.title}</h1>
        <div className="read-byline">
          <span>{formatAuthors(paper.authors, 6)}</span>
          <span className="paper-facts">{facts.map(item => <span key={item}>{item}</span>)}</span>
          <ExternalLinks paper={paper} />
          <span className={`read-pill ${result?.analysis_basis === "full_text" ? "is-green" : "is-amber"}`}>{result?.analysis_basis === "full_text" ? "全文可用" : result ? "仅摘要" : "未分析"}</span>
          {tags.map(item => <span key={item} className="read-tag">{item}</span>)}
        </div>
      </header>
      {!complete && status !== "failed" && status !== "idle" && <AnalysisProgress status={status} hasResult={Boolean(result)} starting={starting} />}
      {actionError ? <Alert type="error" showIcon message={actionError} /> : null}
      {connectionError ? <Alert type="warning" showIcon message={connectionError} /> : null}
      {state?.task?.status === "failed" ? <Alert type="error" showIcon message={`上次分析失败：${state.task.error || "原因未知"}${result ? "。之前保存的结果仍保留。" : "。可点右上角重试。"}`} /> : null}
      <div className="read-toolbar">
        <div className="read-tabs" role="tablist" aria-label="阅读视图">
          <button type="button" role="tab" aria-selected={tab === "analysis"} onClick={() => setTab("analysis")}><StarOutlined aria-hidden />AI 分析</button>
          <button type="button" role="tab" aria-selected={tab === "source"} onClick={() => setTab("source")}><ReadOutlined aria-hidden />原文阅读</button>
        </div>
        {tab === "analysis" && <Select<string> {...glassMenuProps} className="read-jump" aria-label="跳转章节"
          value={null} placeholder="章节" popupMatchSelectWidth={220} placement="bottomRight"
          options={CHAPTERS.map(({ no, title }) => ({ value: no, label: `${no}　${title}` }))}
          // Move focus once the listbox has returned it to the trigger.
          onChange={no => window.setTimeout(() => jumpTo(no), 0)} />}
      </div>
      {tab === "source" ? <section className="read-source">
        <p>{paper.abstract || "这篇论文没有可用摘要。"}</p>
        {paper.pdf_url ? <p><a href={paper.pdf_url} target="_blank" rel="noopener noreferrer">打开 PDF 原文</a></p> : <p className="muted">没有可打开的 PDF 链接。分析依据来自已获取的摘要或全文文本，不在这里嵌入原文页面。</p>}
      </section> : <div className="read-analysis">
        <aside className="read-side">
        <nav className="read-outline" aria-label="分析目录">
          <strong><UnorderedListOutlined aria-hidden />分析目录</strong>
          {CHAPTERS.map(({ no, title }) => <button key={no} type="button" aria-current={chapter === no ? "location" : undefined}
            aria-controls={`chapter-${no}`} onClick={() => jumpTo(no)}>
            <span>{no}</span>{title}
          </button>)}
        </nav>
        <section aria-label="论文摘要"><h2>摘要</h2><Abstract text={paper.abstract} lines={4} /></section>
        </aside>
        <div className="read-cards" ref={articles}>
          <article id="chapter-01" data-chapter="01" data-current={chapter === "01" || undefined} tabIndex={-1} className="read-card">
            <header>
              <h2><span>01</span>一句话摘要</h2>
              {pill(summary)}
            </header>
            {summary || busy ? <p className="read-card-text">{summary || "正在生成…"}</p> : null}
          </article>
          {GROUPS.map(group => {
            const claims = claimsOf(result, group.kinds);
            const text = sectionText(result, group.kinds, legacy[group.no]);
            const shown = open === group.no;
            return <article key={group.no} id={`chapter-${group.no}`} data-chapter={group.no} data-current={chapter === group.no || undefined} tabIndex={-1} className="read-card">
              <header>
                <h2><span>{group.no}</span>{group.title}</h2>
                {pill(text)}
              </header>
              {text || busy || result ? <>
                <p className="read-card-text">{text || (busy ? "正在生成…" : "材料中未明确说明")}</p>
                {text ? <p className="read-source-line">来源：{claims.length ? sourceLabel(claims) : "尚无原文依据"}
                  {claims.some(claim => claim.evidence.length) ? <button type="button" onClick={() => setOpen(shown ? "" : group.no)}>{shown ? "收起原文" : "查看原文"}</button> : null}
                </p> : null}
              </> : null}
              {shown ? <div className="read-quotes">{claims.flatMap(claim => claim.evidence).map((item, index) => <blockquote key={`${item.paragraph_id}-${index}`}>{item.quote}</blockquote>)}</div> : null}
            </article>;
          })}
        </div>
      </div>}
    </main>
  </div>;
}
