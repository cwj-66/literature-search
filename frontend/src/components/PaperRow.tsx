import { useState } from "react";
import type { Paper } from "../types";
import { ccfLabel, SOURCE_LABEL } from "../types";

export function formatAuthors(authors: string[], limit = 5) {
  if (!authors.length) return "作者未知";
  if (authors.length <= limit) return authors.join(", ");
  return `${authors.slice(0, limit).join(", ")} 等 ${authors.length} 人`;
}

/** Where a paper appeared, said once: the venue, or the source when there is no venue. */
export function placeLabel(paper: Paper) {
  const venue = paper.venue?.replace(/\s*[（(]预印本[）)]/, "").trim();
  return venue || paper.sources.map(source => SOURCE_LABEL[source] ?? source).join("，");
}

export function paperFacts(paper: Paper) {
  return [
    paper.year ? String(paper.year) : "年份未知",
    placeLabel(paper),
    paper.citation_count != null ? `被引 ${paper.citation_count.toLocaleString("zh-CN")}` : null,
    ccfLabel(paper),
    paper.cas_partition ? `中科院 ${paper.cas_partition}` : null,
  ].filter((item): item is string => Boolean(item));
}

export function Abstract({ text, lines = 2 }: { text: string | null; lines?: number }) {
  const [open, setOpen] = useState(false);
  if (!text) return <p className="paper-abstract is-missing">无摘要</p>;
  const long = text.length > lines * 110;
  return <div className="paper-abstract-wrap">
    <p className={`paper-abstract${open || !long ? "" : " is-clamped"}`} style={{ WebkitLineClamp: lines }}>{text}</p>
    {long ? <button type="button" className="link-button" aria-expanded={open} onClick={() => setOpen(value => !value)}>{open ? "收起摘要" : "展开摘要"}</button> : null}
  </div>;
}

export function ExternalLinks({ paper }: { paper: Paper }) {
  if (!paper.url && !paper.pdf_url) return null;
  return <span className="external-links">
    {paper.url ? <a href={paper.url} target="_blank" rel="noopener noreferrer" aria-label="原文页面（新窗口）">原文</a> : null}
    {paper.pdf_url ? <a href={paper.pdf_url} target="_blank" rel="noopener noreferrer" aria-label="PDF（新窗口）">PDF</a> : null}
  </span>;
}
