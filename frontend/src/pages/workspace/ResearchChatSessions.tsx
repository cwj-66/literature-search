import { pageTitle } from "../../presentation";
import { useEffect, useRef, useState } from "react";
import { Alert, Button, Dropdown, Input, Modal, message } from "antd";
import { CopyOutlined, DeleteOutlined, EllipsisOutlined, ExportOutlined, PushpinFilled, SearchOutlined } from "@ant-design/icons";
import { useSearchParams } from "react-router-dom";
import { RenameDialog } from "../../components/RenameDialog";
import { LiquidSelector } from "../../glass/LiquidSelector";
import { ChatRail } from "../../components/chat/ChatRail";
import { exportChat, useResearchChats, type ResearchChat } from "../../researchChats";
import { ResearchConversation } from "./ResearchConversation";

const NEW = "new";
/** Below this many conversations the list is quicker to read than to search. */
const SEARCH_FROM = 9;
const blankChat = (selectedIds: string[] = []): ResearchChat => ({ id: crypto.randomUUID(), title: "新对话", createdAt: Date.now(), updatedAt: Date.now(), selectedIds, turns: [] });

export function ResearchChatSessions({ id, name }: { id: string; name: string }) {
  const store = useResearchChats(id, name);
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState("");
  const [showArchived, setArchived] = useState(false);
  const [busy, setBusy] = useState(false);
  const [renameId, setRenameId] = useState<string | null>(null);
  const [messageApi, context] = message.useMessage();
  // A new conversation stays on this page only. It is saved together with its first question.
  const [blank, setBlank] = useState(() => blankChat(params.get("papers")?.split(",").filter(Boolean)));
  const started = useRef(blank);
  const archivedCount = store.chats.filter(chat => chat.archived).length;
  const wanted = params.get("conversation");
  const requested = store.chats.find(chat => chat.id === wanted);
  const archived = requested ? !!requested.archived : showArchived && archivedCount > 0;
  const listed = store.chats.filter(chat => !!chat.archived === archived)
    .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  const visible = listed.filter(chat =>
    `${chat.title}\n${chat.turns.map(turn => `${turn.question}\n${turn.task?.answer ?? ""}`).join("\n")}`.toLowerCase().includes(query.trim().toLowerCase()));
  const active = requested
    ?? (wanted === NEW || params.has("papers") ? store.chats.find(chat => chat.id === blank.id) : listed[0]);
  const renaming = store.chats.find(chat => chat.id === renameId);
  function open(id: string, replace = false) { setArchived(false); setQuery(""); setParams({ conversation: id }, { replace }); }
  function startNew() {
    if (!active) return; // Already on a new one; keep what was typed.
    const next = blankChat();
    started.current = next; setBlank(next); open(NEW);
  }
  function duplicate(source: ResearchChat) {
    const chat: ResearchChat = { ...blankChat([...source.selectedIds]), title: `${source.title.slice(0, 110)}（副本）`, titleEdited: true,
      turns: source.turns.map(turn => turn.pending || turn.task?.status === "waiting"
        ? { id: turn.id, question: turn.question, request: turn.request, note: "原对话的未完成任务未复制，可重试原问题。" }
        : structuredClone(turn)) };
    store.update(chat); open(chat.id);
  }
  function write(changes: Partial<ResearchChat>) {
    if (active) { patch(active, changes); return; }
    started.current = { ...started.current, ...changes };
    if (!started.current.turns.length) return;
    store.update(started.current); open(started.current.id, true);
  }
  /** A chat that leaves the list must not lend its id to the next question. */
  function leave(chat: ResearchChat) {
    if (chat.id === blank.id) { const next = blankChat(); started.current = next; setBlank(next); }
    if (active?.id === chat.id) setParams({});
  }
  useEffect(() => { document.title = pageTitle(`${active?.title ?? "检索助手"} - ${name}`); }, [active?.title, name]);
  function patch(chat: ResearchChat, changes: Partial<ResearchChat>) { store.patch(chat.id, changes); }
  function remove(chat: ResearchChat) {
    Modal.confirm({ title: `删除对话「${chat.title}」？`, content: "删除聊天记录和本对话的资料选择。工作区中的论文会保留。此操作无法撤销。",
      okText: "删除对话", cancelText: "取消", okButtonProps: { danger: true },
      onOk: async () => { try { await store.remove(chat); leave(chat); }
        catch (err) { messageApi.error(err instanceof Error ? err.message : "删除失败"); throw err; } } });
  }
  function action(key: string, chat: ResearchChat) {
    if (key === "rename") setRenameId(chat.id);
    if (key === "pin") patch(chat, { pinned: !chat.pinned });
    if (key === "export") exportChat(chat, name);
    if (key === "copy") duplicate(chat);
    if (key === "archive") { patch(chat, { archived: !chat.archived }); leave(chat); }
    if (key === "delete") remove(chat);
  }
  return <div className="research-layout">
    {context}
    <ChatRail label="检索对话列表" storageKey="sg-research-chats" disabled={!store.ready || busy} onCreate={startNew}>
      {store.chats.length >= SEARCH_FROM || query ? <Input allowClear prefix={<SearchOutlined />} aria-label="搜索研究对话" placeholder="搜索对话" value={query} onChange={e => setQuery(e.target.value)} /> : null}
      {archivedCount ? <LiquidSelector id="research-chat-filter" label="对话分类" className="research-chat-filter" size="sm" stretch value={archived ? "archived" : "active"}
        onChange={value => { if (busy) return; setArchived(value === "archived"); setParams({}); }}
        items={[{ key: "active", label: "对话", disabled: busy }, { key: "archived", label: `归档 ${archivedCount}`, disabled: busy }]} /> : null}
      <div className="research-chat-list">{!active && store.ready ? <div className="research-chat-row is-active"><button type="button" className="research-chat-open" aria-current="true">新对话</button></div> : null}{visible.map(chat => <div className={`research-chat-row${active?.id === chat.id ? " is-active" : ""}`} key={chat.id}>
        <button type="button" className="research-chat-open" disabled={busy} aria-current={active?.id === chat.id ? "true" : undefined} title={chat.title} onClick={() => setParams({ conversation: chat.id })}>
          {chat.pinned ? <PushpinFilled className="research-pin" aria-label="已置顶" /> : null}{chat.title}
        </button>
        <Dropdown trigger={["click"]} menu={{ onClick: item => action(item.key, chat), items: [
          { key: "rename", label: "重命名", disabled: !store.ready },
          { key: "pin", label: chat.pinned ? "取消置顶" : "置顶", disabled: !store.ready },
          { key: "copy", label: "复制为新对话", icon: <CopyOutlined />, disabled: busy || !store.ready || chat.turns.some(t => t.pending) },
          { key: "export", label: "导出 Markdown", icon: <ExportOutlined /> },
          { type: "divider" },
          { key: "archive", label: chat.archived ? "恢复对话" : "归档", disabled: busy || !store.ready || chat.turns.some(t => t.pending) },
          { key: "delete", label: "删除对话", icon: <DeleteOutlined />, danger: true, disabled: busy || !store.ready || chat.turns.some(t => t.pending) },
        ] }}>
          <button type="button" className="research-chat-more" aria-label={`对话操作：${chat.title}`} title="对话操作"><EllipsisOutlined /></button>
        </Dropdown>
      </div>)}{!visible.length && query ? <p className="small-print">没有匹配的对话</p> : null}</div>
    </ChatRail>
    <section className="research-conversation-main">
      {store.error ? <Alert type="warning" showIcon message={store.error} action={<Button size="small" onClick={store.retry}>重试同步</Button>} /> : null}
      {active?.archived ? <Alert type="info" message="这是已归档的对话，恢复后可继续研究。" action={<Button size="small" disabled={!store.ready} onClick={() => { patch(active, { archived: false }); setArchived(false); }}>恢复对话</Button>} /> : null}
      <ResearchConversation key={active && active.id !== blank.id ? `${active.id}:${store.ready}` : blank.id} id={id} chat={active ?? blank} onBusy={setBusy} disabled={!store.ready || !!active?.archived} onChange={write} />
    </section>
    <RenameDialog open={!!renaming} title="重命名对话" label="对话名称" value={renaming?.title ?? ""} maxLength={120}
      onClose={() => setRenameId(null)} onSave={title => { if (renaming) patch(renaming, { title, titleEdited: true }); }} />
  </div>;
}
