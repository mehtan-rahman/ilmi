// What a queue row and a session say about an element: labels, snippets,
// the day, what a grade would schedule, and the order a session walks.
// Pure; the model is src/schedule, the views are Queue.tsx and Session.tsx.

import { fold as foldText, type CardForm, type CardSchedule, type Exam } from '../format/index.js';
import { capForExam, examKey, dayOf, dayStart, daysFrom, fold, isDue, passesLeft, preview, sameItem, whenToDate, type CardItem, type Grade, type QueueItem } from '../schedule/index.js';
import { nameOf } from '../vault/index.js';
import type { QueueScope } from './names.js';
import type { DocInfo, El } from './store.js';

export const EL_GLYPH: Record<El, string> = { read: '“', write: '✎', card: '◆', section: '§' };
export const EL_WORD: Record<El, string> = { read: 'reading', write: 'writing', card: 'card', section: 'section' };

/**
 * A row's mark: `“` a book or source to read on in, `§` what comes back
 * until it is dismissed (a section, a note revisited, an extract), `◆` a
 * card, `✎` a draft.
 */
export function glyphOf(item: QueueItem): string {
  if (item.kind === 'read' && (item.note || item.extract)) return EL_GLYPH.section;
  return EL_GLYPH[item.kind];
}

/** What a row's mark is drawn as: a note revisited and an extract are drawn as sections are. */
export const markOf = (item: QueueItem): El => (item.kind === 'read' && (item.note || item.extract) ? 'section' : item.kind);

/** One quiet line when a saved query has nothing. */
export const QUEUE_EMPTY: Record<QueueScope, string> = {
  today: 'nothing due', upcoming: 'nothing ahead', reading: 'nothing enrolled', writing: 'no drafts', cards: 'no cards',
};

/**
 * Under `nothing due`, what is next, from the queue as it is: cards in
 * their learning steps back within the day (`3 in learning, back in 6m`),
 * else the next day anything comes up and how many (`next: 14 tomorrow`).
 * Empty when nothing is ahead.
 */
export function nextUp(items: QueueItem[], now: Date): string {
  const ahead = items.filter((i) => !isDue(i, now));
  if (!ahead.length) return '';
  const first = ahead.reduce((a, b) => (b.dueAt < a.dueAt ? b : a));
  const day = dayOf(first.dueAt);
  const n = ahead.filter((i) => dayOf(i.dueAt) === day).length;
  if (day !== dayOf(now)) return `next: ${n} ${dueWhen(day, now)}`;
  const m = Math.max(1, Math.ceil((first.dueAt.getTime() - now.getTime()) / 60000));
  return `${n} in learning, back in ${m < 60 ? `${m}m` : `${Math.round(m / 60)}h`}`;
}

/**
 * How long until the queue should be looked at again while it stays open:
 * the soonest instant anything ahead comes due (a card in its learning
 * steps), or the day's turn, whichever is first; never under a second.
 */
export function nextLook(items: QueueItem[], now: Date): number {
  const turn = dayStart(dayOf(new Date(dayStart(dayOf(now)).getTime() + 26 * 3600000))).getTime();
  let at = turn;
  for (const i of items) { const t = i.dueAt.getTime(); if (t > now.getTime() && t < at) at = t; }
  return Math.max(1000, at - now.getTime() + 50);
}

/** The forms in the user's words, everywhere they are named. */
export const FORM_LABEL: Record<CardForm, string> = { cloze: 'cloze', qa: 'q&a', bidir: 'bidir' };

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** The day: `wed 27 may` (no middot since 40: one date, not a pile of qualifiers). */
export function dayLabel(now: Date): string {
  return `${DAYS[now.getDay()]} ${now.getDate()} ${MONTHS[now.getMonth()]}`;
}

/** When something comes up, in the prototype's words. */
export function dueLabel(due: string | undefined, now: Date): string {
  if (due === undefined) return 'new';
  const d = Math.round((dayStart(dayOf(whenToDate(due))).getTime() - dayStart(dayOf(now)).getTime()) / 86400000);
  if (d < 0) return `overdue ${-d}d`;
  if (d === 0) return 'today';
  if (d === 1) return 'tomorrow';
  if (d < 30) return `+${d}d`;
  return `+${Math.round(d / 30)}mo`;
}

/** The same, read as words where it stands alone in a row: `in 5mo`, `in 13d`, `overdue 3d`, `today`. */
export function dueWhen(due: string | undefined, now: Date): string {
  return dueLabel(due, now).replace(/^\+/, 'in ');
}

/**
 * What a when-label means, for its colour: `late` (overdue), `due` (today,
 * or due today), `new`, `off` (suspended, dismissed), `later` (anything ahead).
 */
export type DueTone = 'late' | 'due' | 'new' | 'off' | 'later';
export function dueTone(label: string): DueTone {
  if (label.startsWith('overdue')) return 'late';
  if (label === 'today' || label === 'due today' || label === 'now') return 'due';
  if (label === 'new') return 'new';
  if (label === 'suspended' || label === 'dismissed') return 'off';
  return 'later';
}

/** How long ago a day or instant was, in the same words looking back: `today`, `yesterday`, `3d ago`, `2mo ago`. */
export function agoLabel(when: string, now: Date): string {
  const d = Math.round((dayStart(dayOf(now)).getTime() - dayStart(dayOf(whenToDate(when))).getTime()) / 86400000);
  if (d <= 0) return 'today';
  if (d === 1) return 'yesterday';
  if (d < 30) return `${d}d ago`;
  if (d < 365) return `${Math.round(d / 30)}mo ago`;
  return `${Math.round(d / 365)}y ago`;
}

/** A span of days, short. */
export function fmtDays(d: number): string {
  if (d < 60) return `${Math.round(d)}d`;
  if (d < 365) return `${Math.round(d / 30)}mo`;
  return `${Math.round(d / 365)}y`;
}

/**
 * Under an hour away, a button says `soon`: a learning step's minutes are
 * not a time to keep but "again later in this sitting", and how much later
 * depends on the cards between. An hour or more, in hours.
 */
export const SOON = 'soon';
const withinDay = (m: number): string => (m < 60 ? SOON : `${Math.round(m / 60)}h`);

/** How far out a schedule puts the card: `soon` or hours while in learning steps, else days. */
export function gapLabel(next: CardSchedule, now: Date): string {
  if (next.ivl && next.ivl >= 1) return fmtDays(next.ivl);
  const ms = next.due ? whenToDate(next.due).getTime() - now.getTime() : 0;
  return withinDay(Math.round(ms / 60000));
}

/** How far off a due is, as a grade's button says it: `soon` within the hour, hours within a day, then days (`fmtDays`). For a scheduler's own dates (`schedule/slot.ts`). */
export function gapOfDue(due: string, now: Date): string {
  if (due.length === 10) return fmtDays(Math.max(1, Math.round((dayStart(due).getTime() - dayStart(dayOf(now)).getTime()) / 86400000)));
  const m = Math.round((whenToDate(due).getTime() - now.getTime()) / 60000);
  return m < 1440 ? withinDay(m) : fmtDays(m / 1440);
}

/** What each of the four grades would schedule, for the buttons; under an exam ahead, as the grade will write it (`capForExam`). */
export function gapLabels(sched: CardSchedule | undefined, now: Date, retention?: number, exam?: { exam: Exam; key: string }): Record<Grade, string> {
  const p = preview(sched, now, retention !== undefined ? { request_retention: retention } : undefined);
  const g = (n: Grade) => gapLabel(exam ? capForExam(p[n], now, exam.exam, exam.key) : p[n], now);
  return { 1: g(1), 2: g(2), 3: g(3), 4: g(4) };
}

/** The vault-relative path without its `.md`, the folders kept: `papers/wozniak-1990`. */
export const pathLabel = (path: string): string => path.replace(/\.md$/, '');

/**
 * The document, and for a card the section it sits in: `wozniak-1990 — the
 * premise`. By `title` (the session, the inspector, the deck) the document's
 * name; by `path` (the queue, a list of files) its path without `.md`.
 */
export function sourceLabel(item: QueueItem, docs: Record<string, DocInfo>, by: 'title' | 'path' = 'title'): string {
  const name = by === 'path' ? pathLabel(item.path) : docs[item.path]?.title ?? nameOf(item.path);
  if (item.kind === 'section') return `${name} — ${item.heading}`;
  if (item.kind !== 'card' || !item.section) return name;
  return `${name} — ${item.section.replace(/^§\d+\s*—\s*/, '')}`;
}

const same = (a: string, b: string) => a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();

/**
 * Where a card sits, for the session's line above it: the document's name,
 * then the headings over the card, outermost first, `›` between
 * (`stat mech › canonical ensemble › the partition function`). A top
 * heading that only repeats the name is left out, and so is an empty one.
 */
export function trailParts(item: CardItem, docs: Record<string, DocInfo>): string[] {
  const name = docs[item.path]?.title ?? nameOf(item.path);
  const heads = (item.trail ?? (item.section ? [item.section] : []))
    .map((h) => h.replace(/^§\d+\s*—\s*/, '').trim())
    .filter(Boolean);
  if (heads.length && same(heads[0]!, name)) heads.shift();
  return [name, ...heads];
}

export const trailLabel = (item: CardItem, docs: Record<string, DocInfo>): string => trailParts(item, docs).join(' › ');

/** The first `n` words of a text, one line. */
export function firstWords(text: string, n: number): string {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  return words.slice(0, n).join(' ');
}

/** Never scheduled before. */
export function isFresh(item: QueueItem): boolean {
  // what comes back until it is dismissed says how often in its own words (`standing`)
  if (item.kind === 'section' || (item.kind === 'read' && (item.note || item.extract))) return false;
  // a card met in its other direction or another of its blanks is not new, though this line has no review (`metElsewhere`)
  return item.kind === 'card' ? !item.met && (!item.sched || !item.sched.reps) : !item.sched.reps;
}

/** The tag before the label in a row: `note` (a note revisited), `extract`, `section`, `passage`, `read`, `write`, or the card's form. */
export function kindTag(item: QueueItem): string {
  if (item.kind === 'read' && item.note) return 'note';
  if (item.kind === 'read' && item.extract) return 'extract';
  if (item.kind === 'section' && item.passage) return 'passage';
  return item.kind === 'card' ? FORM_LABEL[item.form] : item.kind;
}

/** The small second line of a row, or nothing. */
export function refLine(item: QueueItem): string {
  if (item.kind === 'read' && item.page) return `p. ${item.page}`;
  if (item.kind === 'read' && item.total > 0 && item.pos > 0) return `${Math.round((item.pos / item.total) * 100)}% read`;
  if (item.kind === 'write' && item.sched.reps) return `pass ${item.sched.reps + 1}`;
  return '';
}

/** `2nd`, `3rd`, `11th`, `21st`. */
export function nth(n: number): string {
  const t = n % 100;
  const s = t >= 11 && t <= 13 ? 'th' : n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th';
  return `${n}${s}`;
}

/** A day as a row names it in passing: `oct 29`. */
export function shortDay(day: string): string {
  const d = dayStart(day.slice(0, 10));
  return `${MONTHS[d.getMonth()]} ${d.getDate()}`;
}

/**
 * Where something that comes back stands, in the user's words: what is
 * under it (`boxed oct 29, nothing written yet` with boxes, `made oct 29,
 * …` without, `written, no cards yet`, `written, 3 cards`), then how
 * often it has been back (`first time back`, `back for the 2nd time`), or
 * `new` the day it was made.
 */
export function standsWords(s: { written: boolean; cards: number; made?: string; boxes?: string; reps?: number }, now: Date): string {
  const what = !s.written && !s.cards
    ? (s.made ? `${s.boxes !== undefined ? 'boxed' : 'made'} ${shortDay(s.made)}, nothing written yet` : 'nothing written yet')
    : !s.cards ? 'written, no cards yet' : `written, ${s.cards} card${s.cards === 1 ? '' : 's'}`;
  const back = s.reps ? `back for the ${nth(s.reps + 1)} time` : s.made === dayOf(now) ? 'new' : 'first time back';
  return `${what} · ${back}`;
}

/**
 * The one line under a row's title that says where the item stands: a
 * section, a note revisited, and an extract in `standsWords`; a book or
 * source the page or the share it reads on from; a draft its pass. A card
 * says nothing here: its due and interval say it.
 */
export function standing(item: QueueItem, now: Date, firstPage?: number): string {
  switch (item.kind) {
    case 'section':
      // a passage has nothing written under it: when it was boxed, and which time back this is
      if (item.passage) return `${item.sched.made ? `boxed ${shortDay(item.sched.made)}` : 'boxed'} · ${item.sched.reps ? `back for the ${nth(item.sched.reps + 1)} time` : item.sched.made === dayOf(now) ? 'new' : 'first time back'}`;
      return standsWords({ written: item.written, cards: item.cards, reps: item.sched.reps ?? 0, ...(item.sched.made ? { made: item.sched.made } : {}), ...(item.sched.boxes !== undefined ? { boxes: item.sched.boxes } : {}) }, now);
    case 'read':
      if (item.note || item.extract) return standsWords({ written: !!item.written, cards: item.cards ?? 0, reps: item.sched.reps ?? 0 }, now);
      if (item.pdf) return `read on from p. ${item.page ?? firstPage ?? 1}`;
      if (item.total > 0 && item.pos > 0) return `read on, ${Math.round((item.pos / item.total) * 100)}% read`;
      return 'read from the start';
    case 'write':
      return item.sched.reps ? `pass ${item.sched.reps + 1}` : 'first pass';
    case 'card':
      return '';
  }
}

/**
 * How a source with a finish day stands, after its standing: `on pace · 9
 * passes left` while a pass a day from its next would still finish by the
 * day, `behind · 14 passes left` once it would not. Nothing with no day
 * set, past the day, or with nothing left.
 */
export function paceWords(item: QueueItem, now: Date): string {
  if (item.kind !== 'read' || !item.finish) return '';
  const { day, left, perPass } = item.finish;
  const today = dayOf(now);
  if (day < today || left <= 0) return '';
  const passes = passesLeft(left, perPass);
  const next = dayOf(item.dueAt);
  const room = daysFrom(next > today ? next : today, day) + 1;
  return `${passes <= room ? 'on pace' : 'behind'} · ${passes} ${passes === 1 ? 'pass' : 'passes'} left`;
}

/** A scheduled card's interval, under its due; nothing for a new one. */
export function intervalLabel(item: CardItem): string {
  // another scheduler's day is over it: the built in's interval is not what brings it back
  if (item.slot) return '';
  return item.sched?.ivl && item.sched.ivl >= 1 ? fmtDays(item.sched.ivl) : '';
}

/** The row's body for a read or write item: the next words, or nothing. */
export function snippetOf(item: QueueItem): string {
  if (item.kind === 'section') return item.heading;
  if (item.kind === 'read') return item.next ? firstWords(item.next, 15) : '';
  if (item.kind === 'write') return item.lead ? firstWords(item.lead, 16) : '';
  return '';
}

/**
 * Whether the blank at `index` (in `blanks(text)` order, numbered `n` or
 * not) is one this item tests. An item of a single-group card tests every
 * blank; an item of a multi-group card tests its group, and the other
 * groups' blanks are shown as context.
 */
export function ownBlank(item: CardItem, n: number | null, index: number): boolean {
  if (item.groups <= 1 || !item.group) return true;
  return 'n' in item.group ? n === item.group.n : n === null && index === item.group.blank;
}

/**
 * The order a session walks: today's queue rotated to start at `start`, or
 * `start` alone when it is not in the queue (an upcoming card opened from
 * a saved query).
 */
export function sessionItems(today: QueueItem[], start: QueueItem): QueueItem[] {
  const at = today.findIndex((i) => sameItem(i, start));
  return at < 0 ? [start] : [...today.slice(at), ...today.slice(0, at)];
}

/**
 * A done row in the queue's log: the element's mark, its name (a section's
 * heading, else its document's title, cut to fit one line), and what
 * became of it (`§ pset 4 #5 · next · back in 5d`).
 */
export function doneLine(glyph: string, name: string, word: string): string {
  const one = name.replace(/\s+/g, ' ').trim();
  const cut = one.length > 56 ? `${one.slice(0, 55).trimEnd()}…` : one;
  return cut ? `${glyph} ${cut} · ${word}` : `${glyph} ${word}`;
}

export const dueNow = (items: QueueItem[], now: Date): QueueItem[] => items.filter((i) => isDue(i, now));

/** The day's work: what is due, above the fold. With no budget, everything due. */
export const dueToday = (items: QueueItem[], now: Date, budget: number): QueueItem[] => fold(dueNow(items, now), budget).above;

// ── the focus ────────────────────────────────────────────────────

/**
 * The day narrowed to one thing to do: `recall` its cards, `read` its
 * reading (sources, a book's pages, sections that come back), `write` its
 * drafts; `all`, the day as it is. One list still, in priority order.
 */
export type Focus = 'all' | 'recall' | 'read' | 'write';
export const FOCUSES: readonly Focus[] = ['all', 'recall', 'read', 'write'];

/** What is done with an element: a card is recalled, a section read. */
export const focusOf = (item: QueueItem): Exclude<Focus, 'all'> => (item.kind === 'card' ? 'recall' : item.kind === 'write' ? 'write' : 'read');
export const inFocus = (item: QueueItem, focus: Focus): boolean => focus === 'all' || focusOf(item) === focus;

/** A focus as stored (`.ilmi/state.json`): anything else is `all`. */
export const cleanFocus = (x: unknown): Focus => (FOCUSES.includes(x as Focus) ? (x as Focus) : 'all');

/** The focus after `focus` (`f`), or before it (`⇧F`), round. */
export const nextFocus = (focus: Focus, by: 1 | -1 = 1): Focus => FOCUSES[(FOCUSES.indexOf(focus) + by + FOCUSES.length) % FOCUSES.length]!;

/** One quiet line when the day has nothing of the focus. */
export const FOCUS_EMPTY: Record<Focus, string> = {
  all: QUEUE_EMPTY.today, recall: 'nothing to recall today', read: 'nothing to read today', write: 'nothing to write today',
};

/**
 * What a session walks, as the queue shows it: the day's work (above the
 * fold); narrowed to an exam (`only`, its `examKey`) or to a focus, what is
 * due of that, the budget not counted against it; with `keep` (the tweak
 * `a focus keeps to the day's budget`) a focus is what is above the fold
 * of its kind.
 */
export function walkOf(items: QueueItem[], now: Date, budget: number, only: string | null, focus: Focus, keep = false): QueueItem[] {
  if (only === null && focus === 'all') return dueToday(items, now, budget);
  if (only === null && keep) return dueToday(items, now, budget).filter((i) => inFocus(i, focus));
  return dueNow(items, now).filter((i) => (only === null || (!!i.exam && examKey(i.exam) === only)) && inFocus(i, focus));
}

// ── the sieve ────────────────────────────────────────────────────

/**
 * The day sieved by deck and tag, on this device: `only` keeps what matches
 * one of its entries (none, everything), `not` drops what matches one. An
 * entry is a document's path, a folder's (ending `/`, all under it), a card's
 * tag as `#tag` (anywhere), or a tag within a document, `path #tag` (a tag
 * holds no `#`, so the last ` #` is where it starts); a tag is folded as the
 * deck's search folds (case, marks). What is not a card has no tags, so an
 * entry with a tag is cards alone. The queue, ⏎, a row pressed, the phone's
 * button and the remote walk the day as sieved.
 */
export interface Sieve { only: string[]; not: string[] }
export const NO_SIEVE: Sieve = { only: [], not: [] };
export const sieveOn = (s: Sieve): boolean => s.only.length + s.not.length > 0;

/** An entry read: where (a document, a folder ending `/`), a tag, or both. */
export function entryParts(entry: string): { where?: string; tag?: string } {
  if (entry.startsWith('#')) return { tag: entry.slice(1) };
  const at = entry.lastIndexOf(' #');
  return at > 0 ? { where: entry.slice(0, at), tag: entry.slice(at + 2) } : { where: entry };
}

/** The entry for a tag within a document. */
export const tagEntry = (where: string, tag: string): string => `${where} #${tag}`;

/** Whether an item matches one entry of a sieve. */
export function matchesEntry(item: QueueItem, entry: string): boolean {
  const { where, tag } = entryParts(entry);
  if (where !== undefined && !(where.endsWith('/') ? item.path.startsWith(where) : item.path === where)) return false;
  if (tag === undefined) return true;
  const t = foldText(tag);
  return item.kind === 'card' && !!item.tags?.some((x) => foldText(x) === t);
}

/** The items the sieve lets through, in their order. */
export function sieved<T extends QueueItem>(items: T[], s: Sieve): T[] {
  if (!sieveOn(s)) return items;
  return items.filter((i) => (!s.only.length || s.only.some((e) => matchesEntry(i, e))) && !s.not.some((e) => matchesEntry(i, e)));
}

/** Two sieves alike, entry for entry. */
export const sameSieve = (a: Sieve, b: Sieve): boolean => a.only.join('\n') === b.only.join('\n') && a.not.join('\n') === b.not.join('\n');

/** Where an entry stands in a sieve. */
export const sieveState = (s: Sieve, entry: string): 'only' | 'not' | 'off' => (s.only.includes(entry) ? 'only' : s.not.includes(entry) ? 'not' : 'off');

/** An entry set to `to`: kept only, left out, or neither; it is in one list at most. */
export function withEntry(s: Sieve, entry: string, to: 'only' | 'not' | 'off'): Sieve {
  const only = s.only.filter((e) => e !== entry);
  const not = s.not.filter((e) => e !== entry);
  if (to === 'only') only.push(entry);
  else if (to === 'not') not.push(entry);
  return { only, not };
}

/** `only` (a row pressed) or `not` (its −) pressed: on if it was not that, off if it was. */
export const toggleEntry = (s: Sieve, entry: string, which: 'only' | 'not'): Sieve => withEntry(s, entry, sieveState(s, entry) === which ? 'off' : which);

/** A sieve as stored (`.ilmi/state.json`): lists of strings, each once; anything else is none. */
export function cleanSieve(x: unknown): Sieve {
  const list = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((e): e is string => typeof e === 'string' && e.length > 1))] : []);
  const o = (x && typeof x === 'object' ? x : {}) as { only?: unknown; not?: unknown };
  const only = list(o.only);
  return { only, not: list(o.not).filter((e) => !only.includes(e)) };
}

/** A deck the day can be sieved by: its entry (its path), how many items it has today, and its cards' tags within it (`path #tag`), each with its count. */
export interface SieveDeck { entry: string; n: number; tags: [string, number][] }

/**
 * What the day can be sieved by: its documents, most items first, each with
 * the tags of its cards due (folded alike, the first spelling met; most used
 * first). Then every entry on that the day no longer has, at 0, so nothing
 * sieves out of sight: a tag within a document listed has it under it, any
 * other is a row of its own.
 */
export function sieveTree(items: readonly QueueItem[], s: Sieve = NO_SIEVE): SieveDeck[] {
  const decks = new Map<string, { n: number; tags: Map<string, [string, number]> }>();
  for (const i of items) {
    let d = decks.get(i.path);
    if (!d) decks.set(i.path, (d = { n: 0, tags: new Map() }));
    d.n++;
    if (i.kind === 'card') for (const t of i.tags ?? []) {
      const k = foldText(t);
      const e = d.tags.get(k);
      if (e) e[1]++; else d.tags.set(k, [tagEntry(i.path, t), 1]);
    }
  }
  const by = (a: [string, number], b: [string, number]) => b[1] - a[1] || a[0].localeCompare(b[0]);
  const out: SieveDeck[] = [...decks].map(([entry, d]) => ({ entry, n: d.n, tags: [...d.tags.values()].sort(by) }));
  out.sort((a, b) => b.n - a.n || a.entry.localeCompare(b.entry));
  const listed = (e: string) => out.some((d) => d.entry === e || d.tags.some(([t]) => t === e));
  for (const e of [...s.only, ...s.not]) {
    if (listed(e)) continue;
    const { where, tag } = entryParts(e);
    const deck = tag !== undefined && where !== undefined ? out.find((d) => d.entry === where) : undefined;
    if (deck) deck.tags.push([e, 0]); else out.push({ entry: e, n: 0, tags: [] });
  }
  return out;
}

/** A budget as stored: a whole number of elements, 0 for none. */
export function cleanBudget(n: unknown): number {
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

// ── exams ────────────────────────────────────────────────────────

/** An exam's name: its label, else `exam`. */
export const examName = (e: { label?: string }): string => e.label ?? 'exam';

/**
 * What a row brought before an exam says, quietly: `for the midterm`, or
 * `for midterm 2` when the label is numbered or a name of its own.
 */
export function forExam(e: { label?: string }): string {
  const name = examName(e);
  return /\d$/.test(name) || /^\p{Lu}/u.test(name) ? `for ${name}` : `for the ${name}`;
}

/** How far off an exam's day is: `today`, `tomorrow`, `in 19d`. Always days: the count is what matters. */
export function examWhen(day: string, now: Date): string {
  const d = Math.round((dayStart(day).getTime() - dayStart(dayOf(now)).getTime()) / 86400000);
  return d <= 0 ? 'today' : d === 1 ? 'tomorrow' : `in ${d}d`;
}

/** An exam's day as the top strip writes a day: `wed 18 nov`. */
export const examDay = (day: string): string => dayLabel(dayStart(day));

/** What is left before an exam, in a line each: the cards, the reading. Empty lines left out. */
export function leftLines(left: { cards: number; unready: number; sources: number; blocks: number; passes: number }): { cards?: string; reading?: string } {
  const out: { cards?: string; reading?: string } = {};
  if (left.cards) out.cards = left.unready ? `${left.unready} of ${left.cards} not yet stable` : `all ${left.cards} stable past it`;
  const reading = [
    left.sources ? `${left.blocks} block${left.blocks === 1 ? '' : 's'} left in ${left.sources} source${left.sources === 1 ? '' : 's'}` : '',
    left.passes ? `${left.passes} to revisit` : '',
  ].filter(Boolean);
  if (reading.length) out.reading = reading.join(', ');
  return out;
}
