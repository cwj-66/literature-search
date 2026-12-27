import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Input } from "antd";
import { ClockCircleOutlined, CloseOutlined, SearchOutlined } from "@ant-design/icons";
import { FIRST_QUERY, recentSearches, saveSearches } from "../searchView";

/** Known subjects. The sources match English far better, so each one searches its English name. */
const TOPICS: [string, string][] = [
  ["检索增强生成", FIRST_QUERY], ["思维链推理", "Chain-of-Thought Reasoning"], ["工具调用", "Tool Learning"],
  ["多智能体协作", "Multi-Agent Collaboration"], ["幻觉检测", "Hallucination Detection"], ["图神经网络", "Graph Neural Networks"],
  ["查询改写", "Query Rewriting"], ["稠密检索", "Dense Retrieval"], ["结果重排序", "Passage Reranking"], ["图检索增强", "GraphRAG"],
  ["指令微调", "Instruction Tuning"], ["长上下文", "Long-Context Language Models"], ["模型评测", "Language Model Evaluation"],
  ["智能体记忆", "Agent Memory"], ["任务规划", "Language Agent Planning"], ["网页操作", "Web Agents"],
  ["知识图谱补全", "Knowledge Graph Completion"], ["视觉语言模型", "Vision-Language Models"], ["扩散模型", "Diffusion Models"], ["推荐系统", "Recommender Systems"],
];
const MATCHES = 6;

interface Option { query: string; label: string; past: boolean }

/** The search field. Clicking it opens what was searched before; typing narrows that down and adds matching subjects. */
export function SearchBox({ value, query, busy, onChange, onSearch }: {
  value: string; /** What the page shows now. */ query: string; busy: boolean; onChange: (value: string) => void; onSearch: (query: string) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [recent, setRecent] = useState(recentSearches);
  const [marked, setMarked] = useState(-1);
  const typed = value.trim() !== query ? value.trim().toLocaleLowerCase() : "";
  const options = useMemo<Option[]>(() => {
    const has = (text: string) => text.toLocaleLowerCase().includes(typed);
    const past = recent.filter(has).map(word => ({ query: word, label: word, past: true }));
    if (!typed) return past;
    const known = new Set(past.map(item => item.query));
    return [...past, ...TOPICS.filter(([label, text]) => !known.has(text) && (has(label) || has(text))).map(([label, text]) => ({ query: text, label, past: false }))].slice(0, MATCHES);
  }, [recent, typed]);
  const shown = open && options.length > 0;

  const show = () => { if (!open) { setRecent(recentSearches()); setMarked(-1); setOpen(true); } };
  const close = () => { setOpen(false); setMarked(-1); };
  function go(text: string) {
    if (!text.trim()) return;
    close(); onChange(text); onSearch(text);
  }
  function forget(list: string[]) { saveSearches(list); setRecent(list); setMarked(-1); }
  function onKeyDown(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") { if (open) { event.preventDefault(); close(); } return; }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    if (!open) { show(); return; }
    if (options.length) setMarked(at => event.key === "ArrowDown" ? (at + 1) % options.length : (at <= 0 ? options.length : at) - 1);
  }
  return <div ref={root} className="sbox" role="search" onKeyDown={onKeyDown}
    onBlur={event => { if (!root.current?.contains(event.relatedTarget as Node | null)) close(); }}>
    <Input.Search className="search-input" value={value} placeholder="输入研究问题、关键词或论文标题" aria-label="论文关键词" prefix={<SearchOutlined aria-hidden />}
      enterButton="检索" maxLength={300} allowClear loading={busy} autoComplete="off" autoFocus={window.matchMedia("(pointer: fine)").matches}
      role="combobox" aria-expanded={shown} aria-controls="sbox-list" aria-autocomplete="list" aria-activedescendant={marked >= 0 ? `sbox-${marked}` : undefined}
      onClick={show} onChange={event => { onChange(event.target.value); setMarked(-1); show(); }}
      onSearch={(text, _event, info) => { if (info?.source !== "clear") go(options[marked]?.query ?? text); }} />
    {/* Pressing inside must not take the focus away from the field, or the list would close first. */}
    {shown ? <div className="sbox-panel" onMouseDown={event => event.preventDefault()}>
      {options.length && !typed ? <p className="sbox-head">最近搜索<button type="button" className="desk-link" onClick={() => forget([])}>清空</button></p> : null}
      <ul id="sbox-list" role="listbox" aria-label="搜索建议">{options.map((item, i) => <li key={item.query} id={`sbox-${i}`} role="option" aria-selected={i === marked} className={i === marked ? "is-marked" : undefined}>
        <button type="button" tabIndex={-1} onClick={() => go(item.query)}>{item.past ? <ClockCircleOutlined aria-hidden /> : <SearchOutlined aria-hidden />}<span>{item.label}</span>{item.past ? null : <small>{item.query}</small>}</button>
        {item.past ? <button type="button" tabIndex={-1} className="sbox-forget" title="删除这条记录" aria-label={`删除搜索记录：${item.query}`} onClick={() => forget(recent.filter(word => word !== item.query))}><CloseOutlined aria-hidden /></button> : null}
      </li>)}</ul>
    </div> : null}
  </div>;
}
