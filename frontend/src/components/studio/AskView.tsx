import type { QAResponse } from "../../types";
import { evidenceLabels } from "../../presentation";
import { AnswerMarkdown } from "../AnswerMarkdown";

const VERDICT: Record<string, string> = { supported: "通过检查", insufficient: "依据不足", contradictory: "与引用内容矛盾", unverifiable: "无法核验" };

export function reviewBadge(response: QAResponse): { tone: "ok" | "warn" | "muted"; text: string } | undefined {
  if (!response.reviews.length) return undefined;
  const weak = response.reviews.filter(review => review.verdict !== "supported").length;
  return weak ? { tone: "warn", text: `${weak} 条依据不足或无法核验` } : { tone: "ok", text: "论述均有依据" };
}

export function ReviewList({ response }: { response: QAResponse }) {
  const labels = evidenceLabels(response.evidence);
  if (!response.reviews.length) return null;
  return <div className="process-block">
    <h4>依据与分析检查</h4>
    <p className="process-note">检查引用、论述与分析边界，不代表研究结论已经得到独立验证。</p>
    <ul className="review-list">{response.reviews.map(review => <li key={review.claim_id}><span className={`verdict verdict-${review.verdict}`}>{VERDICT[review.verdict] ?? review.verdict}</span>{(review.note || "无说明").replace(/E\d+/g, id => labels.get(id) ?? "来源")}{review.evidence_ids.some(id => labels.has(id)) ? <span className="muted">（{review.evidence_ids.map(id => labels.get(id)).filter(Boolean).join("、")}）</span> : null}</li>)}</ul>
  </div>;
}

export function Answer({ text, response, titles, from, paths }: { text: string; response: QAResponse; titles: Map<string, string>; from: string; paths?: Map<string, string> }) {
  return <div className="answer-layout is-compact">
    <div className="answer-body">
      <AnswerMarkdown text={text} evidence={response.evidence} titles={titles} from={from} paths={paths} />
    </div>
  </div>;
}
