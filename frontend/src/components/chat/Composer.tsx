import { useEffect, useRef, type ReactNode } from "react";
import { GlassButton, GlassLayers, useGlass } from "../../glass/Glass";

/** Grows the textarea with its content up to a cap, without a layout jump. */
function autosize(node: HTMLTextAreaElement | null) {
  if (!node) return;
  node.style.height = "auto";
  node.style.height = `${Math.min(node.scrollHeight, 168)}px`;
}

/**
 * The floating question capsule: liquid glass over the conversation, so messages slide beneath it.
 * Enter sends; Shift + Enter adds a line; IME composition never sends.
 */
export function Composer({ value, onChange, onSubmit, placeholder, label, disabled, canSend, leading, trailing, hint, autoFocus }: {
  value: string; onChange: (value: string) => void; onSubmit: () => void; placeholder: string; label: string;
  disabled?: boolean; canSend: boolean; leading?: ReactNode; trailing?: ReactNode; hint?: ReactNode; autoFocus?: boolean;
}) {
  const shell = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  useGlass(shell, { scale: 22, aberration: 1.2, blur: 7, elasticity: 0 });
  useEffect(() => autosize(field.current), [value]);
  return <form className="chat-composer" onSubmit={event => { event.preventDefault(); if (canSend) onSubmit(); }}>
    <div ref={shell} className="composer-capsule lg lg--sheet">
      <GlassLayers />
      <div className="composer-row">
        {leading}
        <textarea ref={field} value={value} rows={1} maxLength={2000} placeholder={placeholder} aria-label={label} disabled={disabled}
          autoFocus={autoFocus && window.matchMedia("(pointer: fine)").matches}
          onChange={event => onChange(event.target.value)}
          onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); if (canSend) onSubmit(); } }} />
        {trailing}
        <GlassButton tone="accent" type="submit" className="composer-send" disabled={!canSend} aria-label="发送" title="发送" glass={{ scale: 30, aberration: 1.5, blur: 2, elasticity: 0.12 }}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 18.5V6M6.5 11.5 12 6l5.5 5.5" /></svg>
        </GlassButton>
      </div>
    </div>
    <p className="composer-hint">{hint ?? "Enter 发送，Shift + Enter 换行"}</p>
  </form>;
}

/** Shown when new content arrives while the reader is scrolled up. */
export function JumpToLatest({ show, onJump }: { show: boolean; onJump: () => void }) {
  return <div className={`jump-latest${show ? " is-shown" : ""}`} aria-hidden={!show}>
    <GlassButton tabIndex={show ? 0 : -1} onClick={onJump} glass={{ scale: 30, elasticity: 0.1 }}>
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v9M4 8.5 8 12.5l4-4" /></svg>新消息
    </GlassButton>
  </div>;
}
