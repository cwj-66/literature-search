import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import ts from 'typescript';

const { outputText } = ts.transpileModule(readFileSync(new URL('../src/dashboard.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 } });
const { dayKey, week, streak, finishedThisWeek, readingNow, readNext, withNotes, whenLabel } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);

// Wednesday.
const now = new Date(2026, 11, 23, 15, 0);
const at = (month, day, hour = 10) => new Date(2026, month - 1, day, hour).toISOString();
const paper = (status, more = {}) => ({ paper: { title: 'T' }, status, note: '', addedAt: at(12, 1), ...more });
const project = { papers: {
  a: paper('read', { openedAt: at(12, 22), readAt: at(12, 22) }),
  b: paper('read', { openedAt: at(12, 18), readAt: at(12, 18) }),
  c: paper('reading', { openedAt: at(12, 23, 9) }),
  d: paper('reading', { openedAt: at(12, 23, 14), note: '要点', notedAt: at(12, 23) }),
  e: paper('unread', { addedAt: at(12, 20) }),
  f: paper('unread', { addedAt: at(12, 10), pinnedAt: at(12, 11) }),
}, days: { [dayKey(new Date(2026, 11, 21))]: ['a', 'e'], [dayKey(new Date(2026, 11, 22))]: ['a'] } };

test('the week starts on Monday and counts each paper once a day', () => {
  const days = week(project, now);
  assert.deepEqual(days.map(day => day.count), [2, 1, 2, 0, 0, 0, 0]);
  assert.deepEqual([days[2].today, days[2].ahead, days[3].ahead], [true, false, true]);
});

test('Sunday still belongs to the week that is ending', () => {
  assert.equal(week(project, new Date(2026, 11, 27, 23)).at(-1).today, true);
  assert.equal(week(project, new Date(2026, 11, 27, 23))[0].count, 2);
});

test('a row of days survives a morning without reading, but not a missed day', () => {
  assert.equal(streak(project, now), 3);
  assert.equal(streak(project, new Date(2026, 11, 24, 8)), 3);
  assert.equal(streak(project, new Date(2026, 11, 25, 8)), 0);
});

test('only papers finished this week count towards the goal', () => {
  assert.equal(finishedThisWeek(project, now), 1);
});

test('what to go on with, what comes next, and the latest notes', () => {
  assert.deepEqual(readingNow(project).map(([key]) => key), ['d', 'c']);
  assert.deepEqual(readNext(project).map(([key]) => key), ['f', 'e']);
  assert.deepEqual(withNotes(project).map(([key]) => key), ['d']);
});

test('times read like speech', () => {
  assert.deepEqual([whenLabel(at(12, 23, 9), now), whenLabel(at(12, 22, 23), now), whenLabel(at(12, 20), now), whenLabel(at(11, 9), now), whenLabel('?', now)], ['今天 09:00', '昨天', '3 天前', '11月9日', '']);
});
