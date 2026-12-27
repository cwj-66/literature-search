import type { ReactNode } from "react";
import { Button } from "antd";
import { CopyOutlined } from "@ant-design/icons";
import { formatMessageTime } from "../presentation";

/** The assistant's mark: three linked papers, the same citation motif as the workspace brand. Nodes pulse in turn while it works. */
export function AssistantMark({ thinking, large }: { thinking?: boolean; large?: boolean }) {
  return <span className={`assistant-spark${thinking ? " is-thinking" : ""}${large ? " is-large" : ""}`} aria-hidden="true">
    <svg viewBox="0 0 24 24"><path className="mark-link" d="M7.2 15.6 11 8.4M13 8.4l3.8 7.2M8.4 17.6h7.2" /><circle cx="12" cy="6.6" r="2.6" /><circle cx="6.2" cy="17.4" r="2.6" /><circle cx="17.8" cy="17.4" r="2.6" /></svg>
  </span>;
}

function MessageMeta({ time, hideTime, onCopy, copyLabel, actions }: { time: number | string; hideTime?: boolean; onCopy?: () => void; copyLabel?: string; actions?: ReactNode }) {
  return <div className="assistant-msg-meta">
    {!hideTime && <time dateTime={new Date(time).toISOString()}>{formatMessageTime(time)}</time>}
    {onCopy ? <Button type="text" size="small" className="assistant-copy" aria-label={copyLabel} title={copyLabel} icon={<CopyOutlined />} onClick={onCopy} /> : null}
    {actions}
  </div>;
}
export function AssistantBubble({ time, hideTime, thinking, children, onCopy, actions }: {
  time: number | string; hideTime?: boolean; thinking?: boolean; children: ReactNode; onCopy?: () => void; actions?: ReactNode;
}) {
  return <div className="assistant-msg is-assistant">
    <AssistantMark thinking={thinking} />
    <div className="assistant-msg-body"><div className="assistant-bubble">{children}</div>
      <MessageMeta time={time} hideTime={hideTime} onCopy={onCopy} copyLabel="复制回答" actions={actions} />
    </div>
  </div>;
}
export function UserBubble({ time, hideTime, children, onCopy }: { time: number | string; hideTime?: boolean; children: ReactNode; onCopy: () => void }) {
  return <div className="assistant-msg is-user"><div className="assistant-msg-body">
    <div className="assistant-bubble">{children}</div><MessageMeta time={time} hideTime={hideTime} onCopy={onCopy} copyLabel="复制问题" />
  </div></div>;
}

