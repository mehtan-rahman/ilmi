// Minutes a day (`dayTime.ts`): your pace from the log, the time spent today,
// and where in the day's list the minutes run out.

import { describe, expect, it } from 'vitest';
import type { Reading, Review } from '../../format/index.js';
import type { QueueItem } from '../../schedule/index.js';
import { DEFAULT_MINUTES, budgetFor, cleanDayBy, cleanItems, cleanMinutes, dayCount, dayTimeOf, minutesWord, paceOf, spentToday } from '../dayTime.js';

const NOW = new Date('2026-12-19T15:00:00');
const at = (h: number, day = '2026-12-19') => new Date(`${day}T${String(h).padStart(2, '0')}:00:00`).toISOString().slice(0, 19) + 'Z';
const review = (ms: number, when = at(10), more: Partial<Review> = {}): Review => ({ at: when, doc: 'd.md', card: 'c', g: 3, st: 'review', elapsed: 1, ivl: 1, next: 2, ms, ...more });
const reading = (ms: number, when = at(11)): Reading => ({ at: when, doc: 'r.md', read: 'pass', ms });
const card = { kind: 'card', dueAt: new Date('2026-12-18') } as QueueItem;
const topic = { kind: 'read', dueAt: new Date('2026-12-18') } as QueueItem;

describe('the pace', () => {
  it('the middle of your latest answers and readings; too few, a default', () => {
    expect(paceOf([4000, 5000, 6000, 7000, 90_000].map((ms) => review(ms)), [])).toEqual({ card: 6000, topic: 240_000 });
    expect(paceOf([review(3000)], [])).toEqual({ card: 8000, topic: 240_000 });
    expect(paceOf([], [1, 2, 3, 4, 5].map((m) => reading(m * 60_000))).topic).toBe(180_000);
  });
});

describe('the time spent today', () => {
  it('what the log has for today, each answer counted to a minute at most, yesterday not at all', () => {
    const log = [review(9000, at(20, '2026-12-18')), review(5000), review(400_000, at(12))];
    expect(spentToday(log, [reading(120_000)], NOW)).toBe(5000 + 60_000 + 120_000);
  });
});

describe('where the minutes run out', () => {
  const pace = { card: 10_000, topic: 120_000 };
  it('each begun while there is time: the last may run over; none once spent; all with no minutes', () => {
    expect(dayCount([card, card, card, card], { left: 25_000, pace })).toBe(3);
    expect(dayCount([topic, card], { left: 60_000, pace })).toBe(1);
    expect(dayCount([card], { left: 0, pace })).toBe(0);
    expect(dayCount([card, card], null)).toBe(Infinity);
  });
  it('the day as it stands: minutes less what was spent, over what is due', () => {
    const s = { dayBy: 'time' as const, items: 0, minutes: 1, reviews: [5000, 5000, 5000, 5000, 5000].map((ms) => review(ms)), readings: [] };
    expect(dayTimeOf(s, NOW)).toEqual({ left: 35_000, pace: { card: 5000, topic: 240_000 } });
    const later = { ...card, dueAt: new Date('2026-12-30') } as QueueItem;
    expect(budgetFor([card, later, card, card, card, card, card, card, card, card], s, NOW)).toBe(7);
    expect(dayTimeOf({ ...s, minutes: 0 }, NOW)).toBeNull();
    // a number of items a day instead: that many, whatever the time; none set, no limit
    expect(dayTimeOf({ ...s, dayBy: 'items' }, NOW)).toBeNull();
    expect(budgetFor([card, card], { ...s, dayBy: 'items', items: 30 }, NOW)).toBe(30);
    expect(budgetFor([card, card], { ...s, dayBy: 'items', items: 0 }, NOW)).toBe(Infinity);
  });
  it('minutes as kept: the default when never set, 0 for no limit; the words', () => {
    expect([cleanMinutes(undefined), cleanMinutes(0), cleanMinutes(30), cleanMinutes(12.7), cleanMinutes('5'), cleanMinutes(-1)]).toEqual([DEFAULT_MINUTES, 0, 30, 12, 0, 0]);
    expect([minutesWord(61_000), minutesWord(-5)]).toEqual(['2 min', '0 min']);
    expect([cleanDayBy('items'), cleanDayBy(undefined), cleanDayBy('cards')]).toEqual(['items', 'time', 'time']);
    expect([cleanItems(50), cleanItems(7.9), cleanItems(0), cleanItems('5')]).toEqual([50, 7, 0, 0]);
  });
});
