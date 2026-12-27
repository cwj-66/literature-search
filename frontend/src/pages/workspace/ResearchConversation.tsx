import { AssistantBubble, AssistantMark, UserBubble } from "../../components/ChatMessages";
import { Composer, JumpToLatest } from "../../components/chat/Composer";
import { LiveAnswer } from "../../components/chat/Reveal";
import { ProcessRow, type ProcessStep } from "../../components/chat/ProcessRow";
import { useFollow } from "../../components/chat/useFollow";
import { AnswerMarkdown } from "../../components/AnswerMarkdown";
import { evidenceLabels } from "../../presentation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ApiError, prepareWorkspace, researchDecision, startResearch, uploadPaper, workspacePapers, fetchResearchTask, cancelResearchTask } from "../../api";
import { projects, useProjects } from "../../projects";
import type { ResearchChat, ResearchTurn as Turn } from "../../researchChats";
import { ReloadOutlined, StopOutlined } from "@ant-design/icons";
import { Button, message } from "antd";
import { GlassButton } from "../../glass/Glass";
import { AnalyzeResult } from "../../components/AnalyzeResult";
import { paperKey } from "../../types";
import { ResearchPaperResults } from "../../components/ResearchPaperResults";
import { researchHasActivity, researchHistory, researchSummary } from "../../researchPresentation";
import { paperLocation } from "../../workspace";
import { useWorkspaceProject } from "./shared";

// The thread has its own scroller. Its height also depends on which evidence panels were open.
const readingPositions = new Map<string, { top?: number; expanded: Set<number> }>();

const SUGGESTIONS = [
  { title: "查询改写", prompt: "找 3 篇 2023 年以后用大模型改写查询来提升检索效果的论文，尽量覆盖不同做法" },
  { title: "幻觉检测", prompt: "推荐几篇 2024 年以来检测 RAG 回答幻觉的论文，说明各自怎么判断" },
  { title: "多智能体通信", prompt: "多智能体强化学习里智能体之间怎么通信？先找两篇综述" },
  { title: "图结构检索", prompt: "GraphRAG 和普通向量检索有什么不同？找几篇有对比实验的论文" },
];
const RESEARCH_STEP: Record<string, string> = {
  route: "理解研究目标", plan: "制定研究计划", prepare: "理解论文需求", search: "寻找相关论文",
  finding: "判断下一步检索方向", detail: "查看候选论文详情",
  select: "筛选推荐论文", read: "阅读论文", quotes: "核对原文依据", assess: "检查资料是否充分", expand: "补充检索",
  synthesize: "整理研究结论", claims: "检查结论依据", judge: "复核回答", revise: "修订回答",
  finalize: "完成复核", stop: "研究结束",
};


function researchSteps(turn: Turn): ProcessStep[] {
  const events = (turn.task?.events ?? []).filter(event => RESEARCH_STEP[event.step] && event.step !== "stop");
  return Array.from(new Set(events.map(event => event.step))).map(step => {
    const matching = events.filter(event => event.step === step);
    return { key: step, label: RESEARCH_STEP[step], count: matching.length, detail: matching.at(-1)?.reason };
  });
}

export function ResearchConversation({ id, chat, onChange, onBusy, disabled }: {
  id: string; chat: ResearchChat; onChange: (patch: Partial<ResearchChat>) => void; onBusy: (busy: boolean) => void; disabled: boolean;
}) {
  const changeRef = useRef(onChange); changeRef.current = onChange;
  const { projects: allProjects } = useProjects();
  const { project } = useWorkspaceProject();
  const [draft, setDraft] = useState("");
  const [turns, setTurns] = useState<Turn[]>(() => chat.turns);
  const logRef = useRef<HTMLDivElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const here = `/w/${id}/research?${new URLSearchParams({ conversation: chat.id })}`;
  const [restored] = useState(() => readingPositions.get(here));
  const expanded = useRef(new Set(restored?.expanded));
  const follow = useFollow(logRef, threadRef, restored?.top);
  useLayoutEffect(() => {
    const log = logRef.current;
    const open = expanded.current;
    return () => {
      if (!log?.clientHeight) return;
      const atEnd = log.scrollHeight - log.clientHeight - log.scrollTop < 1;
      readingPositions.delete(here);
      if (atEnd && !open.size) return;
      readingPositions.set(here, { top: atEnd ? undefined : log.scrollTop, expanded: new Set(open) });
      if (readingPositions.size > 32) readingPositions.delete(readingPositions.keys().next().value!);
    };
  }, [here]);
  const scope = "selected" as const;
  const [selectedIds, setSelectedIds] = useState<string[]>(chat.selectedIds);
  const [preparing, setPreparing] = useState(false);
  const [pollError, setPollError] = useState("");
  const [messageApi, messageContext] = message.useMessage();
  const stopRequested = useRef(false);
  const busy = preparing || turns.some(turn => turn.pending);
  useEffect(() => { onBusy(busy); }, [busy, onBusy]);
  useEffect(() => { if (!disabled) changeRef.current({ turns, selectedIds }); }, [turns, selectedIds, disabled]);
  const [attachNote, setAttachNote] = useState("");
  const [attaching, setAttaching] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => () => abortRef.current?.abort(), []);
  useEffect(() => {
    setTurns(current => current.some(turn => turn.pending && !turn.task?.task_id)
      ? current.map(turn => turn.pending && !turn.task?.task_id
        ? { ...turn, pending: false, error: "未取得任务编号，可以重试原问题。" } : turn) : current);
  }, []);
  const activeTask = turns.find(turn => turn.pending && turn.task?.task_id);
  useEffect(() => {
    if (!activeTask?.task?.task_id) return;
    let alive = true; const controller = new AbortController(); let timer: number;
    async function poll() {
      try {
        const task = await fetchResearchTask(activeTask!.task!.task_id, controller.signal);
        if (!alive) return;
        const pending = task.status === "running";
        setTurns(current => current.map(turn => turn.id === activeTask!.id ? { ...turn, task, pending,
          papers: task.recommended ?? task.papers, total: task.candidate_count, answeredAt: pending ? turn.answeredAt : Date.now(),
          error: task.status === "failed" ? "任务执行失败，可重试原问题。" : undefined } : turn));
        setPollError("");
        if (!pending) {
          void workspacePapers(id).then(papers => projects.syncPapers(id, papers)).catch(() => {});
          return;
        }
      } catch (err) {
        if (!alive) return;
        if (err instanceof ApiError && [403, 404, 410].includes(err.status)) {
          setPollError("");
          setTurns(current => current.map(turn => turn.id === activeTask!.id
            ? { ...turn, pending: false, error: "无法继续查询该任务，可重试原问题。" } : turn));
          return;
        }
        setPollError("暂时无法获取进度，正在重连。刷新页面后仍可继续查询。");
      }
      if (alive) timer = window.setTimeout(poll, 2000);
    }
    void poll();
    return () => { alive = false; controller.abort(); window.clearTimeout(timer); };
  }, [activeTask?.id, activeTask?.task?.task_id, id]);
  async function send(retry?: Turn, text?: string) {
    const question = retry?.question ?? (text ?? draft).trim();
    if (!question || busy || disabled) return;
    const turnId = retry?.id ?? Date.now();
    const request = retry?.request ?? { selectedIds: [...selectedIds],
      history: turns.filter(t => t.id !== turnId && t.task?.answer).slice(-6).map(researchHistory).join("\n\n").slice(-16000) };
    const turn: Turn = { id: turnId, question, pending: true, request };
    follow.pin();
    stopRequested.current = false; setPreparing(true); setDraft(""); setPollError("");
    setTurns(current => retry ? current.map(t => t.id === turnId ? turn : t) : [...current, turn]);
    if (!turns.length && !chat.titleEdited) changeRef.current({ title: question.slice(0, 28) });
    try {
      await prepareWorkspace(id, project?.name || "研究工作区", Object.keys(project?.papers ?? {}));
      for (const source of allProjects.filter(p => p.id !== id && Object.keys(p.papers).some(key => request.selectedIds.includes(key)))) {
        await prepareWorkspace(source.id, source.name, Object.keys(source.papers));
      }
      if (stopRequested.current) {
        setTurns(current => current.map(t => t.id === turnId ? { ...t, pending: false, note: "已停止，任务尚未开始。" } : t)); return;
      }
      const task = await startResearch(question, { autoApprove: true, mode: "auto", background: true,
        workspaceId: id, scope, selectedPaperIds: request.selectedIds.slice(0, 50), accessiblePaperIds: request.selectedIds, conversationHistory: request.history });
      setTurns(current => current.map(t => t.id === turnId ? { ...t, pending: task.status === "running", task,
        answeredAt: task.status === "running" ? undefined : Date.now(), papers: task.recommended ?? task.papers, total: task.candidate_count } : t));
      if (stopRequested.current && task.status === "running") {
        try { await cancelResearchTask(task.task_id); }
        catch { setPollError("停止请求未送达，请重试；后台任务仍可能运行。"); }
      }
    } catch (err) {
      setTurns(current => current.map(t => t.id === turnId ? { ...t, pending: false, error: err instanceof Error ? err.message : "研究任务失败" } : t));
    } finally { setPreparing(false); }
  }
  async function stop() {
    stopRequested.current = true;
    if (!activeTask?.task) return;
    try { await cancelResearchTask(activeTask.task.task_id); setPollError("已请求停止，正在保存已取得的结果。"); }
    catch { setPollError("停止请求未送达，请重试；后台任务仍可能运行。"); }
  }
  async function copy(text: string) {
    try { await navigator.clipboard.writeText(text); messageApi.success("已复制"); }
    catch { messageApi.error("复制失败，请选中文字手动复制"); }
  }
  async function decide(turn: Turn, approved: boolean) {
    if (!turn.task || busy || disabled) return;
    setPreparing(true);
    const abort = new AbortController();
    abortRef.current = abort;
    try {
      const paused = turn.task.interrupt;
      const decision = paused?.type === "review_plan" ? { approved, queries: paused.queries }
        : paused?.type === "clarify" ? (approved ? { scope, selected_paper_ids: selectedIds.slice(0, 50), accessible_paper_ids: selectedIds } : { abort: true })
        : { approved_ids: approved ? paused?.paper_ids ?? [] : [] };
      const task = await researchDecision(turn.task.task_id, { ...decision, accessible_paper_ids: selectedIds, background: true }, abort.signal);
      setTurns(current => current.map(item => item.id === turn.id ? { ...item, pending: task.status === "running", task, papers: task.recommended ?? task.papers, total: task.candidate_count, answeredAt: Date.now(), error: undefined } : item));
      projects.syncPapers(id, await workspacePapers(id, abort.signal));
    } catch (err) {
      if (!abort.signal.aborted) setTurns(current => current.map(item => item.id === turn.id ? { ...item, error: err instanceof Error ? err.message : "任务恢复失败" } : item));
    } finally { setPreparing(false); }
  }

  async function onAttach(file: File) {
    if (attaching) return;
    setAttaching(true);
    setAttachNote("");
    try {
      const result = await uploadPaper(file, id);
      projects.select(id);
      projects.add(result.paper);
      setSelectedIds(ids => [...new Set([...ids, paperKey(result.paper)])]);
      setAttachNote(result.index.status === "completed" ? `已加入文献库：${result.paper.title}` : (result.index.message || "已加入文献库，但向量入库失败"));
    } catch (err) {
      setAttachNote(err instanceof Error ? err.message : "上传失败");
    } finally {
      setAttaching(false);
    }
  }

  return <div className="assistant">
    {messageContext}
    <div className="assistant-body">
      <div className="assistant-main">
        <div className="assistant-log" ref={logRef} aria-live="polite" onClickCapture={follow.quiet}>
          <div className="assistant-thread" ref={threadRef}>
            {!turns.length ? <div className="chat-welcome">
              <AssistantMark large />
              <h2>想找哪个方向的论文？</h2>
              <p>说明研究方向、年份和要求，找到后可以继续追问和筛选。</p>
              <div className="chat-suggestions" role="group" aria-label="示例问题">
                {SUGGESTIONS.map((item, index) => <button key={item.title} type="button" style={{ ["--i" as string]: index }} disabled={busy || disabled} onClick={() => void send(undefined, item.prompt)}>
                  <strong>{item.title}</strong><span>{item.prompt}</span>
                </button>)}
              </div>
            </div> : null}
            {turns.map(turn => {
              const steps = researchSteps(turn);
              const last = turn.task?.events?.at(-1)?.step ?? "";
              const reading = Object.values(turn.task?.reading_status ?? {});
              const referencedIds = turn.task?.referenced_evidence_ids ?? (turn.task?.answer?.match(/E\d{4,}/g) ?? []);
              const cited = (turn.task?.evidence ?? []).filter(e => referencedIds.includes(e.evidence_id) && e.material !== "metadata" && !e.quote.startsWith('{"id":'));
              const showProcess = turn.pending || (turn.task && researchHasActivity(turn));
              return <div className="assistant-pair" key={turn.id}>
              <UserBubble time={turn.id} onCopy={() => void copy(turn.question)}>{turn.question}</UserBubble>
              <AssistantBubble time={turn.answeredAt ?? turn.id} thinking={turn.pending}
                onCopy={turn.task?.answer ? () => void copy(turn.task!.answer!) : undefined}
                actions={!turn.pending && (turn.error || turn.note || turn.task?.status === "failed" || turn.task?.stop_reason?.includes("取消") || turn.task?.stop_reason === "需求理解暂不可用")
                  ? <Button size="small" icon={<ReloadOutlined />} aria-label="重试原问题" disabled={busy || disabled} onClick={() => void send(turn)}>重试原问题</Button> : null}>
                {showProcess ? <ProcessRow live={!!turn.pending} liveLabel={turn.task?.task_id ? `正在${RESEARCH_STEP[last] && last !== "stop" ? RESEARCH_STEP[last] : "整理回复"}` : "正在理解研究目标"}
                  defaultOpen={restored?.expanded.has(turn.id)}
                  onOpenChange={open => { if (open) expanded.current.add(turn.id); else expanded.current.delete(turn.id); }}
                  steps={steps} startedAt={turn.id} endedAt={turn.answeredAt}
                  summary={researchSummary(turn).replace(/ · /g, "，")}
                  badge={cited.length ? { tone: "ok", text: `${cited.length} 处原文依据` } : turn.task?.gaps?.length ? { tone: "warn", text: "依据有限" } : undefined}>
                  {reading.length ? <p className="process-note">
                    资料读取：{reading.filter(row => row.basis === "full_text").length} 篇提供正文依据，
                    {reading.filter(row => row.basis === "abstract").length} 篇提供摘要依据，
                    {reading.filter(row => row.basis === "unavailable").length} 篇未提取到可用引文（不代表论文无关）。
                  </p> : null}
                  {turn.task?.gaps?.length ? <div className="process-block"><h4>依据与局限</h4><ul>{turn.task.gaps.map((gap, index) => <li key={index}>{gap}</li>)}</ul></div> : null}
                  {Object.entries(turn.task?.source_errors ?? {}).map(([source, error]) => <p key={source} className="process-note">来源状态（{source}）：{error}</p>)}
                  {cited.length ? <div className="process-block"><h4>引用依据</h4>{cited.map(e => <blockquote key={e.evidence_id} className="process-quote"><strong>{evidenceLabels(turn.task?.evidence ?? []).get(e.evidence_id)}</strong>{e.paper_id ? <Link to={paperLocation(e.paper_id, here)}>查看论文</Link> : null}<p>{e.quote}</p></blockquote>)}</div> : null}
                </ProcessRow> : null}
                <LiveAnswer pending={!!turn.pending} text={turn.task?.answer ?? ""}>{(text, revealing) => <>
                  <AnswerMarkdown text={text} evidence={turn.task?.evidence ?? []} titles={new Map((turn.task?.recommended ?? turn.papers ?? []).map(paper => [paper.id, paper.title]))} from={here} />
                  {revealing ? null : <ResearchPaperResults turn={turn} from={here} />}
                </>}</LiveAnswer>
                {!turn.task?.answer ? <ResearchPaperResults turn={turn} from={here} /> : null}
                {turn.task?.status === "waiting" ? <div className="chat-confirm">
                  <p>{turn.task.interrupt?.hint || "请确认本次操作后继续。"}</p>
                  {turn.task.interrupt?.queries?.length ? <ul>{turn.task.interrupt.queries.map(query => <li key={query}>{query}</li>)}</ul> : null}
                  {turn.task.interrupt?.paper_ids?.length ? <ul>{turn.task.interrupt.paper_ids.map(ref => <li key={ref}>{project?.papers[ref]?.paper.title || ref}</li>)}</ul> : null}
                  {turn.task.interrupt?.type === "clarify" ? <p className="small-print">可上传 PDF，或到论文研究助手勾选论文后继续讨论。</p> : null}
                  <div className="chat-confirm-actions">
                    <GlassButton tone="accent" disabled={busy || disabled} onClick={() => void decide(turn, true)}>确认并继续</GlassButton>
                    <Button disabled={busy || disabled} onClick={() => void decide(turn, false)}>拒绝本次操作</Button>
                  </div>
                </div> : null}
                {turn.note ? <p className="small-print">{turn.note}</p> : null}
                {turn.analysis ? <><p className="small-print">基于论文分析结果</p><AnalyzeResult result={turn.analysis} /></> : null}
                {turn.error ? <p className="inline-error" role="alert">{turn.error}</p> : null}
                {turn.task?.stop_reason?.includes("取消") ? <p className="small-print">任务已停止，已取得的结果保留。</p> : null}
              </AssistantBubble>
            </div>;
            })}
          </div>
        </div>
        <div className="chat-dock">
          <JumpToLatest show={follow.behind} onJump={follow.jump} />
          {pollError ? <p className="assistant-attach-note" role="status">{pollError}</p> : null}
          {attachNote ? <p className="assistant-attach-note" role="status">{attachNote}</p> : null}
          {selectedIds.length ? <p className="research-access-hint">本对话还留有 {selectedIds.length} 篇已选资料。<button type="button" className="link-button" disabled={busy || disabled} onClick={() => setSelectedIds([])}>清除</button></p> : null}
          <Composer value={draft} onChange={setDraft} onSubmit={() => void send()} label="研究问题" placeholder="描述研究方向、年份或筛选要求"
            autoFocus disabled={busy || disabled && !!turns.length} canSend={!!draft.trim() && !busy && !disabled}
            leading={<button type="button" className="composer-tool" aria-label="上传 PDF" title="上传 PDF" disabled={attaching || busy || disabled} onClick={() => fileRef.current?.click()}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.2 12.2 14.6 6a3.2 3.2 0 0 1 4.5 4.5l-8.2 8.2a4.4 4.4 0 0 1-6.2-6.2l7.6-7.6" /></svg>
            </button>}
            trailing={busy ? <button type="button" className="composer-stop" aria-label="停止任务" onClick={() => void stop()}><StopOutlined aria-hidden />停止</button> : null} />
          <input ref={fileRef} hidden type="file" accept=".pdf,application/pdf" onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void onAttach(file); }} />
        </div>
      </div>
    </div>
  </div>;
}
