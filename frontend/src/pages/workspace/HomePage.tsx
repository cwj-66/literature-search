import { useEffect } from "react";
import { formatAuthors, placeLabel } from "../../components/PaperRow";
import { ReadMark } from "../../components/ReadTag";
import { pageTitle } from "../../presentation";
import { STATUS_LABEL, type ProjectPaper, type ReadStatus } from "../../projects";
import { MissingWorkspace, useWorkspaceProject } from "./shared";

const ORDER: ReadStatus[] = ["read", "reading", "unread"];

function ReadingProgress({ items }: { items: ProjectPaper[] }) {
  const counts = ORDER.map(status => ({ status, count: items.filter(item => item.status === status).length }));
  return <section className="overview-reading">
    <h2>阅读进度</h2>
    <div className="overview-track" aria-hidden="true">
      {counts.filter(row => row.count).map(({ status, count }) =>
        <span key={status} className={`is-${status}`} style={{ flexGrow: count }} />)}
    </div>
    <dl>{counts.map(({ status, count }) => <div key={status}>
      <dt><ReadMark status={status} />{STATUS_LABEL[status]}</dt><dd>{count}</dd>
    </div>)}</dl>
  </section>;
}

/** Equal calendar intervals. A large span is grouped without filling a sparse century with empty bars. */
function YearDistribution({ items }: { items: ProjectPaper[] }) {
  const years = items.flatMap(({ paper }) => paper.year && Number.isInteger(paper.year) ? [paper.year] : []);
  if (!years.length) return null;
  const start = Math.min(...years), end = Math.max(...years);
  const step = Math.ceil((end - start + 1) / 7);
  const bins = Array.from({ length: Math.floor((end - start) / step) + 1 }, (_, i) => {
    const lo = start + i * step, hi = Math.min(end, lo + step - 1);
    return { label: lo === hi ? String(lo) : `${lo}–${hi}`, count: 0 };
  });
  for (const year of years) bins[Math.floor((year - start) / step)].count++;
  const peak = Math.max(...bins.map(bin => bin.count));
  const unknown = items.length - years.length;
  return <section className="overview-years">
    <h2>发表年份{unknown > 0 && <small>{unknown} 篇年份未知</small>}</h2>
    <ol className={step > 1 ? "is-grouped" : undefined}>
      {bins.map(({ label, count }) => <li key={label} aria-label={`${label} 年，${count} 篇`}>
        <b>{count || ""}</b>
        <i aria-hidden="true" style={{ height: `${count / peak * 46}px` }} />
        <span>{label}</span>
      </li>)}
    </ol>
  </section>;
}

export default function WorkspaceHome() {
  const { project } = useWorkspaceProject();
  useEffect(() => { document.title = pageTitle(`${project?.name ?? "工作区"} · 首页`); }, [project?.name]);
  if (!project) return <MissingWorkspace />;

  const entries = Object.entries(project.papers).sort(([, a], [, b]) => b.addedAt.localeCompare(a.addedAt));
  const items = entries.map(([, item]) => item);
  const description = project.description.trim();

  return <main className="desk overview">
    <header className="overview-heading">
      <h1>{project.name}</h1>
      {description && description !== project.name.trim() && <p>{description}</p>}
    </header>
    {items.length ? <>
      <div className="overview-summary">
        <ReadingProgress items={items} />
        <YearDistribution items={items} />
      </div>
      <section className="overview-papers">
        <h2>论文目录<small>{items.length} 篇</small></h2>
        <ol>{entries.map(([key, { paper, status }]) =>
          <li key={key}>
            <span className="overview-year">{paper.year ?? "—"}</span>
            <div>
              <h3>{paper.title}</h3>
              <p>{[formatAuthors(paper.authors, 3), placeLabel(paper)].filter(Boolean).join(" · ")}</p>
            </div>
            <span className="overview-state"><ReadMark status={status} />{STATUS_LABEL[status]}</span>
          </li>)}</ol>
      </section>
    </> : <p className="overview-empty">暂无论文</p>}
  </main>;
}
