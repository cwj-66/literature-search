import { useEffect, useMemo, useState } from "react";
import { Alert, Button, Empty, Skeleton } from "antd";
import { CloseOutlined, ReloadOutlined } from "@ant-design/icons";
import { Link, useSearchParams } from "react-router-dom";
import { fetchPaper, fetchRelate, fetchSuggestions, type Suggestion, type Suggestions } from "../../api";
import { CollectButton } from "../../components/CollectButton";
import { PaperBrowser } from "../../components/PaperBrowser";
import { pageTitle } from "../../presentation";
import { hiddenSuggestions, hideSuggestions, KINDS, paperNames, reasonOf, relationsOf, suggestedPaper, suggestionCache, suggestionKey, type Kind } from "../../suggestions";
import type { Paper } from "../../types";
import { paperLocation } from "../../workspace";
import { MissingWorkspace, useWorkspaceProject } from "./shared";

/** How a kind relates to the reader's papers. Solid dots are theirs, the ringed one is the recommendation. */
function KindFigure({ kind }: { kind: Kind }) {
  const mine = (x: number, y: number) => <circle key={`${x}-${y}`} cx={x} cy={y} r="4.5" className="is-mine" />;
  const found = (x: number, y: number) => <g className="is-found"><circle cx={x} cy={y} r="8.5" /><circle cx={x} cy={y} r="4" /></g>;
  return <svg className="kind-figure" viewBox="0 0 60 44" aria-hidden="true">
    {kind === "shared" ? <><path d="M10 8 40 20M10 22h30M10 36 40 24" />{mine(9, 8)}{mine(9, 22)}{mine(9, 36)}{found(46, 22)}</>
      : kind === "similar" ? <><circle cx="23" cy="22" r="17" className="is-field" /><circle cx="37" cy="22" r="17" className="is-field" />{mine(17, 22)}{found(39, 22)}</>
        : kind === "citing" ? <><path d="M38 22H18M24 17l-6 5 6 5" />{mine(10, 22)}{found(47, 22)}</>
          : <><path d="M15 22h20M29 17l6 5-6 5" />{mine(10, 22)}{found(47, 22)}</>}
  </svg>;
}

/** The first look at a paper known only by its title also fetches the rest of it. */
function Reasons({ item, names, onOpen }: { item: Suggestion; names: Map<string, string>; onOpen: () => void }) {
  useEffect(onOpen, [item.id]);
  return <div className="rec-why"><h3>为什么推荐</h3>
    <ul>{relationsOf(item).map(({ paper, text }) => <li key={paper}><b>{names.get(paper)}</b><span>{text}</span></li>)}</ul></div>;
}

export default function ComparePage() {
  const { id, project } = useWorkspaceProject();
  const [params, setParams] = useSearchParams();
  // A paper collected here stays on the page as collected; the list is worked out again on the next visit.
  const [keys] = useState(() => Object.keys(project?.papers ?? {}));
  const cacheKey = suggestionKey(id, keys);
  const [data, setData] = useState<Suggestions | null>(() => suggestionCache.get(cacheKey) ?? null);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [request, setRequest] = useState({ seq: 0, refresh: false });
  const [hidden, setHidden] = useState<string[]>(() => hiddenSuggestions(id));
  const [details, setDetails] = useState<Record<string, Paper | "loading" | "missing">>({});
  const basis = params.get("paper") ?? "";
  const here = `/w/${id}/compare${params.size ? `?${params}` : ""}`;

  useEffect(() => { document.title = pageTitle(`${project?.name ?? "工作区"} - 论文推荐`); }, [project?.name]);
  useEffect(() => {
    if (!keys.length) return;
    const controller = new AbortController();
    let timer = 0;
    setError(""); setRefreshing(request.refresh);
    async function load(refresh: boolean) {
      try {
        // Asking again looks for new candidates in the background; what is already known stays readable meanwhile.
        if (refresh) await fetchRelate(keys, true, controller.signal);
        const value = await fetchSuggestions(keys, controller.signal);
        if (controller.signal.aborted) return;
        suggestionCache.set(cacheKey, value);
        setData(value); setRefreshing(value.pending_ids.length > 0);
        if (value.pending_ids.length) timer = window.setTimeout(() => void load(false), 5000);
      } catch (err) {
        if (controller.signal.aborted) return;
        setRefreshing(false); setError(err instanceof Error ? err.message : "推荐读取失败");
      }
    }
    void load(request.refresh);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [id, keys, request]);

  const names = useMemo(() => paperNames(data), [data]);
  if (!project) return <MissingWorkspace />;
  const patch = (values: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(values)) if (value) next.set(key, value); else next.delete(key);
    setParams(next, { replace: true });
  };
  const hide = (ids: string[]) => { setHidden(ids); hideSuggestions(id, ids); };
  function complete(item: Suggestion) {
    if (item.abstract || details[item.id]) return;
    setDetails(old => ({ ...old, [item.id]: "loading" }));
    fetchPaper(item.id).then(paper => setDetails(old => ({ ...old, [item.id]: paper })), () => setDetails(old => ({ ...old, [item.id]: "missing" })));
  }
  const known = (data?.items ?? []).filter(item => !basis || relationsOf(item).some(({ paper }) => paper === basis));
  const open = known.filter(item => !hidden.includes(item.id));
  const groups = KINDS.map(group => ({ ...group, items: open.filter(item => item.kind === group.key) }));
  const current = groups.find(group => group.key === params.get("kind") && group.items.length) ?? groups.find(group => group.items.length);
  const entries = (current?.items ?? []).map(item => {
    const more = details[item.id], paper = suggestedPaper(item);
    return {
      key: item.id, item, href: paperLocation(item.id, here), reason: reasonOf(item, names), loading: more === "loading",
      paper: more && typeof more === "object" ? { ...paper, authors: paper.authors.length ? paper.authors : more.authors, abstract: more.abstract, venue: paper.venue || more.venue, url: paper.url || more.url, pdf_url: more.pdf_url, sources: more.sources } : paper,
    };
  });
  return <main className="desk rec-page">
    <header className="desk-bar">
      <h1>论文推荐</h1>
      {data?.papers.length ? <span className="desk-count">根据你收藏的 {data.papers.length} 篇论文挑选</span> : null}
      {data ? <div className="desk-tools">
        {hidden.length ? <button type="button" className="desk-link" onClick={() => hide([])}>恢复不感兴趣的 {hidden.length} 篇</button> : null}
        <Button icon={<ReloadOutlined />} loading={refreshing} onClick={() => setRequest(value => ({ seq: value.seq + 1, refresh: true }))}>{refreshing ? "正在找新论文" : "找新论文"}</Button>
      </div> : null}
    </header>
    {error ? <Alert type="error" showIcon message={error} action={<Button size="small" onClick={() => setRequest(value => ({ seq: value.seq + 1, refresh: false }))}>重试</Button>} /> : null}
    {!keys.length ? <div className="rec-empty"><Empty description="先收藏几篇论文，这里会根据它们推荐下一篇读什么。" /><Link to={`/w/${id}/search`}>去搜索论文</Link></div>
      : !data ? error ? null : <Skeleton active paragraph={{ rows: 8 }} />
      : <>
        <div className="rec-kinds" role="tablist" aria-label="推荐类型">{groups.map(({ key, name, meaning, items }) => <button key={key} type="button" role="tab" aria-selected={key === current?.key} disabled={!items.length} onClick={() => patch({ kind: key })}>
          <KindFigure kind={key} /><span><b>{name}<em>{items.length}</em></b><small>{meaning}</small></span></button>)}</div>
        {data.papers.length > 1 ? <div className="rec-basis" role="group" aria-label="只看和某篇论文有关的推荐"><span>只看和这篇有关的</span>
          <button type="button" className={`chip${basis ? "" : " is-on"}`} aria-pressed={!basis} onClick={() => patch({ paper: "" })}>不限</button>
          {data.papers.map(paper => <button key={paper.id} type="button" className={`chip${paper.id === basis ? " is-on" : ""}`} aria-pressed={paper.id === basis} title={paper.title} onClick={() => patch({ paper: paper.id === basis ? "" : paper.id })}>{names.get(paper.id)}</button>)}</div> : null}
        {current ? <PaperBrowser key={current.key} label={current.name} entries={entries}
          quick={({ paper }) => <CollectButton paper={paper} iconOnly />}
          about={({ item }) => <Reasons item={item} names={names} onOpen={() => complete(item)} />}
          actions={({ paper, item }) => <><CollectButton paper={paper} compact />
            <button type="button" className="desk-link rec-dismiss" onClick={() => hide([...hidden, item.id])} title="不再推荐这篇"><CloseOutlined aria-hidden />不感兴趣</button></>} />
          : <div className="rec-empty"><Empty description={refreshing ? "正在根据你的论文查找，找到后会显示在这里。" : known.length ? "这里的推荐都标记过不感兴趣。" : "还没有找到可以推荐的论文。"} /></div>}
      </>}
  </main>;
}
