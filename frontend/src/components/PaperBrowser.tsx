import { Fragment, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { DownOutlined, ExportOutlined } from "@ant-design/icons";
import { Link, useLocation } from "react-router-dom";
import type { Paper } from "../types";
import { ccfLabel } from "../types";
import { ExternalLinks, formatAuthors, placeLabel } from "./PaperRow";
import { paperPdfUrl } from "../presentation";

export interface PaperEntry { key: string; paper: Paper; href: string; onOpen?: () => void; /** Entries that share a section stand together under its name. */ section?: string; /** Why the paper is listed, under its title. */ reason?: string; /** Its abstract is on the way. */ loading?: boolean }
export interface PaperTab { key: string; label: ReactNode; content: ReactNode }

type ReadingMode = "paper" | "pdf" | "analysis";

interface PaperBrowserProps<T extends PaperEntry> {
  label: string;
  entries: T[];
  busy?: boolean;
  check?: { all: ReactNode; one: (entry: T) => ReactNode };
  status?: { label: string; cell: (entry: T) => ReactNode };
  /** One icon-sized action at the end of a row. */
  quick?: (entry: T) => ReactNode;
  actions?: (entry: T) => ReactNode;
  about?: (entry: T) => ReactNode;
  /** Further views of the picked paper beside its abstract. */
  tabs?: (entry: T) => PaperTab[];
  /** Two lines of the abstract under each title, for short lists. */
  excerpt?: boolean;
  /** Show citation counts and let the details keep the citation fact. */
  citations?: boolean;
  /** In a workspace the row opens analysis, while the preview links directly to the PDF. */
  reading?: ReadingMode;
  empty?: ReactNode;
  footer?: ReactNode;
}

function externalReading(paper: Paper) {
  return paper.pdf_url?.trim() || paper.url?.trim() || "";
}

/** Below this width there is no room for two panes, so a row opens its own details instead. */
const SPLIT_WIDTH = 860;
const lastPicked = new Map<string, string>();

function useSplit() {
  const ref = useRef<HTMLDivElement>(null);
  const [split, setSplit] = useState(false);
  useLayoutEffect(() => {
    const node = ref.current!;
    const measure = () => setSplit(node.clientWidth >= SPLIT_WIDTH);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, split] as const;
}

/** Papers as a compact list; the abstract and actions of the picked paper sit beside it. */
export function PaperBrowser<T extends PaperEntry>({ label, entries, busy, check, status, quick, actions, about, tabs, excerpt, citations, reading = "paper", empty, footer }: PaperBrowserProps<T>) {
  const { pathname } = useLocation();
  const [root, split] = useSplit();
  const [picked, setPicked] = useState(() => lastPicked.get(pathname) ?? "");
  const [tab, setTab] = useState("abstract");
  const scrollPositions = useRef(new Map<string, number>());
  const active = entries.find(entry => entry.key === picked) ?? (split ? entries[0] : undefined);
  const cited = split && citations !== false && entries.some(entry => entry.paper.citation_count != null);
  const analysis = reading === "analysis";
  const hover = useRef<number>();
  const cancelPreview = () => window.clearTimeout(hover.current);
  useLayoutEffect(() => cancelPreview, [pathname, split]);
  function preview(key: string) {
    cancelPreview();
    if (active?.key === key || root.current?.querySelector(".pb-pane textarea:focus")) return;
    hover.current = window.setTimeout(() => pick(key), 160);
  }
  const titleLink = (entry: T) => {
    const url = reading === "pdf" ? externalReading(entry.paper) : "";
    const select = () => { pick(entry.key); entry.onOpen?.(); };
    return url
      ? <a className="pb-title" href={url} target="_blank" rel="noopener noreferrer" onClick={select}>{entry.paper.title}</a>
      : <Link className="pb-title" to={entry.href} onClick={select}>{entry.paper.title}</Link>;
  };
  const columns = [check && "20px", "minmax(0,1fr)", split && "40px", cited && "58px", split && status && "92px", quick && "32px", !split && "32px"].filter(Boolean).join(" ");

  function pick(key: string) {
    lastPicked.set(pathname, key);
    setPicked(key);
  }
  function onRowClick(event: MouseEvent<HTMLLIElement>, key: string) {
    const target = event.target as Element;
    // Menus and confirmations opened from a row bubble through React although they are rendered elsewhere.
    if (!event.currentTarget.contains(target) || target.closest("a,button,input,label,.pb-inline")) return;
    pick(!split && active?.key === key ? "" : key);
  }
  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    if (!(event.target as Element).matches(".pb-title")) return;
    const titles = [...event.currentTarget.querySelectorAll<HTMLElement>(".pb-title")];
    const index = titles.indexOf(event.target as HTMLElement) + (event.key === "ArrowDown" ? 1 : -1);
    if (!titles[index]) return;
    event.preventDefault();
    titles[index].focus();
    if (split) pick(entries[index].key);
  }

  const details = (entry: T) => <PaperDetails entry={entry} actions={actions?.(entry)} about={about?.(entry)} tabs={tabs?.(entry)} tab={tab} onTab={setTab} scrollPositions={scrollPositions.current} citations={citations !== false} reading={reading} />;
  return <div ref={root} className={`pb${analysis ? " pb-analysis" : ""}${split ? " is-split" : ""}${excerpt ? " is-roomy" : ""}`}>
    <section className="pb-list" aria-label={label} aria-busy={busy} style={{ ["--pb-columns" as string]: columns }}>
      {split || check ? <div className="pb-head">
        {check ? <span className="pb-check">{check.all}</span> : null}
        <span>论文</span>
        {split ? <><span>年份</span>{cited ? <span className="is-number">被引</span> : null}{status ? <span>{status.label}</span> : null}</> : null}
      </div> : null}
      {entries.length ? <ol onKeyDown={onKeyDown}>{entries.map((entry, index) => {
        const { key, paper, section, reason } = entry;
        const on = active?.key === key;
        return <Fragment key={key}>
          {section && section !== entries[index - 1]?.section ? <li className="pb-section">{section}</li> : null}
          <li className={`pb-row${on ? " is-active" : ""}`} onClick={event => onRowClick(event, key)}
            onPointerEnter={analysis && split ? event => { if (event.pointerType === "mouse") preview(key); } : undefined}
            onPointerLeave={analysis ? cancelPreview : undefined}
            onFocus={event => { if (split && event.currentTarget.contains(event.target)) { cancelPreview(); pick(key); } }}>
          {check ? <span className="pb-check">{check.one(entry)}</span> : null}
          <div className="pb-main">
            <h3>{titleLink(entry)}</h3>
            {reason ? <p className="pb-reason" title={reason}>{reason}</p> : null}
            <p>{[split ? null : paper.year, reason && !paper.authors.length ? null : formatAuthors(paper.authors, 3), placeLabel(paper)].filter(Boolean).map((item, i) => <span key={i}>{item}</span>)}</p>
            {excerpt && paper.abstract ? <p className="pb-excerpt">{paper.abstract}</p> : null}
            {!split && status ? <div className="pb-sub">{status.cell(entry)}</div> : null}
          </div>
          {split ? <span className="pb-year">{paper.year ?? "未知"}</span> : null}
          {cited ? <span className="pb-cites is-number">{paper.citation_count?.toLocaleString("zh-CN") ?? ""}</span> : null}
          {split && status ? <span className="pb-status">{status.cell(entry)}</span> : null}
          {quick ? <span className="pb-quick">{quick(entry)}</span> : null}
          {!split ? <button type="button" className="pb-toggle" aria-expanded={on} aria-label={`摘要与操作：${paper.title}`} onClick={() => pick(on ? "" : key)}><DownOutlined aria-hidden /></button> : null}
          {!split && on ? <div className="pb-inline">{details(entry)}</div> : null}
        </li></Fragment>;
      })}</ol> : <div className="pb-empty">{empty}</div>}
      {footer ? <div className="pb-foot">{footer}</div> : null}
    </section>
    {split ? <aside className="pb-pane" aria-label="选中的论文" key={active?.key}>
      {active ? details(active) : <p className="muted">点一篇论文，在这里看摘要。</p>}
    </aside> : null}
  </div>;
}

function PaperDetails({ entry, actions, about, tabs = [], tab, onTab, scrollPositions, citations, reading }: {
  scrollPositions: Map<string, number>;
  entry: PaperEntry; actions?: ReactNode; about?: ReactNode; tabs?: PaperTab[]; tab: string; onTab: (key: string) => void; citations: boolean; reading: ReadingMode;
}) {
  const { paper } = entry;
  const [everyone, setEveryone] = useState(false);
  const place = placeLabel(paper), rank = ccfLabel(paper);
  const external = reading === "pdf" ? externalReading(paper) : "";
  const pdf = paperPdfUrl(paper);
  const facts = [["年份", paper.year ?? "未知"], ["发表于", place], ["被引", paper.citation_count?.toLocaleString("zh-CN")], ["分级", [rank, paper.cas_partition && `中科院 ${paper.cas_partition}`].filter(Boolean).join("，")]].filter(([label, value]) => value && (citations || label !== "被引"));
  const views: PaperTab[] = [{ key: "abstract", label: "摘要", content: <>{about}<p className={paper.abstract ? "pd-abstract" : "muted"}>{paper.abstract || (entry.loading ? "正在读取摘要。" : "没有可用摘要。")}</p></> }, ...tabs];
  const shown = views.find(view => view.key === tab) ?? views[0];
  const body = useRef<HTMLDivElement>(null);
  const positionKey = JSON.stringify([entry.key, shown.key]);
  useLayoutEffect(() => {
    const el = body.current;
    const saved = scrollPositions.get(positionKey);
    if (!el || !saved) return;
    if (el.firstChild) {
      el.scrollTop = saved;
      return;
    }
    // LoadedGlance renders nothing until the analysis request resolves.
    const content = new MutationObserver(() => {
      if (!el.firstChild) return;
      content.disconnect();
      el.scrollTop = saved;
    });
    content.observe(el, { childList: true });
    return () => content.disconnect();
  }, [positionKey, scrollPositions]);
  return <article className="pd">
    <header className="pd-head">
      <h2>{external ? <a href={external} target="_blank" rel="noopener noreferrer">{paper.title}</a> : <Link to={entry.href} onClick={entry.onOpen}>{paper.title}</Link>}</h2>
      <p>{paper.authors.length || !entry.reason ? formatAuthors(paper.authors, everyone ? 999 : 6) : null}{paper.authors.length > 6 ? <button type="button" className="desk-link" aria-expanded={everyone} onClick={() => setEveryone(value => !value)}>{everyone ? "收起" : "全部"}</button> : null}</p>
      <dl>{facts.map(([label, value]) => <div key={label as string}><dt>{label}</dt><dd title={String(value)}>{value}</dd></div>)}</dl>
      <div className="pd-actions">
        {reading === "analysis"
          ? pdf
            ? <a className="pd-open" href={pdf} target="_blank" rel="noopener noreferrer" onClick={entry.onOpen}>阅读原文<ExportOutlined aria-hidden /></a>
            : <span className="muted">暂无 PDF</span>
          : external
          ? <a className="pd-open" href={external} target="_blank" rel="noopener noreferrer">{paper.pdf_url ? "看 PDF 原文" : "看原文"}</a>
          : reading === "pdf"
            ? <Link className="pd-open" to={entry.href} onClick={entry.onOpen}>查看详情</Link>
            : <Link className="pd-open" to={entry.href} onClick={entry.onOpen}>阅读论文</Link>}
        {actions}
        {reading === "paper" && <ExternalLinks paper={paper} />}
      </div>
    </header>
    {views.length > 1 ? <div className="pd-tabs" role="tablist" aria-label="论文内容">{views.map(view => <button key={view.key} type="button" role="tab" aria-selected={view === shown} onClick={() => onTab(view.key)}>{view.label}</button>)}</div> : null}
    <div className="pd-body" key={shown.key} ref={body}
      onScroll={event => scrollPositions.set(positionKey, event.currentTarget.scrollTop)} role={views.length > 1 ? "tabpanel" : undefined} tabIndex={0}>{shown.content}</div>
  </article>;
}
