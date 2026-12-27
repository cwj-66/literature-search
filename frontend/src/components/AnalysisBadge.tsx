import { useEffect, useState, type ReactNode } from "react";
import { fetchAnalysis } from "../api";
import type { AnalysisState } from "../types";

export type AnalysisLookup = Record<string, AnalysisState | "error" | undefined>;

export function useAnalysisStates(ids: string[]) {
  const [states, setStates] = useState<AnalysisLookup>({});
  const key = ids.join("|");
  useEffect(() => {
    if (!ids.length) return;
    const controller = new AbortController();
    for (const id of ids) {
      fetchAnalysis(id, controller.signal)
        .then(state => { if (!controller.signal.aborted) setStates(current => ({ ...current, [id]: state })); })
        .catch(() => { if (!controller.signal.aborted) setStates(current => ({ ...current, [id]: "error" })); });
    }
    return () => controller.abort();
  }, [key]);
  return states;
}

const RUNNING = ["pending", "preparing", "analyzing"];

export function analysisStatus(state: AnalysisState | "error" | undefined) {
  if (state === undefined) return { tone: "loading", label: "…" };
  if (state === "error") return { tone: "neutral", label: "状态未知" };
  const status = state.task?.status;
  if (status && RUNNING.includes(status)) return { tone: "accent", label: "分析中" };
  if (status === "failed") return { tone: "danger", label: "分析失败" };
  if (state.result) return state.result.analysis_basis === "full_text"
    ? { tone: "success", label: "全文分析" }
    : { tone: "warning", label: "摘要级分析" };
  return { tone: "neutral", label: "未分析" };
}

export function compareBlockReason(state: AnalysisState | "error" | undefined) {
  if (state === undefined) return "状态读取中";
  if (state === "error") return "状态未知";
  const status = state.task?.status;
  if (status && RUNNING.includes(status)) return "分析中";
  if (status === "failed") return "分析失败";
  if (!state.result) return "未分析";
  return null;
}

export function isAnalyzed(state: AnalysisState | "error" | undefined) {
  return Boolean(state && state !== "error" && state.result);
}

const stated = (text: string | null | undefined): text is string => Boolean(text && text !== "论文未明确说明");

/** What the saved analysis says in a few lines; nothing when there is no analysis to report on. */
export function AnalysisGlance({ state, empty = null }: { state: AnalysisState | "error" | undefined; /** Shown when there is nothing to report on; gets the reason of the last failure. */ empty?: ((failure: string) => ReactNode) | null }) {
  if (!state) return null;
  if (state === "error") return empty?.("分析状态读取失败") ?? null;
  const { result, task } = state;
  if (!result && empty) return <>{empty(task?.status === "failed" ? task.error || "原因未知" : "")}</>;
  if (!result) return task?.status === "failed" ? <p className="glance-failed">上次分析失败：{task.error || "原因未知"}。打开论文可以重试。</p> : null;
  const keywords = result.keywords.filter(stated).slice(0, 8);
  const points = [["研究问题", result.research_problem], ["方法", result.technical_method], ["结果", result.experimental_results]].filter(([, text]) => stated(text));
  return <>
    {stated(result.summary) ? <section><h3>一句话摘要</h3><p>{result.summary}</p></section> : null}
    {keywords.length ? <p className="glance-keywords">{keywords.map(word => <span key={word}>{word}</span>)}</p> : null}
    {points.map(([label, text]) => <section key={label}><h3>{label}</h3><p className="glance-point">{text}</p></section>)}
  </>;
}

export function LoadedGlance({ id, empty }: { id: string; empty?: (failure: string) => ReactNode }) {
  const states = useAnalysisStates([id]);
  return <AnalysisGlance state={states[id]} empty={empty} />;
}

export function AnalysisBadge({ state }: { state: AnalysisState | "error" | undefined }) {
  const { tone, label } = analysisStatus(state);
  return <span className={`status status-${tone}`} aria-label={tone === "loading" ? "正在读取分析状态" : `分析状态：${label}`}>{label}</span>;
}
