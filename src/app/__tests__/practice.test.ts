// Practice's rules (`practice.ts`): right twice running, the weakest first, a
// card that comes back kept among the next few, and how the whole stands.

import { describe, expect, it } from 'vitest';
import type { CardSchedule } from '../../format/index.js';
import type { CardItem, Grade } from '../../schedule/index.js';
import { IN_PLAY, RIGHT_GAP, backAt, rightAfter, rightBefore, tally, tallyLine, weakestFirst } from '../practice.js';

const NOW = new Date('2026-12-01T12:00:00');
const card = (id: string, more: Partial<CardItem> = {}): CardItem => ({ kind: 'card', path: 'd.md', block: 0, id, text: id, groups: 1, pri: 50, dueAt: NOW, ...more }) as CardItem;
const sched = (stability: number, last: string, lapses = 0) => ({ state: 'review', reps: 3, stability, last, lapses }) as unknown as CardSchedule;

describe('where a card goes back', () => {
  it('at a chance place, a few others first, never past the end', () => {
    expect([0, 0.5, 0.999].map((r) => backAt(3, 13, () => r))).toEqual([7, 10, 13]);
    // few left: half of them first, and none but itself, at once
    expect([0, 0.999].map((r) => backAt(3, 5, () => r))).toEqual([4, 5]);
    expect(backAt(3, 4, () => 0)).toBe(4);
    expect(backAt(3, 3, () => 0.999)).toBe(3);
  });
  it('in a long deck, among the next few: not at its far end; one got right waits longer', () => {
    expect([0, 0.999].map((r) => backAt(1, 600, () => r))).toEqual([5, 1 + IN_PLAY]);
    expect([0, 0.999].map((r) => backAt(1, 600, () => r, RIGHT_GAP))).toEqual([1 + RIGHT_GAP, 1 + IN_PLAY]);
  });
});

describe('when a card is done', () => {
  it('right twice running; a miss starts it over; easy at once', () => {
    const run = (...gs: Grade[]) => gs.reduce<number>((n, g) => rightAfter(n, g), 0);
    expect([run(3), run(3, 3), run(2, 3), run(3, 1), run(3, 1, 3), run(1, 4)]).toEqual([1, 2, 2, 0, 1, 2]);
  });
  it('counted over what was asked of that line before', () => {
    const items = [card('a'), card('b'), card('a', { dir: 'r' }), card('a')];
    const g: Grade[] = [3, 1, 1];
    expect(rightBefore(items, 3, (k) => g[k])).toBe(1);
    expect(rightBefore(items, 0, (k) => g[k])).toBe(0);
  });
});

describe('the order', () => {
  it('weakest first: never reviewed, then the likeliest forgotten; what a scheduler says stands over stability', () => {
    const items = [card('strong', { sched: sched(300, '2026-11-30') }), card('weak', { sched: sched(1, '2026-10-01') }), card('new'), card('said', { sched: sched(300, '2026-11-30'), slot: { recall: 0.7, due: '2026-12-01' } })];
    expect(weakestFirst(items, NOW, () => 0).map((i) => i.id)).toEqual(['new', 'weak', 'said', 'strong']);
  });
  it('one lapsed often comes before its like; chance has a say among near ones', () => {
    const items = [card('a', { sched: sched(30, '2026-11-20') }), card('b', { sched: sched(30, '2026-11-20', 4) })];
    expect(weakestFirst(items, NOW, () => 0).map((i) => i.id)).toEqual(['b', 'a']);
    const rolls = [0, 0.99];
    expect(weakestFirst(items, NOW, () => rolls.shift()!).map((i) => i.id)).toEqual(['a', 'b']);
  });
});

describe('how it stands', () => {
  const items = [card('a'), card('b'), card('c'), card('a'), card('b'), card('b'), card('d')];
  const g: (Grade | undefined)[] = [3, 1, 3, 3, 3, 3, undefined];
  it('solid without a miss, shaky with one or not right twice yet, the rest not reached', () => {
    const t = tally(items, (k) => g[k]);
    expect([t.solid, t.shaky, t.unasked].map((l) => l.map((i) => i.id))).toEqual([['a'], ['b', 'c'], ['d']]);
    expect(t.done).toBe(2);
    expect(tallyLine(t)).toBe('1 solid · 2 shaky · 1 not reached');
  });
  it('a card suspended since is not counted', () => {
    expect(tallyLine(tally(items, (k) => g[k], (i) => i.id === 'd' || i.id === 'b'))).toBe('1 solid · 1 shaky');
  });
});
