import { useState, type ReactNode } from "react";
import { LiquidSelector } from "../glass/LiquidSelector";
import { Dropdown } from "antd";
import { ApartmentOutlined, BookOutlined, CheckOutlined, EditOutlined, FileSearchOutlined, FundProjectionScreenOutlined, HomeOutlined, MenuFoldOutlined, MenuUnfoldOutlined, MessageOutlined, SearchOutlined, SettingOutlined, ShareAltOutlined } from "@ant-design/icons";
import { Link } from "react-router-dom";
import { WorkspaceRenameDialog } from "./WorkspaceRenameDialog";
import { useCollapsed } from "../hooks";
import { useProjects, type Project } from "../projects";
import type { WorkspaceSection } from "../workspace";
const NAV = [
  { section: "home", label: "首页", path: "home", icon: <HomeOutlined /> },
  { section: "assistant", label: "检索助手", path: "research", icon: <FileSearchOutlined /> },
  { section: "search", label: "论文搜索", path: "search", icon: <SearchOutlined /> },
  { section: "compare", label: "论文推荐", path: "compare", icon: <ShareAltOutlined /> },
  { section: "library", label: "文献库", path: "library", icon: <BookOutlined /> },
  { section: "graph", label: "知识图谱", path: "graph", icon: <ApartmentOutlined /> },
  { section: "studio", label: "论文研究助手", path: "studio", icon: <MessageOutlined /> },
  { section: "fields", label: "研究领域", path: "fields", icon: <FundProjectionScreenOutlined /> },
];
export function WorkspaceFrame({ project, section, children }: { project: Project; section: WorkspaceSection; children: ReactNode }) {
  const { projects: list } = useProjects();
  const [renaming, setRenaming] = useState(false);
  const [collapsed, toggleCollapsed] = useCollapsed("sg-nav-collapsed");
  const path = NAV.find(item => item.section === section)?.path ?? "home";
  return <div data-section={section} className={`ws-frame scholar-frame${section === "reading" ? " scholar-reading" : ""}`}>
    <aside className={`scholar-sidebar${collapsed ? " is-collapsed" : ""}`}>
      <button type="button" className="side-collapse" aria-expanded={!collapsed} aria-label={collapsed ? "展开导航" : "收起导航"} title={collapsed ? "展开导航" : "收起导航"} onClick={toggleCollapsed}>{collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}</button>
      <Link to="/" className="scholar-brand" title="返回工作区列表" aria-label="文献检索，返回工作区列表"><span className="scholar-symbol"><ShareAltOutlined /></span><span><b>文献检索</b></span></Link>
      <Dropdown trigger={["click"]} menu={{
        onClick: ({ key }) => { if (key === "rename") setRenaming(true); },
        items: [
          ...list.map(item => ({ key: item.id, icon: item.id === project.id ? <CheckOutlined /> : <span className="ws-switch-gap" />, label: <Link to={`/w/${item.id}/${path}`}>{item.name}</Link> })),
          { type: "divider" as const },
          { key: "rename", icon: <EditOutlined />, label: "重命名当前工作区" },
        ],
      }}><button type="button" className="ws-switcher" aria-label={`当前工作区：${project.name}`} title={project.name}>
        <span className="ws-switcher-mark" aria-hidden>{Array.from(project.name.trim())[0] ?? "研"}</span>
        <span className="ws-switcher-name">{project.name}</span>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4.5 6.5 3.5 3.5 3.5-3.5" /></svg>
      </button></Dropdown>
      <LiquidSelector id="workspace-nav" label="工作台导航" className="ws-nav" variant="rail" axis="auto" value={section === "reading" ? "library" : section}
        items={NAV.map(item => ({ key: item.section, href: `/w/${project.id}/${item.path}`, title: item.label, icon: item.icon, label: item.label }))} />
      <div className="scholar-side-footer"><Link to="/settings" aria-label="设置"><SettingOutlined /><span>设置</span></Link></div>
    </aside>
    <div className="scholar-content"><div id="main" tabIndex={-1} className="ws-main">{children}</div></div>
    <WorkspaceRenameDialog project={renaming ? project : null} onClose={() => setRenaming(false)} />
  </div>;
}
