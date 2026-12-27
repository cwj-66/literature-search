import { pageTitle, formatMessageTime } from "../presentation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Checkbox, Dropdown, Input, Modal, Skeleton, message as notification } from "antd";
import { DeleteOutlined, DoubleLeftOutlined, DoubleRightOutlined, EditOutlined, EllipsisOutlined, ExportOutlined, SearchOutlined } from "@ant-design/icons";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { askConversation, createConversation, deleteConversation, fetchConversation, listConversations, prepareWorkspace, updateConversation } from "../api";
import { Answer, ReviewList, reviewBadge } from "../components/studio/AskView";
import { AssistantBubble, AssistantMark, UserBubble } from "../components/ChatMessages";
import { ChatRail } from "../components/chat/ChatRail";
import { Composer, JumpToLatest } from "../components/chat/Composer";
import { LiveAnswer } from "../components/chat/Reveal";
import { ProcessRow } from "../components/chat/ProcessRow";
import { useFollow } from "../components/chat/useFollow";
import { RenameDialog } from "../components/RenameDialog";
import { useCollapsed } from "../hooks";
import type { Project } from "../projects";
import type { Conversation, ConversationSummary } from "../types";
import { workspacePaperPath } from "../workspace";
import { MissingWorkspace, useWorkspaceProject } from "./workspace/shared";

const LIMIT = 40;
/** Up to this many papers the whole list fits on screen, so it needs no search box. */
const FILTER_FROM = 9;
const NEW = "new";
const QUESTIONS = [
  ["研究动机", "作者为什么研究这个问题？现有方法有什么不足？"],
  ["研究方法", "作者具体怎么做？为什么这样设计？创新点是什么？"],
  ["实验与证据", "实验如何支持作者的观点？结果能说明什么，又不能证明什么？"],
  ["批判性分析", "这个方法有什么潜在局限？请区分作者明确说明的局限与基于证据的分析。"],
  ["跨论文比较", "这些论文在方法、假设和证据上有哪些共同点、差异或观点冲突？"],
  ["延伸研究", "基于这些方法和现有边界，还有什么值得验证的研究问题？请提出设想和验证方案。"],
];
const errorText = (err: unknown) => err instanceof Error ? err.message : "操作失败，请重试";

function exportConversation(project: Project, thread: Conversation) {
  const lines = [`# ${thread.title}`, "", `工作区：${project.name}`, ""];
  for (const message of thread.messages) {
    lines.push(`## ${message.question}`, "", `论文范围：${message.papers.map(p => p.title).join("；")}`, "", message.response?.answer ?? message.error ?? "回答生成中", "");
    for (const evidence of message.response?.evidence ?? []) lines.push(`> [${evidence.evidence_id}] ${message.papers.find(p => p.paper_id === evidence.paper_id)?.title ?? evidence.paper_id}：${evidence.quote}`, "");
  }
  const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" }));
  const a = document.createElement("a"); a.href = url; a.download = `${thread.title.replace(/[<>:"/\\|?*]/g, "_").slice(0, 50)}.md`; a.click(); URL.revokeObjectURL(url);
}

export default function StudioPage() {
  const { id, project } = useWorkspaceProject();
  return project ? <Studio key={id} project={project} /> : <MissingWorkspace />;
}

function Studio({ project }: { project: Project }) {
  const id = project.id;
  const [params, setParams] = useSearchParams();
  const currentId = params.get("chat") ?? "";
  const [items, setItems] = useState<ConversationSummary[]>([]);
  const [thread, setThread] = useState<Conversation | null>(null);
  const [ready, setReady] = useState(false);
  // A new conversation exists only here until its first question; by default it covers every paper.
  const [scope, setScope] = useState<string[] | null>(() => params.get("papers")?.split(",").map(item => item.trim()).filter(Boolean).slice(0, LIMIT) ?? null);
  const [first, setFirst] = useState<{ chat: string; question: string } | null>(null);
  const [renaming, setRenaming] = useState<ConversationSummary | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const activeId = useRef(currentId);
  activeId.current = currentId;
  const open = (chat: string, replace = false) => setParams(chat ? { chat } : {}, { replace });
  const seeded = params.has("papers");
  const blank = useMemo<Conversation>(() => ({ id: "", workspace_id: id, title: "新对话", paper_ids: scope ?? Object.keys(project.papers).slice(0, LIMIT), created_at: "", updated_at: "", messages: [] }), [id, project.papers, scope]);
  const papersKey = Object.keys(project.papers).sort().join("|");
  const viewing = Boolean(currentId && thread?.id === currentId);
  useEffect(() => { document.title = pageTitle(`${project.name} - 论文研究助手`); }, [project.name]);
  useEffect(() => {
    const controller = new AbortController();
    let alive = true;
    setError("");
    (async () => {
      try {
        await prepareWorkspace(id, project.name, Object.keys(project.papers), controller.signal);
        const list = await listConversations(id, controller.signal);
        if (!alive) return;
        setItems(list);
        setReady(true);
        if (seeded) open(NEW, true);
        else if (activeId.current !== NEW && !list.some(item => item.id === activeId.current)) open(list[0]?.id ?? "", true);
      } catch (err) { if (alive) setError(errorText(err)); }
    })();
    return () => { alive = false; controller.abort(); };
  }, [id, project.name, papersKey, retry]);
  useEffect(() => {
    setThread(value => value?.id === currentId ? value : null);
    if (!currentId || currentId === NEW || !ready) return;
    const controller = new AbortController();
    fetchConversation(id, currentId, controller.signal).then(value => { if (!controller.signal.aborted) setThread(value); })
      .catch(err => { if (!controller.signal.aborted) setError(errorText(err)); });
    return () => controller.abort();
  }, [id, currentId, ready]);

  function changed(value: Conversation) {
    if (activeId.current === value.id) setThread(value);
    setItems(list => [value, ...list.filter(item => item.id !== value.id)].sort((a, b) => b.updated_at.localeCompare(a.updated_at)));
  }
  async function start(question: string, papers: string[]) {
    const value = await createConversation(id, papers);
    setItems(list => [value, ...list]); setThread(value); setFirst({ chat: value.id, question }); setScope(null);
    open(value.id, true);
  }
  async function exportChat(value: ConversationSummary) {
    try { exportConversation(project, thread?.id === value.id ? thread : await fetchConversation(id, value.id)); }
    catch (err) { setError(errorText(err)); }
  }
  async function remove(value: ConversationSummary) {
    try {
      await deleteConversation(id, value.id);
      const rest = items.filter(item => item.id !== value.id);
      setItems(rest);
      if (currentId === value.id) open(rest[0]?.id ?? "");
    } catch (err) { setError(errorText(err)); }
  }
  function act(key: string, value: ConversationSummary) {
    if (key === "rename") setRenaming(value);
    if (key === "export") void exportChat(value);
    if (key === "delete") Modal.confirm({ title: `删除对话「${value.title}」？`, content: "对话中的问答记录会一起删除，无法撤销。工作区中的论文会保留。",
      okText: "删除对话", cancelText: "取消", okButtonProps: { danger: true }, onOk: () => remove(value) });
  }
  const fresh = ready && (!currentId || currentId === NEW);
  return <div className="studio-layout">
    <ChatRail label="已保存的对话" storageKey="sg-studio-chats" disabled={!ready} onCreate={() => { setScope(null); open(NEW); }}>
      <div className="research-chat-list">{fresh ? <div className="research-chat-row is-active"><button type="button" className="research-chat-open" aria-current="true">新对话</button></div> : null}{items.map(item => <div key={item.id} className={`research-chat-row${item.id === currentId ? " is-active" : ""}`}>
        <button type="button" className="research-chat-open" aria-current={item.id === currentId ? "true" : undefined}
          title={`${item.title}\n${item.paper_ids.length} 篇论文，${formatMessageTime(item.updated_at)}`} onClick={() => open(item.id)}>{item.title}</button>
        <Dropdown trigger={["click"]} menu={{ onClick: ({ key }) => act(key, item), items: [
          { key: "rename", label: "重命名", icon: <EditOutlined /> },
          { key: "export", label: "导出 Markdown", icon: <ExportOutlined /> },
          { type: "divider" },
          { key: "delete", label: "删除对话", icon: <DeleteOutlined />, danger: true },
        ] }}><button type="button" className="research-chat-more" aria-label={`对话操作：${item.title}`} title="对话操作"><EllipsisOutlined /></button></Dropdown>
      </div>)}</div>
    </ChatRail>
    {viewing && thread ? <ConversationView key={currentId} project={project} thread={thread} first={first?.chat === currentId ? first.question : undefined} onFirst={() => setFirst(null)} onChange={changed} />
      : fresh ? <ConversationView key={NEW} project={project} thread={blank} onStart={start} onChange={value => setScope(value.paper_ids)} />
      : <section className="studio-chat" aria-label="研究对话">
        {error ? <Alert type="error" showIcon message={error} action={<Button size="small" onClick={() => { setError(""); setRetry(v => v + 1); }}>重试</Button>} /> : <div className="studio-chat-empty"><Skeleton active /></div>}
      </section>}
    <RenameDialog open={!!renaming} title="重命名对话" label="对话名称" value={renaming?.title ?? ""} maxLength={120}
      onClose={() => setRenaming(null)} onSave={async title => { if (renaming) changed(await updateConversation(id, renaming.id, { title })); }} />
  </div>;
}

function ConversationView({ project, thread, first, onFirst, onStart, onChange }: {
  project: Project; thread: Conversation; /** Question to send as soon as the conversation opens. */ first?: string; onFirst?: () => void;
  /** Given for a conversation that is not saved yet: creates it and hands over the question. */ onStart?: (question: string, papers: string[]) => Promise<void>;
  onChange: (value: Conversation) => void;
}) {
  const [question, setQuestion] = useState(first ?? "");
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const controller = useRef<AbortController | null>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const follow = useFollow(logRef, threadRef);
  const [messageApi, messageContext] = notification.useMessage();
  const location = useLocation();
  const here = location.pathname + location.search;
  const entries = Object.entries(project.papers);
  const picked = thread.paper_ids.filter(id => Boolean(project.papers[id]));
  const pending = thread.messages.some(message => message.status === "pending");
  const disabled = busy || pending;
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    if (!first) return;
    const timer = window.setTimeout(() => { onFirst?.(); void ask(first); }, 0);
    return () => window.clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (!pending) return;
    const abort = new AbortController();
    let timer = window.setTimeout(poll, 2000);
    async function poll() {
      try { const value = await fetchConversation(project.id, thread.id, abort.signal); if (!abort.signal.aborted) onChange(value); }
      catch (err) { if (!abort.signal.aborted) setError(errorText(err)); }
      if (!abort.signal.aborted) timer = window.setTimeout(poll, 3000);
    }
    return () => { abort.abort(); window.clearTimeout(timer); };
  }, [project.id, thread.id, pending]);

  async function save(paper_ids: string[]) {
    if (disabled) return;
    if (onStart) { onChange({ ...thread, paper_ids }); return; }
    setBusy(true); setError("");
    try { onChange(await updateConversation(project.id, thread.id, { paper_ids })); }
    catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }
  async function ask(prompt?: string) {
    const text = (prompt ?? question).trim();
    if (!text || disabled || !picked.length) return;
    follow.pin();
    const abort = new AbortController(); controller.current = abort;
    setBusy(true); setError("");
    if (onStart) {
      setQuestion(text);
      try { await onStart(text, picked); } catch (err) { setError(errorText(err)); setBusy(false); }
      return;
    }
    // The request returns with the finished answer. Until then the saved question shows in the conversation.
    const show = (value: Conversation) => { if (abort.signal.aborted) return; onChange(value); setQuestion(current => current.trim() === text ? "" : current); };
    const early = window.setInterval(() => {
      fetchConversation(project.id, thread.id, abort.signal).then(value => {
        if (value.messages.length > thread.messages.length) { window.clearInterval(early); show(value); }
      }).catch(() => undefined);
    }, 700);
    try {
      await askConversation(project.id, thread.id, text, picked, crypto.randomUUID(), abort.signal);
      show(await fetchConversation(project.id, thread.id, abort.signal));
    } catch (err) { if (!abort.signal.aborted) setError(`${errorText(err)}。可重新打开对话确认保存结果。`); }
    finally { window.clearInterval(early); if (!abort.signal.aborted) setBusy(false); }
  }
  async function copy(text: string) {
    try { await navigator.clipboard.writeText(text); messageApi.success("已复制"); }
    catch { messageApi.error("复制失败，请选择文字后复制"); }
  }
  return <div className="studio-thread">
    {messageContext}
    <section className="studio-chat" aria-label="研究对话">
      {error ? <Alert type="error" showIcon message={error} /> : null}
      <div className="studio-log assistant-log" ref={logRef} onClickCapture={follow.quiet}>
        <div className="studio-log-inner assistant-thread" ref={threadRef}>
          {!thread.messages.length && !busy ? <div className="chat-welcome">
            <AssistantMark large />
            <h2>{picked.length ? `围绕这 ${picked.length} 篇论文提问` : entries.length ? "先勾选要研究的论文" : "先把论文加入文献库"}</h2>
            <p>回答只使用勾选的论文，引用可以打开原文。</p>
            <div className="chat-suggestions is-six" role="group" aria-label="研究问题示例">
            {QUESTIONS.map(([label, prompt], index) => {
              const short = label === "跨论文比较" && picked.length < 2;
              return <button key={label} type="button" style={{ ["--i" as string]: index }} disabled={disabled || !picked.length || short} title={short ? "至少勾选 2 篇论文" : undefined} onClick={() => void ask(prompt)}><strong>{label}</strong><span>{prompt}</span></button>;
            })}
            </div>
          </div> : null}
          {thread.messages.map(message => {
            const titles = new Map(message.papers.map(paper => [paper.paper_id, paper.title]));
            const paths = new Map(message.papers.map(paper => [paper.paper_id, workspacePaperPath(project.id, paper.id, here)]));
            const cited = new Set(message.response?.answer.match(/E\d+/g) ?? []).size;
            return <article key={message.id} className="qa-turn assistant-pair">
              <UserBubble time={message.created_at} onCopy={() => void copy(message.question)}>{message.question}</UserBubble>
              <AssistantBubble time={message.created_at} thinking={message.status === "pending"} onCopy={message.response ? () => void copy(message.response!.answer.replace(/\[(E\d+)\]/g, (_match, id) => {
                const index = message.response!.evidence.findIndex(item => item.evidence_id === id);
                return index < 0 ? "" : `〔来源 ${index + 1}〕`;
              })) : undefined}>
                <ProcessRow live={message.status === "pending"} liveLabel="正在检索所选论文并组织回答" steps={[]}
                  startedAt={message.status === "pending" ? Date.parse(message.created_at) : undefined}
                  summary={`依据 ${message.papers.length} 篇论文${cited ? `，引用 ${cited} 处原文` : ""}`}
                  badge={message.response ? reviewBadge(message.response) : undefined}>
                  <div className="process-block"><h4>本次回答范围</h4><ul>{message.papers.map(paper => <li key={paper.id}>{paper.title}</li>)}</ul></div>
                  {message.response ? <ReviewList response={message.response} /> : null}
                </ProcessRow>
                {message.status === "pending" ? <p className="small-print">可以离开页面，回答完成后会自动保存。</p> : message.error ? <Alert type="error" showIcon message={message.error} /> : null}
                <LiveAnswer pending={message.status === "pending"} text={message.response?.answer ?? ""}>{text => <Answer text={text} response={message.response!} titles={titles} paths={paths} from={here} />}</LiveAnswer>
              </AssistantBubble>
            </article>;
          })}
          {busy && !pending ? <div className="process-row is-live" role="status"><div className="process-live"><span className="process-spinner" aria-hidden="true" /><span className="process-shimmer">正在提交问题</span></div></div> : null}
        </div>
      </div>
      <div className="chat-dock">
        <JumpToLatest show={follow.behind} onJump={follow.jump} />
        <Composer value={question} onChange={setQuestion} onSubmit={() => void ask()} label="问题"
          placeholder={picked.length ? `针对已勾选的 ${picked.length} 篇论文提问` : entries.length ? "先勾选论文" : "先把论文加入文献库"}
          autoFocus disabled={disabled || !picked.length} canSend={!disabled && !!question.trim() && picked.length > 0} />
      </div>
    </section>
    <PaperRail picked={picked} disabled={disabled} entries={entries} filter={filter} onFilter={setFilter} missing={thread.paper_ids.length !== picked.length} onSelectMany={ids => void save(ids)} onToggle={id => void save(picked.includes(id) ? picked.filter(ref => ref !== id) : [...picked, id])} />
  </div>;
}

function PaperRail({ picked, disabled, entries, filter, onFilter, onToggle, onSelectMany, missing }: {
  picked: string[]; disabled: boolean; entries: [string, Project["papers"][string]][]; filter: string; onFilter: (value: string) => void;
  onToggle: (id: string) => void; onSelectMany: (ids: string[]) => void; missing?: boolean;
}) {
  const [collapsed, toggle] = useCollapsed("sg-studio-papers");
  const visible = entries.filter(([, item]) => `${item.paper.title} ${item.paper.year ?? ""}`.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase()));
  const allIds = entries.slice(0, LIMIT).map(([id]) => id);
  const allPicked = allIds.length > 0 && allIds.every(id => picked.includes(id));
  return <aside className={`studio-papers${collapsed ? " is-collapsed" : ""}`} aria-label="回答所用论文">
    <div className="rail-head">
      {collapsed ? null : <Checkbox checked={allPicked} indeterminate={!allPicked && picked.length > 0} disabled={disabled || !allIds.length} title={entries.length > LIMIT ? `一次最多 ${LIMIT} 篇` : undefined}
        onChange={() => onSelectMany(allPicked ? [] : allIds)}>参考论文 {picked.length}/{entries.length}</Checkbox>}
      <button type="button" className="side-collapse" aria-expanded={!collapsed} aria-label={collapsed ? "展开论文列表" : "收起论文列表"} title={collapsed ? "展开论文列表" : "收起论文列表"} onClick={toggle}>{collapsed ? <DoubleLeftOutlined /> : <DoubleRightOutlined />}</button>
    </div>
    {collapsed ? <span className="studio-paper-count">{picked.length}</span> : <>
      {!entries.length ? <p>当前工作区还没有论文。<Link relative="path" to="../library">先添加论文</Link></p> : <>
        {entries.length >= FILTER_FROM ? <Input allowClear prefix={<SearchOutlined aria-hidden />} aria-label="查找对话可选论文" placeholder="查找标题或年份" value={filter} onChange={event => onFilter(event.target.value)} /> : null}
        <ul className="studio-paper-list">{visible.map(([id, item]) => <li key={id} className={picked.includes(id) ? "is-picked" : ""}><Checkbox checked={picked.includes(id)} disabled={disabled || (!picked.includes(id) && picked.length >= LIMIT)} onChange={() => onToggle(id)}><span className="studio-paper-title" title={item.paper.title}>{item.paper.title}</span></Checkbox></li>)}</ul>
        {!visible.length ? <p className="muted">没有匹配的论文。</p> : null}
      </>}
      {missing ? <Alert type="warning" showIcon message="部分论文已移出工作区，不会再参与检索；历史回答及其引用仍保留。" /> : null}
    </>}
  </aside>;
}
