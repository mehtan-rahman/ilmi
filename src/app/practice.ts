// Practice: reps before an exam, over the cards of a deck. What is here is
// what it asks and when it is done with a card; the session (`Session.tsx`)
// does the asking. Pure.
//
// A card is done once it is got right twice, others between: once can be a
// guess, or the answer still in mind from the miss before it. A miss starts
// it over, `easy` is done at once. The weakest come first, and a card that
// comes back does so among the next `IN_PLAY` elements, so a long deck is a
// couple of dozen cards at a time, a new one in as one is done, and a miss
// is asked again while it is still worth something.
//
// Under a scheduler without dates (`recall`, `schedule/slot.ts`) an answer
// is a review like any other, a new card's too: it reads how well a card is
// known off every answer given, and there is no date to push about. A deck
// practised is then in the queue at once; the day's minutes (`dayTime.ts`)
// keep that from being a wall. Under one with dates nothing is written.

import type { Grade } from '../schedule/index.js';
import { whenToDate, type CardItem, type QueueItem } from '../schedule/index.js';

/** How many times a card is got right before it is done. */
export const RIGHT = 2;
/** How far on a card that comes back may be put: about how many cards are in play at once. */
export const IN_PLAY = 20;
/** A card missed comes back no sooner than this many others on, while there are as many left and more. */
export const BACK_GAP = 4;
/** And one got right, to be got right again: longer, so that it is recalled and not repeated. */
export const RIGHT_GAP = 10;

/** One line of a card (a direction, a blank), however often it is asked. */
export const lineOf = (c: CardItem): string => `${c.path}#${c.id ?? c.block}#${c.group ? JSON.stringify(c.group) : ''}#${c.dir ?? ''}`;

/**
 * Where a card goes back into the walk: a chance place from `from` (the first
 * element not yet asked) to the end (`n`), no more than `IN_PLAY` on, so
 * cards do not come round in the order they went. `gap` others come first;
 * with few left, half of them, so the last ones keep changing places.
 */
export function backAt(from: number, n: number, random: () => number = Math.random, gap = BACK_GAP): number {
  const left = Math.min(IN_PLAY, Math.max(0, n - from));
  const least = Math.min(gap, Math.ceil(left / 2));
  return from + least + Math.floor(random() * (left - least + 1));
}

/** How likely the card is recalled now: as the scheduler in use says, else off its stability; one never reviewed, not at all. */
function recallNow(i: CardItem, now: Date): number {
  if (!i.sched?.reps) return 0;
  if (i.slot?.recall !== undefined) return i.slot.recall;
  const { stability, last } = i.sched;
  if (!stability || !last) return 0.5;
  const days = Math.max(0, (now.getTime() - whenToDate(last).getTime()) / 86400000);
  return (1 + (19 / 81) * (days / stability)) ** -0.5;
}

/** The cards weakest first: least likely recalled, the often lapsed before their like, with enough chance in it that no two runs are alike. */
export function weakestFirst(items: readonly CardItem[], now: Date, random: () => number = Math.random): CardItem[] {
  return items
    .map((i) => ({ i, k: recallNow(i, now) - 0.04 * Math.min(5, i.sched?.lapses ?? 0) + 0.25 * random() }))
    .sort((a, b) => a.k - b.k)
    .map((x) => x.i);
}

/** How many times running a card is right after grade `g`, `before` it being the count until then. */
export const rightAfter = (before: number, g: Grade): number => (g === 1 ? 0 : g === 4 ? RIGHT : Math.min(RIGHT, before + 1));

/** The grades given so far, by place in the walk. */
export type GradeAt = (index: number) => Grade | undefined;

/** How many times running the card at `at` was right before it was asked there. */
export function rightBefore(items: readonly QueueItem[], at: number, gradeAt: GradeAt): number {
  const me = items[at];
  if (me?.kind !== 'card') return 0;
  const line = lineOf(me);
  let n = 0;
  for (let k = 0; k < at; k++) {
    const i = items[k]!;
    const g = gradeAt(k);
    if (g !== undefined && i.kind === 'card' && lineOf(i) === line) n = rightAfter(n, g);
  }
  return n;
}

/** How a practice stands: `solid` done without a miss; `shaky` missed at all, or not got right twice yet; `unasked` not come up. `done`, how many are finished with. */
export interface Tally { solid: CardItem[]; shaky: CardItem[]; unasked: CardItem[]; done: number }

/** `out`: a card suspended or deleted since the practice began is not counted. */
export function tally(items: readonly QueueItem[], gradeAt: GradeAt, out: (item: CardItem) => boolean = () => false): Tally {
  const lines = new Map<string, { item: CardItem; right: number; missed: boolean; asked: boolean }>();
  items.forEach((i, k) => {
    if (i.kind !== 'card' || out(i)) return;
    const key = lineOf(i);
    let l = lines.get(key);
    if (!l) lines.set(key, (l = { item: i, right: 0, missed: false, asked: false }));
    const g = gradeAt(k);
    if (g === undefined) return;
    l.item = i;
    l.asked = true;
    l.missed ||= g === 1;
    l.right = rightAfter(l.right, g);
  });
  const t: Tally = { solid: [], shaky: [], unasked: [], done: 0 };
  for (const l of lines.values()) {
    if (l.right >= RIGHT) t.done++;
    (!l.asked ? t.unasked : l.missed || l.right < RIGHT ? t.shaky : t.solid).push(l.item);
  }
  return t;
}

/** `48 solid · 9 shaky · 12 not reached`. */
export const tallyLine = (t: Tally): string =>
  [`${t.solid.length} solid`, `${t.shaky.length} shaky`, ...(t.unasked.length ? [`${t.unasked.length} not reached`] : [])].join(' · ');
