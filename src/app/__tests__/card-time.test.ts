// A card's own time to answer in: `time=5` on its bare schedule line, read and
// written back, dropped from a reverse or a group line; carried by a grade, a
// link's shared state, a reset and an edit; set on many cards at once by the
// deck browser's `time limit`.

import { describe, expect, it } from 'vitest';
import { parse, parseTime, serialize, type Card } from '../../format/index.js';
import { grade } from '../../schedule/index.js';
import { withState } from '../../schedule/links.js';
import { bulkLine, changeCard } from '../deck.js';

const NOW = new Date('2026-12-24T12:00:00Z');
const cardOf = (text: string): Card => parse(text).doc.blocks.find((b): b is Card => b.kind === 'card')!;

describe('a card’s own time', () => {
  it('is read from the bare line and written back', () => {
    const text = 'كَتَبَ :: to write ^k1\n<!-- sr due=2026-12-01 st=review time=5 -->\n';
    expect(cardOf(text).sched).toEqual({ due: '2026-12-01', state: 'review', time: 5 });
    expect(serialize(parse(text).doc)).toBe(text);
  });
  it('takes whole seconds from 1 to 600', () => {
    expect(cardOf('a :: b\n<!-- sr time=0 -->\n').sched?.time).toBeUndefined();
    expect(cardOf('a :: b\n<!-- sr time=601 -->\n').sched?.time).toBeUndefined();
    expect([parseTime('5'), parseTime('5 s'), parseTime('2.5'), parseTime('0'), parseTime('')]).toEqual([5, 5, null, null, null]);
  });
  it('is the card’s alone: dropped from a reverse or a group line', () => {
    expect(cardOf('a ::: b\n<!-- sr st=review due=2026-06-01 -->\n<!-- sr r st=review due=2026-06-01 time=3 -->\n').reverse?.time).toBeUndefined();
    expect(cardOf('{{c1::a}} b\n<!-- sr c1 st=review due=2026-06-01 time=3 -->\n').blanks?.[1]?.time).toBeUndefined();
  });
  it('stays through a grade, a link’s shared state and a reset', () => {
    const c = cardOf('a :: b ^x\n<!-- sr due=2026-12-01 st=review s=5 d=5 r=2 ivl=5 last=2026-11-26T10:00:00Z g=3 time=5 -->\n');
    expect(grade(c.sched, 3, NOW).time).toBe(5);
    expect(withState({ state: 'review', reps: 3 }, { time: 4 })?.time).toBe(4);
    changeCard(c, { kind: 'reset' });
    expect(c.sched).toEqual({ time: 5 });
  });
  it('the deck browser sets it on many cards and takes it off', () => {
    const c = cardOf('a :: b\n<!-- sr st=review due=2026-06-01 -->\n');
    changeCard(c, { kind: 'time', time: 5 });
    expect(c.sched).toEqual({ state: 'review', due: '2026-06-01', time: 5 });
    changeCard(c, { kind: 'time', time: null });
    expect(c.sched?.time).toBeUndefined();
    const bare = cardOf('a :: b\n');
    changeCard(bare, { kind: 'time', time: 8 });
    expect(serialize({ ...parse('a :: b\n').doc, blocks: [bare] })).toContain('<!-- sr time=8 -->');
    expect([bulkLine({ kind: 'time', time: 5 }, 3), bulkLine({ kind: 'time', time: null }, 1)]).toEqual(['answer within 5 s · 3 cards', 'no time limit · 1 card']);
  });
});
