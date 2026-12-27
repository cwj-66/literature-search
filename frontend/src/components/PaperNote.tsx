import { useEffect, useRef, useState } from "react";

/** Saves while typing pauses, and at the latest when the reader moves on. */
export function PaperNote({ value, onSave, label = "笔记" }: { value: string; onSave: (value: string) => void; label?: string }) {
  const [text, setText] = useState(value);
  const latest = useRef({ text, saved: value, onSave });
  latest.current.text = text; latest.current.onSave = onSave;
  const save = () => { const now = latest.current; if (now.text !== now.saved) { now.saved = now.text; now.onSave(now.text); } };
  useEffect(() => { const timer = window.setTimeout(save, 600); return () => window.clearTimeout(timer); }, [text]);
  useEffect(() => save, []);
  return <textarea className="pd-note" value={text} maxLength={5000} aria-label={label} placeholder="记下要点、疑问或打算怎么用这篇论文" onChange={event => setText(event.target.value)} onBlur={save} />;
}
