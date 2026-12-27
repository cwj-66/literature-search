import { glassMenuProps } from "../glass/Glass";
import { LiquidSelector } from "../glass/LiquidSelector";
import { pageTitle } from "../presentation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Empty, InputNumber, Pagination, Select, Skeleton } from "antd";
import { ArrowDownOutlined } from "@ant-design/icons";
import { useLocation, useSearchParams } from "react-router-dom";
import { searchPapers } from "../api";
import { CollectButton } from "../components/CollectButton";
import { PaperBrowser } from "../components/PaperBrowser";
import { SearchBox } from "../components/SearchBox";
import { rememberSearch, searchQuery, showSearchFrame } from "../searchView";
import type { SearchResponse } from "../types";
import { paperLocation } from "../workspace";
import { SOURCE_LABEL } from "../types";

/** The last sheet of results, so that coming back shows papers at once instead of an empty page. */
const LAST_KEY = "last-search";
function lastSheet(key: string): SearchResponse | null {
  try {
    const value = JSON.parse(localStorage.getItem(LAST_KEY) || "null");
    return value?.key === key && Array.isArray(value.data?.papers) ? value.data : null;
  } catch { return null; }
}
function keepSheet(key: string, data: SearchResponse) {
  try {
    if (data.papers.length) localStorage.setItem(LAST_KEY, JSON.stringify({ key, data }));
    else if (lastSheet(key)) localStorage.removeItem(LAST_KEY);
  } catch { return; }
}

export default function SearchPage() {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const asked = params.get("q")?.trim() ?? "";
  const q = useMemo(() => searchQuery(asked), [asked]);
  const sourceParam = params.get("source");
  const source = sourceParam === "arxiv" || sourceParam === "semantic_scholar" ? sourceParam : "all";
  const sort = params.get("sort") === "date" ? "date" : "relevance";
  const year = (key: string) => {
    const n = Number(params.get(key));
    return Number.isInteger(n) && n >= 1900 && n <= 2100 ? String(n) : "";
  };
  const yearFrom = year("year_from");
  const yearTo = year("year_to");
  const invalidYears = Boolean(yearFrom && yearTo && Number(yearFrom) > Number(yearTo));
  const requested = Number(params.get("page"));
  const page = Number.isInteger(requested) && requested >= 1 && requested <= 1000000 ? requested : 1;
  const pageSize = params.get("page_size") === "20" ? 20 : 10;

  const [draft, setDraft] = useState(q);
  const [fromDraft, setFromDraft] = useState<number | null>(yearFrom ? Number(yearFrom) : null);
  const [toDraft, setToDraft] = useState<number | null>(yearTo ? Number(yearTo) : null);
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState<string[]>([]);
  const [error, setError] = useState("");
  // Keep the current sheet in place during a refinement, but never show it for another query.
  const sheetKey = JSON.stringify([q, page, pageSize, sort, source, yearFrom, yearTo]);
  const [sheet, setSheet] = useState<{ key: string; query: string; data: SearchResponse; fallback?: boolean } | null>(() => {
    const data = lastSheet(sheetKey);
    return data && { key: sheetKey, query: q, data };
  });
  const result = sheet?.query === q ? sheet.data : null;
  const stale = Boolean(result && sheet?.key !== sheetKey);
  const resultsPanel = useRef<HTMLElement>(null);
  const [retry, setRetry] = useState(0);
  const [retryLeft, setRetryLeft] = useState(0);
  const previousRetry = useRef(0);
  const inWorkspace = /^\/w\/[^/]+\//.test(location.pathname);
  const showCitations = !inWorkspace;
  const [citeSort, setCiteSort] = useState(false);


  const [sourceStatus, setSourceStatus] = useState<{ enabled: boolean; message: string; checking?: boolean }>({ enabled: false, message: "正在检查数据源状态", checking: true });
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/sources", { signal: controller.signal }).then(r => {
      if (!r.ok) throw new Error();
      return r.json();
    }).then(data => setSourceStatus(data.semantic_scholar)).catch(() => {
      if (!controller.signal.aborted) setSourceStatus({ enabled: false, message: "Semantic Scholar 状态暂不可确认，可先使用 arXiv" });
    });
    return () => controller.abort();
  }, []);
  useEffect(() => { document.title = pageTitle(`${q} · 论文搜索`); }, [q]);

  useEffect(() => { setDraft(q); }, [q]);
  useEffect(() => {
    setFromDraft(yearFrom ? Number(yearFrom) : null);
    setToDraft(yearTo ? Number(yearTo) : null);
  }, [yearFrom, yearTo]);

  useEffect(() => {
    if (retryLeft <= 0) return;
    const timer = window.setTimeout(() => setRetryLeft(value => Math.max(0, value - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [retryLeft]);

  useEffect(() => {
    setRetryLeft(0);
    if (invalidYears) {
      setSheet(null);
      setError("起始年份不能晚于结束年份");
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    const kept = lastSheet(sheetKey);
    let receivedProgress = Boolean(kept);
    if (kept) setSheet({ key: sheetKey, query: q, data: kept });
    const showResults = (data: SearchResponse) => {
      if (controller.signal.aborted) return;
      setPending(data.pending_sources ?? []);
      if (!showSearchFrame(data, Boolean(kept))) return;
      receivedProgress = true;
      setRetryLeft(Math.max(0, ...Object.values(data.source_retry_after ?? {})));
      if (kept && !data.papers.length && Object.keys(data.source_errors).length) {
        // Preserve readable rows, but surface the current failure and retry window.
        setSheet({ key: sheetKey, query: q, fallback: true, data: { ...data, papers: kept.papers, total: kept.total } });
        return;
      }
      setSheet({ key: sheetKey, query: q, data });
      if (asked && data.papers.length) rememberSearch(q);
      if (!data.pending_sources?.length) keepSheet(sheetKey, data);
    };
    let prefetchTimer = 0;
    const forced = previousRetry.current !== retry;
    previousRetry.current = retry;
    setLoading(true);
    setPending([]);
    setError("");
    searchPapers(
      { q, page, pageSize, sort, source, yearFrom: yearFrom || undefined, yearTo: yearTo || undefined },
      controller.signal,
      showResults,
      forced,
    )
      .then(data => {
        if (controller.signal.aborted) return;
        showResults(data);
        if (page * pageSize < data.total && !Object.keys(data.source_errors).length
            && !Object.keys(data.source_retry_after || {}).length && !Object.keys(data.source_cached_at || {}).length) {
          prefetchTimer = window.setTimeout(() => {
            void searchPapers({ q, page: page + 1, pageSize, sort, source, yearFrom: yearFrom || undefined, yearTo: yearTo || undefined }, controller.signal).catch(() => undefined);
          }, 350);
        }
      })
      .catch((err: Error) => {
        if (controller.signal.aborted) return;
        if (!receivedProgress) setSheet(null);
        setError(err.message || "检索失败");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => { controller.abort(); window.clearTimeout(prefetchTimer); };
  }, [q, page, pageSize, sort, source, yearFrom, yearTo, retry]);

  function patch(values: Record<string, string | null>, resetPage = false) {
    const next = new URLSearchParams(params);
    next.set("q", q);
    for (const [key, value] of Object.entries(values)) {
      if (!value) next.delete(key);
      else next.set(key, value);
    }
    if (resetPage) next.delete("page");
    setParams(next);
  }

  const yearsUnchanged = String(fromDraft ?? "") === yearFrom && String(toDraft ?? "") === yearTo;
  const sourceErrors = Object.entries(result?.source_errors ?? {});
  function retrySearch() {
    if (!loading && !invalidYears && retryLeft <= 0) setRetry(v => v + 1);
  }
  function submit(query = draft) {
    if (!query.trim()) return;
    if (query.trim() === q && page === 1 && yearsUnchanged && (error || sourceErrors.length)) {
      retrySearch();
      return;
    }
    patch({ q: query.trim(), year_from: fromDraft ? String(fromDraft) : null, year_to: toDraft ? String(toDraft) : null }, true);
  }

  function applyYears() {
    if (yearsUnchanged) return;
    patch({ year_from: fromDraft ? String(fromDraft) : null, year_to: toDraft ? String(toDraft) : null }, true);
  }

  const thisYear = new Date().getFullYear();
  const yearChips = [3, 5, 10].map(n => ({ n, from: String(thisYear - n + 1) }));
  const filters = <div className="filter-group" role="group" aria-label="检索条件">
    <div className="filter-field"><span id="year-range-label">年份</span>
      <div className="chip-row">{yearChips.map(({ n, from }) => <button type="button" key={n} aria-pressed={yearFrom === from && !yearTo} className={`chip${yearFrom === from && !yearTo ? " is-on" : ""}`}
        onClick={() => patch({ year_from: yearFrom === from && !yearTo ? null : from, year_to: null }, true)}>近 {n} 年</button>)}</div>
      <div className="year-range" role="group" aria-labelledby="year-range-label">
        <InputNumber value={fromDraft} placeholder="起始年" aria-label="起始年份" controls={false} precision={0} min={1900} max={2100}
          onChange={value => setFromDraft(typeof value === "number" ? value : null)} onBlur={applyYears} onPressEnter={applyYears} />
        <span aria-hidden>–</span>
        <InputNumber value={toDraft} placeholder="结束年" aria-label="结束年份" controls={false} precision={0} min={1900} max={2100}
          onChange={value => setToDraft(typeof value === "number" ? value : null)} onBlur={applyYears} onPressEnter={applyYears} />
      </div>
    </div>
    <label className="filter-field"><span>来源</span>
      <Select {...glassMenuProps} popupMatchSelectWidth={220} aria-label="数据来源" value={source} onChange={value => patch({ source: value === "all" ? null : value }, true)} options={[
        { value: "all", label: "全部可用来源" },
        { value: "arxiv", label: "arXiv" },
        { value: "semantic_scholar", label: sourceStatus.enabled ? "Semantic Scholar" : "Semantic Scholar（不可用）", disabled: !sourceStatus.enabled },
      ]} />
    </label>
  </div>;

  const failure = error || (loading ? "" : sourceErrors.map(([key, text]) => `${SOURCE_LABEL[key] ?? key} 暂不可用：${text}`).join("；"));
  const sourceNotes = [
    ...Object.entries(result?.source_warnings ?? {}).map(([key, text]) => `${SOURCE_LABEL[key] ?? key}：${text}`),
    ...Object.entries(result?.source_cached_at ?? {}).map(([key, at]) => `${SOURCE_LABEL[key] ?? key} 暂用 ${new Date(at).toLocaleString("zh-CN")} 的缓存结果`),
  ];
  const received = result?.papers ?? [];
  const papers = showCitations && citeSort
    ? [...received].sort((a, b) => (b.citation_count ?? -1) - (a.citation_count ?? -1))
    : received;
  const returnToFirst = page > 1 && !papers.length && !loading && !invalidYears
    ? <Button onClick={() => patch({ page: null })}>返回第一页</Button> : null;
  const sortItems = [
    { key: "relevance", label: "综合" },
    { key: "date", label: "最新发表" },
    ...(showCitations ? [{ key: "cite", label: <>被引次数 <ArrowDownOutlined aria-hidden /></>, title: "按当前页论文的被引次数从高到低排列" }] : []),
  ];
  const here = location.pathname + location.search;

  return <main className="desk search-desk">
    <header className="desk-bar">
      <h1>论文搜索</h1>
      <div className="desk-search"><SearchBox value={draft} query={q} busy={loading && draft.trim() === q} onChange={setDraft} onSearch={submit} /></div>
      <div className="desk-filters">
        {filters}
        <LiquidSelector id="search-sort" label="排序方式" size="sm" value={showCitations && citeSort ? "cite" : sort} onChange={value => {
          if (value === "cite") { setCiteSort(true); return; }
          setCiteSort(false); patch({ sort: value === "relevance" ? null : String(value) }, true);
        }} items={sortItems} />
      </div>
    </header>
    <span role="status" className="sr-only">{loading ? `正在检索${pending.map(key => SOURCE_LABEL[key] ?? key).join("、")}…` : ""}</span>
    <section ref={resultsPanel} className="results-main" aria-label="检索结果" aria-busy={loading} {...(stale ? { inert: "" } : {})}>
      {failure ? <Alert type={error && !papers.length ? "error" : "warning"} showIcon
        message={failure + (sheet?.fallback ? "；以下为上次检索结果" : error && papers.length ? "；已收到的结果保留如下" : "")}
        action={invalidYears ? undefined : <Button size="small" disabled={retryLeft > 0} loading={loading} onClick={retrySearch}>
          {retryLeft > 0 ? `${retryLeft} 秒后重试` : "重试"}
        </Button>} /> : null}
      {sourceNotes.length ? <p className="results-note">{sourceNotes.join("；")}</p> : null}
      {loading && !papers.length ? <div className="row-skeletons" aria-hidden>{[0, 1, 2, 3, 4, 5].map(i => <Skeleton key={i} active title={{ width: `${62 - i % 3 * 9}%` }} paragraph={{ rows: 1, width: "38%" }} />)}</div> : null}
      {result && !papers.length && !loading && !failure
        ? <Empty description={page > 1 ? "本页没有找到相关论文。" : "没有找到相关论文。可以换用英文关键词，或放宽年份范围。"}>{returnToFirst}</Empty>
        : returnToFirst}
      {papers.length ? <PaperBrowser label="检索结果列表" busy={stale || (loading && !pending.length)} entries={papers.map(paper => ({ key: paper.id, paper, href: paperLocation(paper.local_id ?? paper.id, here) }))}
        citations={showCitations}
        reading="pdf"
        quick={({ paper }) => <CollectButton paper={paper} iconOnly />}
        actions={({ paper }) => <CollectButton paper={paper} compact />}
        footer={<>
          {result && (page > 1 || result.total > pageSize) ? <Pagination size="small" aria-label="检索结果分页" current={page} pageSize={pageSize}
            total={Math.max(result.total, (page - 1) * pageSize + papers.length)}
            showSizeChanger={false} showLessItems
            onChange={next => {
              patch({ page: next === 1 ? null : String(next) });
              resultsPanel.current?.scrollIntoView({ block: "start" });
            }} /> : null}
          <Select {...glassMenuProps} size="small" popupMatchSelectWidth={112} aria-label="每页篇数" value={String(pageSize)} onChange={value => patch({ page_size: value === "10" ? null : value }, true)} options={[
            { value: "10", label: "每页 10 篇" },
            { value: "20", label: "每页 20 篇" },
          ]} />
        </>} /> : null}
    </section>
  </main>;
}
