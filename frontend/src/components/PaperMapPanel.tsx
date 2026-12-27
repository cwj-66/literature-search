import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ArrowLeftOutlined, CheckOutlined, ExportOutlined, RightOutlined } from "@ant-design/icons";
import { fetchPaper } from "../api";
import { findKey, type Project } from "../projects";
import type { Paper } from "../types";
import { workspaceNodeKey } from "../useKnowledgeGraph";
import { matchesPaperLookup, paperPdfUrl } from "../presentation";
import type { CitedWork, EntityNode, LinkReason, PaperLink } from "../graphData";
import { drawnTopics, linkLabel, publishedLabel, reasonOf, reasonText, splitTitle, topicId, workId, type PaperMapData } from "../paperMap";
import { hueColor } from "../paperMapPaint";
import { SavePaper } from "./Atlas";

export interface PaperActions {
  project?: Project;
  saved: ReadonlyMap<string, Paper>;
  onSaved: (id: string, paper: Paper) => void;
}

type OverviewState = { tab: OverviewTab; positions: Map<OverviewTab, number>; lastRow?: string };

function PaperOptions({ node, reference, actions }: { node?: EntityNode; reference?: CitedWork; actions: PaperActions }) {
  const id = node?.paper_id ?? reference?.paper_id ?? undefined;
  const key = node && actions.project ? workspaceNodeKey(actions.project, node)
    : id && findKey(actions.project, { id });
  const saved = id ? actions.saved.get(id) : undefined;
  const source = saved ?? (key ? actions.project?.papers[key]?.paper : undefined);
  const direct = (source && paperPdfUrl(source)) || paperPdfUrl({ id, url: node?.url });
  const lookup = node?.local_id ?? id;
  const [detail, setDetail] = useState<Paper | null>();
  useEffect(() => {
    if (!lookup || direct) return;
    const controller = new AbortController();
    fetchPaper(lookup, controller.signal)
      .then(value => { if (!controller.signal.aborted) setDetail(matchesPaperLookup(lookup, value) ? value : null); })
      .catch(() => { if (!controller.signal.aborted) setDetail(null); });
    return () => controller.abort();
  }, [lookup, direct]);
  const pdf = direct || (detail && paperPdfUrl(detail));
  const inLibrary = Boolean(node?.local_id || source?.local_id || saved
    || (detail?.local_id && (!actions.project || findKey(actions.project, detail))));
  const snapshot = node ? {
    title: node.label, authors: node.authors, year: node.year, abstract: node.abstract,
    url: node.url, venue: node.venue, citation_count: node.citation_count,
  } : undefined;
  return <div className="lm-actions">
    {inLibrary ? <span role="status"><CheckOutlined aria-hidden />已在文献库</span>
      : id ? <SavePaper id={id} snapshot={snapshot} onSaved={paper => actions.onSaved(id, paper)} />
      : <span>无法入库</span>}
    {pdf ? <a href={pdf} target="_blank" rel="noopener noreferrer">阅读原文<ExportOutlined aria-hidden /></a>
      : <span role="status">{lookup && detail === undefined ? "查找原文…" : "暂无 PDF"}</span>}
  </div>;
}

/** Explains whatever is selected. With nothing selected, it introduces the whole map. */
export function PaperMapPanel({ data, matches, selected, onSelect, onPoint, actions, status }: {
  data: PaperMapData; matches: string[] | null; selected: string; onSelect: (id: string) => void; /** The row under the pointer, to be lit on the chart as well. */ onPoint?: (id: string) => void; actions: PaperActions; status: ReactNode;
}) {
  // The detail panel remounts for every node. Keep the overview outside that lifetime.
  const overview = useRef<OverviewState>({ tab: "papers", positions: new Map() });
  const point = (event: { target: EventTarget }) => onPoint?.((event.target as Element).closest<HTMLElement>("[data-node]")?.dataset.node ?? "");
  return <div className="lm-panel-in" key={selected || (matches ? "matches" : "all")} onMouseOver={point} onMouseLeave={() => onPoint?.("")} onFocus={point} onBlur={() => onPoint?.("")}>
    <PanelBody overview={overview.current} {...{ data, matches, selected, onSelect, actions, status }} />
  </div>;
}

function PanelBody({ data, matches, selected, onSelect, actions, status, overview }: {
  overview: OverviewState;
  data: PaperMapData; matches: string[] | null; selected: string; onSelect: (id: string) => void; actions: PaperActions; status: ReactNode;
}) {
  const current = !selected && !matches ? overview.lastRow : undefined;
  const papers = new Map(data.papers.map(paper => [paper.id, paper]));
  const works = new Map(data.works.map(work => [workId(work.id), work]));
  const color = (id: string) => ({ "--group": hueColor(data.hues.get(id) ?? -1) }) as CSSProperties;
  const paperRow = (id: string, note?: ReactNode, target = id) => {
    const paper = papers.get(id);
    return paper ? <li key={target}><button type="button" className="lm-row" data-node={target} aria-current={current === target || undefined} style={color(id)} onClick={() => onSelect(target)}>
      <i aria-hidden="true" /><span><b>{splitTitle(paper.label).name}</b>{note && <small>{note}</small>}</span><RightOutlined aria-hidden="true" />
    </button></li> : null;
  };
  const pairRow = (item: PaperLink) => <li key={item.id}><button type="button" className="lm-row is-pair" data-node={item.id} aria-current={current === item.id || undefined} onClick={() => onSelect(item.id)}>
    <span>{[item.source, item.target].map(id => <b key={id} style={color(id)} title={papers.get(id)!.label}><i aria-hidden="true" />{splitTitle(papers.get(id)!.label).name}</b>)}<small>{linkLabel(item)}</small></span><RightOutlined aria-hidden="true" />
  </button></li>;
  const workRow = (work: CitedWork) => <li key={work.id}><button type="button" className="lm-row is-plain" data-node={workId(work.id)} aria-current={current === workId(work.id) || undefined} onClick={() => onSelect(workId(work.id))}>
    <span><b>{work.title}</b><small>{[work.year, work.citation_count ? `被引 ${work.citation_count.toLocaleString("zh-CN")}` : "", work.papers.length > 1 ? `图中 ${work.papers.length} 篇引用` : ""].filter(Boolean).join("，")}</small></span><RightOutlined aria-hidden="true" />
  </button></li>;
  const famous = (list: CitedWork[], count: number) => [...list].sort((a, b) => b.papers.length - a.papers.length || (b.citation_count ?? 0) - (a.citation_count ?? 0)).slice(0, count);
  const back = <button type="button" className="lm-back" onClick={() => onSelect("")}><ArrowLeftOutlined /> {matches ? "查找结果" : "总览"}</button>;

  const paper = papers.get(selected);
  if (paper) return <PaperDetail key={paper.id} {...{ paper, data, back, paperRow, onSelect, actions }} style={color(paper.id)}
    cited={<CitedList works={data.works.filter(work => work.papers.includes(paper.id))} pick={famous} row={workRow} />} />;

  const link = data.links.find(item => item.id === selected);
  if (link) return <LinkDetail {...{ link, back, paperRow }} name={id => splitTitle(papers.get(id)?.label ?? "").name} onSelect={onSelect} />;

  const group = data.groups.find(item => item.id === selected);
  if (group) {
    const inside = data.links.filter(item => group.papers.includes(item.source) && group.papers.includes(item.target));
    return <div className="lm-panel-body">{back}
      <h2 className="lm-title" style={{ "--group": hueColor(data.hues.get(group.papers[0]) ?? -1) } as CSSProperties}><i aria-hidden="true" />{group.label}</h2>
      <p className="lm-lead">这 {group.papers.length} 篇论文之间的关系比与其他论文更紧密。</p>
      <Section title="论文"><ul className="lm-list">{group.papers.map(id => paperRow(id, publishedLabel(papers.get(id)!)))}</ul></Section>
      <Section title="组内关系"><ul className="lm-list">{inside.map(pairRow)}</ul></Section>
    </div>;
  }

  const topic = selected.startsWith("topic:") ? data.topics.find(item => topicId(item.label) === selected) : undefined;
  if (topic) return <div className="lm-panel-body">{back}
    <h2 className="lm-title">{topic.label}</h2>
    <p className="lm-lead">{topic.papers.length} 篇论文涉及这个主题{topic.works.length ? `，另有 ${topic.works.length} 篇参考文献的标题提到它` : ""}。</p>
    {topic.papers.length > 0 && <Section title="论文"><ul className="lm-list">{topic.papers.map(id => paperRow(id, publishedLabel(papers.get(id)!)))}</ul></Section>}
    {topic.works.length > 0 && <Section title="参考文献">{<CitedList works={topic.works.map(id => works.get(workId(id))!)} pick={famous} row={workRow} />}</Section>}
  </div>;

  const base = works.get(selected);
  if (base) return <div className="lm-panel-body">{back}
    <h2 className="lm-title">{base.title}</h2>
    <p className="lm-facts">{base.year ?? "年份未知"}{base.citation_count ? `，被引 ${base.citation_count.toLocaleString("zh-CN")} 次` : ""}</p>
    <p className="lm-lead">{base.papers.length > 1 ? `${base.papers.length} 篇论文都引用了它` : "1 篇论文引用了它"}。</p>
    {base.paper_id && <PaperOptions reference={base} actions={actions} />}
    <Section title="引用它的论文"><ul className="lm-list">{base.papers.map(id => paperRow(id))}</ul></Section>
    {Boolean(base.topics?.length) && <Section title="主题"><div className="lm-topics">{base.topics!.map(label => <button type="button" key={label} onClick={() => onSelect(topicId(label))}>{label}</button>)}</div></Section>}
  </div>;

  if (matches) return <div className="lm-panel-body">
    <h2 className="lm-title">查找结果</h2>
    {matches.length ? <ul className="lm-list">{matches.slice(0, 40).map(id => {
      const work = works.get(id);
      return papers.has(id) ? paperRow(id, publishedLabel(papers.get(id)!)) : work ? workRow(work)
        : <li key={id}><button type="button" className="lm-row is-plain" onClick={() => onSelect(id)}><span><b>{id.slice(6)}</b><small>研究主题</small></span><RightOutlined aria-hidden="true" /></button></li>;
    })}</ul> : <p className="lm-lead">图中没有符合的论文、主题或参考文献。换一个词试试。</p>}
    {matches.length > 40 && <p className="lm-hint">只列出前 40 个，图上已全部标亮。</p>}
  </div>;

  return <Overview {...{ overview, data, status, onSelect, color, paperRow, pairRow, workRow }} />;
}

type OverviewTab = "papers" | "links" | "shared" | "topics";

/** The whole map in one screen: its size, and one list at a time. */
function Overview({ overview, data, status, onSelect, color, paperRow, pairRow, workRow }: {
  overview: OverviewState;
  data: PaperMapData; status: ReactNode; onSelect: (id: string) => void; color: (id: string) => CSSProperties;
  paperRow: (id: string, note?: ReactNode) => ReactNode; pairRow: (item: PaperLink) => ReactNode; workRow: (work: CitedWork) => ReactNode;
}) {
  const topics = drawnTopics(data), shared = data.works.filter(work => work.papers.length > 1);
  const tabs = ([["papers", "论文", data.papers.length], ["links", "关系", data.links.length], ["shared", "共同引用", shared.length], ["topics", "主题", topics.length]] as [OverviewTab, string, number][]).filter(([, , count]) => count);
  const [wanted, setTab] = useState<OverviewTab>(overview.tab);
  const scroll = useRef<HTMLDivElement>(null);
  const tab = tabs.some(([key]) => key === wanted) ? wanted : "papers";
  useLayoutEffect(() => {
    overview.tab = tab;
    if (scroll.current) scroll.current.scrollTop = overview.positions.get(tab) ?? 0;
  }, [tab, overview]);
  const paper = (id: string) => {
    const item = data.papers.find(entry => entry.id === id)!;
    return paperRow(id, `${publishedLabel(item)}${item.reference_count ? `，参考文献 ${item.reference_count} 篇` : ""}`);
  };
  return <div className="lm-overview">
    <dl className="lm-figures"><div><dd>{data.papers.length}</dd><dt>论文</dt></div><div><dd>{data.works.length}</dd><dt>参考文献</dt></div><div><dd>{topics.length}</dd><dt>研究主题</dt></div></dl>
    <div className="lm-tabs" role="tablist" aria-label="图中内容">{tabs.map(([key, label]) => <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>{label}</button>)}</div>
    <div className="lm-scroll" role="tabpanel" key={tab} ref={scroll}
      onClickCapture={event => {
        const row = (event.target as Element).closest<HTMLElement>("[data-node]");
        if (row) overview.lastRow = row.dataset.node;
      }}
      onScroll={event => overview.positions.set(tab, event.currentTarget.scrollTop)}>
      {tab === "papers" ? data.groups.length > 1 ? data.groups.map(group => <section key={group.id} className="lm-group">
        <button type="button" className="lm-group-name" data-node={group.id} aria-current={overview.lastRow === group.id || undefined} style={color(group.papers[0])} onClick={() => onSelect(group.id)}>{group.label}<small>{group.papers.length} 篇</small></button>
        <ul className="lm-list">{group.papers.slice(0, 6).map(paper)}</ul></section>)
        : <ul className="lm-list">{data.papers.slice(0, 40).map(item => paper(item.id))}</ul> : null}
      {tab === "papers" && data.hidden > 0 && <p className="lm-note">论文较多，图上只显示关系最强的 {data.papers.length} 篇，另有 {data.hidden} 篇未显示。</p>}
      {tab === "links" && <ul className="lm-list">{data.links.slice(0, 40).map(pairRow)}</ul>}
      {tab === "shared" && <ul className="lm-list">{shared.slice(0, 40).map(workRow)}</ul>}
      {tab === "topics" && <div className="lm-topics">{topics.map(item => <button type="button" key={item.label} data-node={topicId(item.label)} aria-current={overview.lastRow === topicId(item.label) || undefined} onClick={() => onSelect(topicId(item.label))}>{item.label}<em>{item.papers.length + item.works.length}</em></button>)}</div>}
    </div>
    <footer>
      <dl className="lm-scale" aria-label="圆点大小表示被引次数"><dt>被引</dt>{[["10", 5], ["1 千", 9], ["10 万", 13]].map(([label, width]) => <dd key={label}><i style={{ width, height: width }} />{label}</dd>)}</dl>
      {status}
    </footer>
  </div>;
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return <section className="lm-section"><h3>{title}</h3>{hint && <p className="lm-hint">{hint}</p>}{children}</section>;
}

/** The best known references first; the rest on request. */
function CitedList({ works, pick, row }: { works: CitedWork[]; pick: (list: CitedWork[], count: number) => CitedWork[]; row: (work: CitedWork) => ReactNode }) {
  const [all, setAll] = useState(false);
  return <><ul className="lm-list">{pick(works, all ? works.length : 6).map(row)}</ul>
    {works.length > 6 && <button type="button" className="lm-more" onClick={() => setAll(value => !value)}>{all ? "收起" : `显示全部 ${works.length} 篇`}</button>}</>;
}

function PaperDetail({ paper, data, back, paperRow, onSelect, actions, style, cited }: {
  paper: EntityNode; data: PaperMapData; back: ReactNode; paperRow: (id: string, note?: ReactNode, target?: string) => ReactNode;
  onSelect: (id: string) => void; actions: PaperActions; style: CSSProperties; cited: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const { name, rest } = splitTitle(paper.label);
  const links = data.links.filter(link => link.source === paper.id || link.target === paper.id);
  const known = new Set(data.topics.map(topic => topic.label));
  const authors = paper.authors ?? [];
  return <div className="lm-panel-body">{back}
    <h2 className="lm-title" style={style}><i aria-hidden="true" />{name}</h2>
    {rest && <p className="lm-subtitle">{rest}</p>}
    <p className="lm-facts">{publishedLabel(paper)}{paper.citation_count ? ` · 被引 ${paper.citation_count}` : ""}{paper.venue && !/arxiv|corr\b/i.test(paper.venue) ? ` · ${paper.venue}` : ""}</p>
    <p className="lm-facts" title={authors.join("、")}>{authors.slice(0, 4).join("、") || "作者未提供"}{authors.length > 4 ? ` 等 ${authors.length} 人` : ""}</p>
    <PaperOptions node={paper} actions={actions} />
    <Section title={`和其他论文的关系${links.length ? `（${links.length}）` : ""}`}>
      {links.length ? <ul className="lm-list">{links.map(link => paperRow(link.source === paper.id ? link.target : link.source,
        link.reasons.map(reason => <span key={reason.type}>{reasonText(reason, paper.id)}</span>), link.id))}</ul>
        : <p className="lm-hint">没有找到它与其他论文的引用、共同参考文献、主题或作者。</p>}
      {paper.references_ready && !paper.reference_count && <p className="lm-hint">Semantic Scholar 没有收录这篇的参考文献，所以这里只能按主题和作者判断，关系可能不全。</p>}
    </Section>
    {Boolean(paper.reference_count) && <Section title={`它引用的文献（${paper.reference_count}）`}>{cited}</Section>}
    {Boolean(paper.topics?.length) && <Section title="主题"><div className="lm-topics">{paper.topics!.map(topic => known.has(topic)
      ? <button type="button" key={topic} onClick={() => onSelect(topicId(topic))}>{topic}</button> : <span key={topic}>{topic}</span>)}</div></Section>}
    {paper.analysis?.technical_method && <Section title="方法"><p className="lm-text">{paper.analysis.technical_method}</p></Section>}
    {Boolean(paper.analysis?.innovations.length) && <Section title="创新点"><ul className="lm-points">{paper.analysis!.innovations.slice(0, 4).map(item => <li key={item}>{item}</li>)}</ul></Section>}
    {paper.abstract && <Section title="摘要"><p className={`lm-text${open ? "" : " is-clamped"}`}>{paper.abstract}</p>
      {paper.abstract.length > 220 && <button type="button" className="lm-more" onClick={() => setOpen(value => !value)}>{open ? "收起" : "展开全文"}</button>}</Section>}
  </div>;
}

const REASON_TITLE: Record<LinkReason["type"], string> = { cites: "引用", references: "共同参考文献", topics: "共同主题", authors: "共同作者", similar: "主题相似" };

function LinkDetail({ link, back, paperRow, name, onSelect }: {
  link: PaperLink; back: ReactNode; paperRow: (id: string) => ReactNode; name: (id: string) => string; onSelect: (id: string) => void;
}) {
  const cites = reasonOf(link, "cites");
  return <div className="lm-panel-body">{back}
    <h2 className="lm-title">这两篇为什么相关</h2>
    <ul className="lm-list">{[link.source, link.target].map(id => paperRow(id))}</ul>
    {cites && <Section title={REASON_TITLE.cites}><p className="lm-text">{name(cites.source)} 引用了 {name(cites.target)}。</p></Section>}
    {link.reasons.map(reason => reason.type === "cites" ? null : <Section key={reason.type} title={"count" in reason ? `${REASON_TITLE[reason.type]}（${reason.count}）` : REASON_TITLE[reason.type]}>
      {reason.type === "references" ? <><ul className="lm-references">{reason.items.map(item => <li key={item.title}>{item.title}{item.year ? <small>{item.year}</small> : null}</li>)}</ul>
        {reason.count > reason.items.length && <p className="lm-hint">另有 {reason.count - reason.items.length} 篇未列出。</p>}</>
        : reason.type === "topics" ? <div className="lm-topics">{reason.items.map(topic => <button type="button" key={topic} onClick={() => onSelect(topicId(topic))}>{topic}</button>)}</div>
        : reason.type === "authors" ? <p className="lm-text">{reason.items.join("、")}</p>
        : <p className="lm-text">来自论文推荐的相似度计算，不是引用关系。</p>}
    </Section>)}
  </div>;
}
