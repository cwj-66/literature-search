/** Product terms and user-facing labels, independent of API identifiers. */
export const PRODUCT_NAME = "文献检索";
export function pageTitle(page: string) {
  return page.endsWith(PRODUCT_NAME) ? page : `${page} · ${PRODUCT_NAME}`;
}
export function formatMessageTime(value: number | string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "时间未知";
  return new Intl.DateTimeFormat("zh-CN", { timeZone:"Asia/Shanghai", year:"numeric", month:"2-digit", day:"2-digit", hour:"2-digit", minute:"2-digit", hourCycle:"h23" }).format(date);
}
/** Only editorial prose; never apply to titles, quotations or source metadata. */
export function displayProse(value: string) {
  return value.replaceAll("公开API", "公开 API ").replaceAll("概念 grounded 上下文集合", "有原文依据的概念上下文集合");
}
export function evidenceLabels(items: { evidence_id: string }[]) {
  return new Map(items.map((item, index) => [item.evidence_id, `来源 ${index + 1}`]));
}

/** Use the supplied PDF first. A graph may only carry an arXiv ID or its abstract URL. */
export function paperPdfUrl(paper: { pdf_url?: string | null; arxiv_id?: string | null; id?: string; url?: string | null }) {
  const direct = paper.pdf_url?.trim();
  if (direct && /^(?:https?:\/\/|\/(?!\/))/i.test(direct)) return direct;
  const url = paper.url?.trim() ?? "";
  const arxiv = paper.arxiv_id || paper.id?.match(/^arxiv:(.+)$/i)?.[1]
    || url.match(/^https?:\/\/(?:www\.)?arxiv\.org\/(?:abs|pdf)\/([^?#]+)/i)?.[1];
  if (arxiv) return `https://arxiv.org/pdf/${arxiv.replace(/\.pdf$/i, "")}`;
  return /^https?:\/\/.+\.pdf(?:[?#]|$)/i.test(url) ? url : "";
}

/** Only use a resolved detail for the selected work, including its alternate identifiers. */
export function matchesPaperLookup(lookup: string, paper: {
  id: string; local_id?: string; doi?: string | null; semantic_scholar_id?: string | null; arxiv_id?: string | null;
}) {
  const keys = [paper.id, paper.local_id, paper.doi && "doi:" + paper.doi,
    paper.semantic_scholar_id && "s2:" + paper.semantic_scholar_id, paper.arxiv_id && "arxiv:" + paper.arxiv_id];
  return keys.some(key => key && key.toLowerCase() === lookup.toLowerCase());
}
