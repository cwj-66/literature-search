import { STATUS_LABEL, type ReadStatus } from "../projects";

/** An empty ring, a half-filled one, a check: how far the reading has come. */
export function ReadMark({ status }: { status: ReadStatus }) {
  return <svg className={`read-mark is-${status}`} viewBox="0 0 16 16" aria-hidden="true">
    {status === "read" ? <><circle cx="8" cy="8" r="7" fill="currentColor" /><path d="M4.8 8.2 7.1 10.5 11.3 5.9" fill="none" stroke="var(--read-check, #fff)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></>
      : <><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.9" />{status === "reading" ? <path d="M8 4.4a3.6 3.6 0 0 1 0 7.2Z" fill="currentColor" /> : null}</>}
  </svg>;
}

export function ReadTag({ status }: { status: ReadStatus }) {
  return <span className={`read-tag is-${status}`}><ReadMark status={status} />{STATUS_LABEL[status]}</span>;
}
