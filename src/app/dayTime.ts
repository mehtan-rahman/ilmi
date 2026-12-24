// The day as time, not a count: a number of minutes for the queue, and where
// in the day's list they run out. The pace is measured from the log (how long
// a card takes you, how long a reading), the time spent today is the log's
// too, so every device reckons the same day. Pure.
//
// Where the queue is ordered by need (a scheduler without dates puts the
// likeliest forgotten first), what does not fit today is the least urgent of
// it, and waits; nothing is lost by stopping.

import type { Reading, Review } from '../format/index.js';
import { dayOf, dayStart, isDue, type QueueItem } from '../schedule/index.js';

/** Minutes a day when none was ever set. */
export const DEFAULT_MINUTES = 20;
/** The most a review or a reading counts for: longer is time away from it (as `REVIEW_MS_CAP`). */
const CARD_CAP = 60_000;
const TOPIC_CAP = 20 * 60_000;
/** Before the log says: a card, a reading. */
const CARD_MS = 8_000;
const TOPIC_MS = 4 * 60_000;
/** How much of the log the pace is taken from: the latest. */
const RECENT = 300;

/** How long one element takes: a card, and anything read or written. */
export interface Pace { card: number; topic: number }

export interface DayTime {
  /** What is left of the day's minutes, in milliseconds; 0 or less, none. */
  left: number;
  pace: Pace;
}

const median = (xs: number[], or: number): number => {
  if (xs.length < 5) return or;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
};

const timeOf = (r: { ms?: number; time?: number }, cap: number): number => Math.min(cap, Math.max(0, r.ms ?? 0, r.time ?? 0));

/** How long you take, from the latest of the log. */
export function paceOf(reviews: readonly Review[], readings: readonly Reading[]): Pace {
  const cards = reviews.slice(-RECENT).filter((r) => r.ms !== undefined).map((r) => timeOf(r, CARD_CAP));
  const topics = readings.slice(-RECENT).filter((r) => r.ms !== undefined && r.ms > 0).map((r) => timeOf(r, TOPIC_CAP));
  return { card: median(cards, CARD_MS), topic: median(topics, TOPIC_MS) };
}

/** Time spent today, as the log has it: every review and reading of `now`'s day. */
export function spentToday(reviews: readonly Review[], readings: readonly Reading[], now: Date): number {
  const from = dayStart(dayOf(now)).toISOString().slice(0, 19) + 'Z';
  let ms = 0;
  for (let i = reviews.length - 1; i >= 0 && reviews[i]!.at >= from; i--) ms += timeOf(reviews[i]!, CARD_CAP);
  for (let i = readings.length - 1; i >= 0 && readings[i]!.at >= from; i--) ms += timeOf(readings[i]!, TOPIC_CAP);
  return ms;
}

/** What the day is measured in: minutes (a scheduler without dates has nothing overdue to clear), or a number of items. */
export type DayBy = 'time' | 'items';

/** What the day's limit reads of the app's state. */
export interface DayState { dayBy: DayBy; minutes: number; items: number; reviews: readonly Review[]; readings: readonly Reading[] }

/** The day's time as it stands: null when the day is items, or no minutes are set. */
export function dayTimeOf(s: DayState, now: Date): DayTime | null {
  if (s.dayBy !== 'time' || s.minutes <= 0) return null;
  return { left: s.minutes * 60_000 - spentToday(s.reviews, s.readings, now), pace: paceOf(s.reviews, s.readings) };
}

export const costOf = (i: QueueItem, pace: Pace): number => (i.kind === 'card' ? pace.card : pace.topic);

/**
 * How many of `due` (in the order they are done) fit in what is left: each is
 * begun while there is time, so the last may run over. All of them with no
 * minutes set; none once the time is spent.
 */
export function dayCount(due: readonly QueueItem[], day: DayTime | null): number {
  if (!day) return Infinity;
  let used = 0;
  let n = 0;
  for (const i of due) {
    if (used >= day.left) break;
    used += costOf(i, day.pace);
    n++;
  }
  return n;
}

/** How many of what is due in `items` the day holds: the count the queue folds at (a number of items, or what fits in the minutes left). */
export function budgetFor(items: readonly QueueItem[], s: DayState, now: Date): number {
  if (s.dayBy === 'items') return s.items > 0 ? s.items : Infinity;
  return dayCount(items.filter((i) => isDue(i, now)), dayTimeOf(s, now));
}

/** Items a day as kept: a whole number, 0 for no limit. */
export const cleanItems = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.min(99_999, Math.floor(n)) : 0);
export const cleanDayBy = (v: unknown): DayBy => (v === 'items' ? 'items' : 'time');

/** Minutes as kept: a whole number, 0 for none; absent, the default. */
export function cleanMinutes(n: unknown): number {
  if (n === undefined) return DEFAULT_MINUTES;
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.min(24 * 60, Math.floor(n)) : 0;
}

/** `12 min`: what is left, rounded up, never below 0. */
export const minutesWord = (ms: number): string => `${Math.max(0, Math.ceil(ms / 60_000))} min`;
