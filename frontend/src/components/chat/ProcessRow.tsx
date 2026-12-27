import { useEffect, useId, useState, type ReactNode } from "react";

export interface ProcessStep { key: string; label: string; count?: number; detail?: string }

function seconds(ms: number) {
  const s = Math.max(1, Math.round(ms / 1000));
  return s < 60 ? `${s} 秒` : `${Math.floor(s / 60)} 分 ${s % 60} 秒`;
}

function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer); }, []);
  return <span className="process-time">{seconds(now - since)}</span>;
}

/**
 * The work behind one answer, inline above it. While running: a live status line and the steps done so far.
 * When finished: one sentence of what was done, an evidence badge, and the full record on demand.
 */
export function ProcessRow({ live, liveLabel, steps, startedAt, endedAt, summary, badge, children, defaultOpen = false, onOpenChange }: {
  live: boolean; liveLabel: string; steps: ProcessStep[]; startedAt?: number; endedAt?: number;
  summary: string; badge?: { tone: "ok" | "warn" | "muted"; text: string }; children?: ReactNode;
  defaultOpen?: boolean; onOpenChange?: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const panel = useId();
  if (live) {
    return <div className="process-row is-live" role="status">
      <div className="process-live">
        <span className="process-spinner" aria-hidden="true" />
        <span className="process-shimmer">{liveLabel}</span>
        {startedAt ? <Elapsed since={startedAt} /> : null}
      </div>
      {steps.length ? <ol className="process-chips" aria-label="已完成的步骤">
        {steps.map(step => <li key={step.key}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 8.4 2.6 2.5L12 5.4" /></svg>{step.label}{step.count && step.count > 1 ? <em>{step.count}</em> : null}</li>)}
      </ol> : null}
    </div>;
  }
  const duration = startedAt && endedAt && endedAt > startedAt ? `，用时 ${seconds(endedAt - startedAt)}` : "";
  const expandable = steps.length > 0 || Boolean(children);
  return <div className={`process-row${open ? " is-open" : ""}`}>
    <div className="process-summary">
      {expandable ? <button type="button" className="process-toggle" aria-expanded={open} aria-controls={panel} onClick={() => { setOpen(!open); onOpenChange?.(!open); }}>
        <svg className="process-chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="m6 4 4 4-4 4" /></svg>
        <span>{summary}{duration}</span>
      </button> : <span className="process-plain">{summary}{duration}</span>}
      {badge ? <span className={`process-badge is-${badge.tone}`}>{badge.text}</span> : null}
    </div>
    {open ? <div className="process-panel" id={panel}>
      {steps.length ? <ol className="process-steps">{steps.map(step => <li key={step.key}>
        <span className="process-step-dot" aria-hidden="true" />
        <div><strong>{step.label}{step.count && step.count > 1 ? `（${step.count} 次）` : ""}</strong>{step.detail ? <p>{step.detail}</p> : null}</div>
      </li>)}</ol> : null}
      {children}
    </div> : null}
  </div>;
}
