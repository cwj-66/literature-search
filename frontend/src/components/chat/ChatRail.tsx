import type { ReactNode } from "react";
import { MenuFoldOutlined, MenuUnfoldOutlined, PlusOutlined } from "@ant-design/icons";
import { useCollapsed } from "../../hooks";

/** The column of saved conversations. Pages show it only once there is something to list. */
export function ChatRail({ label, storageKey, disabled, onCreate, children }: {
  label: string; storageKey: string; disabled?: boolean; onCreate: () => void; children: ReactNode;
}) {
  const [collapsed, toggle] = useCollapsed(storageKey);
  const fold = collapsed ? "展开对话列表" : "收起对话列表";
  return <aside className={`chat-rail${collapsed ? " is-collapsed" : ""}`} aria-label={label}>
    <div className="chat-rail-top">
      <button type="button" className="chat-rail-new" aria-label="新建对话" title="新建对话" disabled={disabled} onClick={onCreate}><PlusOutlined aria-hidden />{collapsed ? null : <span>新建对话</span>}</button>
      <button type="button" className="side-collapse" aria-expanded={!collapsed} aria-label={fold} title={fold} onClick={toggle}>{collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}</button>
    </div>
    {collapsed ? null : children}
  </aside>;
}
