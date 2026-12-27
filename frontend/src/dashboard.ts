import type { Project, ProjectPaper } from "./projects";

/** What the workspace board reports, worked out from the papers kept in this browser. Pure functions. */
export type Entry = [key: string, item: ProjectPaper];
export interface Day { key: string; label: string; count: number; today: boolean; ahead: boolean }

/** Calendar day in the reader's own time zone. */
export function dayKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
const shift = (date: Date, days: number) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
const monday = (now: Date) => shift(now, -((now.getDay() + 6) % 7));

/** Papers read on each day. Papers opened before the log existed still count on the day they were last opened. */
function readingDays(project: Project): Map<string, Set<string>> {
  const days = new Map(Object.entries(project.days ?? {}).map(([day, keys]) => [day, new Set(keys)]));
  for (const [key, item] of Object.entries(project.papers)) for (const at of [item.openedAt, item.readAt]) {
    if (!at) continue;
    const day = dayKey(new Date(at));
    (days.get(day) ?? days.set(day, new Set()).get(day)!).add(key);
  }
  return days;
}

export function week(project: Project, now = new Date()): Day[] {
  const days = readingDays(project), start = monday(now), today = dayKey(now);
  return ["一", "二", "三", "四", "五", "六", "日"].map((label, i) => {
    const key = dayKey(shift(start, i));
    return { key, label, count: days.get(key)?.size ?? 0, today: key === today, ahead: key > today };
  });
}

/** Days in a row with reading, ending today, or yesterday while today is still open. */
export function streak(project: Project, now = new Date()): number {
  const days = readingDays(project);
  let count = 0;
  for (let back = days.has(dayKey(now)) ? 0 : 1; days.has(dayKey(shift(now, -back))); back++) count++;
  return count;
}

export function finishedThisWeek(project: Project, now = new Date()): number {
  const start = monday(now).getTime();
  return Object.values(project.papers).filter(item => item.status === "read" && Date.parse(item.readAt ?? item.openedAt ?? "") >= start).length;
}

const recent = (a: Entry, b: Entry) => (b[1].openedAt ?? "").localeCompare(a[1].openedAt ?? "");
export function readingNow(project: Project): Entry[] {
  return Object.entries(project.papers).filter(([, item]) => item.status === "reading").sort(recent);
}
/** Unread papers: pinned ones first, then the ones collected last. */
export function readNext(project: Project): Entry[] {
  return Object.entries(project.papers).filter(([, item]) => item.status === "unread")
    .sort((a, b) => (b[1].pinnedAt ?? "").localeCompare(a[1].pinnedAt ?? "") || b[1].addedAt.localeCompare(a[1].addedAt));
}
export function lastOpened(project: Project): Entry[] {
  return Object.entries(project.papers).filter(([, item]) => item.openedAt).sort(recent);
}
export function withNotes(project: Project): Entry[] {
  const at = (item: ProjectPaper) => item.notedAt ?? item.openedAt ?? item.addedAt;
  return Object.entries(project.papers).filter(([, item]) => item.note.trim()).sort((a, b) => at(b[1]).localeCompare(at(a[1])));
}

/** "今天 14:05", "昨天", "3 天前", "11月9日". */
export function whenLabel(value: string | number, now = new Date()): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const days = Math.round((shift(now, 0).getTime() - shift(date, 0).getTime()) / 86400000);
  if (days <= 0) return `今天 ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  return days === 1 ? "昨天" : days < 7 ? `${days} 天前` : `${date.getMonth() + 1}月${date.getDate()}日`;
}
