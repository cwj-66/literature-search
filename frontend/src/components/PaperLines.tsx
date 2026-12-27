import { Link } from "react-router-dom";
import type { ProjectPaper } from "../projects";
import { formatAuthors } from "./PaperRow";
import { ReadTag } from "./ReadTag";

/** Saved papers, one link per line. */
export function PaperLines({ items }: { items: { key: string; item: ProjectPaper; to: string; side: string }[] }) {
  return <ol className="home-papers">{items.map(({ key, item: { paper, status }, to, side }) => <li key={key}><Link to={to}>
    <span className="home-year">{paper.year ?? "未知"}</span>
    <span className="home-paper"><b title={paper.title}>{paper.title}</b><small>{formatAuthors(paper.authors, 3)}</small></span>
    <span className="home-place" title={side}>{side}</span>
    <ReadTag status={status} />
  </Link></li>)}</ol>;
}
