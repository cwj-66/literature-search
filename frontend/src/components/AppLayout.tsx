import { useEffect, type ReactNode } from "react";
import { message } from "antd";
import { LiquidSelector } from "../glass/LiquidSelector";
import { AppstoreOutlined, BookOutlined, MenuFoldOutlined, MenuUnfoldOutlined, ShareAltOutlined, SearchOutlined, SettingOutlined } from "@ant-design/icons";
import { Link, useLocation } from "react-router-dom";
import { projects, useProjects } from "../projects";
import { sectionOf, workspaceContext } from "../workspace";
import { WorkspaceFrame } from "./WorkspaceFrame";
import { useCollapsed } from "../hooks";
import { useRouteScroll } from "../routeScroll";

const navigation = [
  { label: "研究工作区", href: "/", key: "home", icon: <AppstoreOutlined aria-hidden /> },
  { label: "论文搜索", href: "/search", key: "search", icon: <SearchOutlined aria-hidden /> },
  { label: "文献库", href: "/library", key: "library", icon: <BookOutlined aria-hidden /> },
  { label: "设置", href: "/settings", key: "settings", icon: <SettingOutlined aria-hidden /> },
];

export function AppLayout({ children }: { children: ReactNode }) {
  const location = useLocation();
  const active = sectionOf(location.pathname, new URLSearchParams(location.search));
  const ctx = workspaceContext(location.pathname, location.search);
  const { projects: list, storageFailed } = useProjects();
  const [notice, holder] = message.useMessage();
  useEffect(() => {
    if (storageFailed) notice.warning("浏览器无法保存工作区。请先备份笔记，刷新后可能丢失本次修改。", 8);
  }, [storageFailed, notice]);
  const project = ctx ? list.find(item => item.id === ctx.id) : undefined;
  const projectId = project?.id;
  useEffect(() => {
    if (!projectId) return;
    projects.select(projectId);
    projects.touch(projectId);
  }, [projectId]);
  useEffect(() => {
    const previous = window.history.scrollRestoration;
    window.history.scrollRestoration = "manual";
    return () => { window.history.scrollRestoration = previous; };
  }, []);
  const inside = Boolean(project && ctx);
  const captureScroll = useRouteScroll(location.pathname, location.search, location.hash, inside);
  const [shellCollapsed, toggleShell] = useCollapsed("sg-shell-collapsed");
  return <div className={inside ? "app ws-app" : "app scholar-desktop"} onClickCapture={event => {
    const anchor = event.target instanceof Element ? event.target.closest("a") : null;
    if (!anchor || anchor.target === "_blank" || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const next = new URL(anchor.href, window.location.origin);
    if (next.origin === window.location.origin) captureScroll();
  }}>
    {holder}
    <a href="#main" className="skip-link">跳到主要内容</a>
    {inside && project && ctx
      ? <div className="route-view is-shell" key={location.pathname}><WorkspaceFrame project={project} section={ctx.section}>{children}</WorkspaceFrame></div>
      : <>
        <aside className={`shell-side${shellCollapsed ? " is-collapsed" : ""}`}>
          <button type="button" className="side-collapse" aria-expanded={!shellCollapsed} aria-label={shellCollapsed ? "展开导航" : "收起导航"} title={shellCollapsed ? "展开导航" : "收起导航"} onClick={toggleShell}>{shellCollapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}</button>
          <Link to="/" className="shell-brand" aria-label="文献检索，返回工作区">
            <span className="scholar-symbol"><ShareAltOutlined /></span>
            <span className="shell-label">文献检索</span>
          </Link>
          <LiquidSelector id="shell-nav" label="主要导航" className="shell-nav" variant="rail" axis="auto" value={active}
            items={navigation.map(item => ({ key: item.key, href: item.href, title: item.label, icon: item.icon, label: <span className="shell-label">{item.label}</span> }))} />
        </aside>
        <div id="main" tabIndex={-1} className="app-main"><div className="route-view" key={location.pathname}>{children}</div></div>
      </>}
  </div>;
}
