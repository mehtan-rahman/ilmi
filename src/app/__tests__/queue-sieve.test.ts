// @vitest-environment jsdom
// The day sieved by deck and tag (items.ts's `Sieve`): two decks and a
// source, some cards tagged. The model (an entry matched, only and not,
// round by a press, as stored, the chips with their counts) and the queue's
// row: a chip pressed keeps that alone, again leaves it out, again lets it
// back; the legend says so, ⏎ walks the day as sieved, an entry the day no
// longer has still shows, `+ n more` past ten.

import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { parse } from '../../format/index.js';
import { docItems, isDue, type QueueItem } from '../../schedule/index.js';
import { setClockDay, appNow } from '../clock.js';
import { NO_SIEVE, cleanSieve, matchesEntry, nextSieve, sieveChips, sieveWords, sieved, walkOf, type Sieve } from '../items.js';
import { emptyPanes, openTab } from '../panes.js';
import { useApp, type DocInfo } from '../store.js';

vi.mock('../vault.js', async (orig) => ({ ...(await orig<typeof import('../vault.js')>()), refreshQueue: () => {} }));
vi.mock('@tauri-apps/plugin-log', async (orig) => ({ ...(await orig<typeof import('@tauri-apps/plugin-log')>()), info: async () => {} }));
const { Queue } = await import('../Queue.js');
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ARABIC = `---
type: deck
title: safwa
---

كَتَبَ يَكْتُبُ كِتَابَة ::: to write
<!-- sr tag=صحيح,مجرد,نصر -->

أَكْرَمَ يُكْرِمُ إِكْرَام ::: to honour
<!-- sr tag=صحيح,مزيد,إفعال -->

قَالَ يَقُوْلُ قَوْل ::: to say
<!-- sr tag=أجوف,مجرد,نصر -->
`;
const BIO = `---
type: deck
title: biology
---

What carries oxygen in blood? :: haemoglobin
<!-- sr tag=Blood -->

{{c1::Mitochondria}} make {{c2::ATP}}.
`;
const NOTES = `---
type: source
title: reading
read: due=2026-12-01 ivl=3 reps=1 pos=0
---

A paragraph to read.
`;
const FILES: Record<string, string> = { 'arabic/safwa.md': ARABIC, 'bio.md': BIO, 'notes.md': NOTES };

let queue: QueueItem[] = [];
let built: QueueItem[] = [];
const docs: Record<string, DocInfo> = {};
beforeAll(() => {
  setClockDay('2026-12-05');
  for (const [p, text] of Object.entries(FILES)) {
    const doc = parse(text).doc;
    queue.push(...docItems(p, doc, appNow()));
    docs[p] = { type: p === 'notes.md' ? 'source' : 'deck', frozen: false, cards: doc.blocks.filter((b) => b.kind === 'card').length, due: 0, title: p === 'arabic/safwa.md' ? 'safwa' : p === 'bio.md' ? 'biology' : 'reading' } as DocInfo;
  }
  built = queue;
  queue = queue.filter((i) => isDue(i, appNow()));
});

let host: HTMLDivElement;
let root: Root | null = null;
async function mount() {
  useApp.setState({ vault: '/x', docs, queue, examFilter: null, queueFocus: 'all', queueSieve: NO_SIEVE, log: [], budget: 0, phone: false, session: null, sideSheet: false, panes: openTab(emptyPanes(), ':queue/today') });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () => { root!.render(createElement(Queue, { scope: 'today', active: true })); });
}
afterEach(() => { if (root) { act(() => root!.unmount()); host.remove(); root = null; } });
const chip = (e: string) => host.querySelector<HTMLButtonElement>(`.sieve-row button[data-sieve="${e}"]`)!;
const chips = () => Array.from(host.querySelectorAll<HTMLButtonElement>('.sieve-row button[data-sieve]')).map((b) => b.textContent);
const rows = () => Array.from(host.querySelectorAll<HTMLElement>('.qlist li:not(.fold)'));
const legend = () => host.querySelector('.legend')?.textContent;
const press = (e: string) => act(async () => { chip(e).click(); });

describe('the sieve, as a model', () => {
  it('an entry: a document, a folder, a card\'s tag folded; every item of a card carries its tags', () => {
    // the reverse, held back today as a new card's sibling, carries them as well
    const write = built.filter((i) => i.kind === 'card' && i.text.includes('كَتَبَ'));
    expect(write.map((i) => i.kind === 'card' && i.dir)).toEqual(['f', 'r']);
    expect(write.every((i) => matchesEntry(i, '#نصر'))).toBe(true);
    const blood = queue.find((i) => i.kind === 'card' && i.text.startsWith('What'))!;
    expect(matchesEntry(blood, '#blood')).toBe(true);
    expect(matchesEntry(blood, 'bio.md')).toBe(true);
    expect(matchesEntry(blood, 'arabic/')).toBe(false);
    expect(write.every((i) => matchesEntry(i, 'arabic/'))).toBe(true);
    // what is not a card has no tags
    expect(queue.filter((i) => i.kind !== 'card').some((i) => matchesEntry(i, '#نصر'))).toBe(false);
  });

  it('only keeps what matches one, not drops what matches one; a press goes off → only → not → off', () => {
    const paths = (s: Sieve) => sieved(queue, s).map((i) => i.path);
    expect(sieved(queue, NO_SIEVE)).toBe(queue);
    expect(new Set(paths({ only: ['bio.md'], not: [] }))).toEqual(new Set(['bio.md']));
    expect(new Set(paths({ only: [], not: ['bio.md'] }))).toEqual(new Set(['arabic/safwa.md', 'notes.md']));
    // only a tag: its cards alone, and of them not the مزيد
    expect(sieved(queue, { only: ['#صحيح'], not: ['#مزيد'] }).map((i) => i.kind === 'card' && i.text.slice(0, 5))).toEqual(['كَتَب']);
    let s = NO_SIEVE;
    s = nextSieve(s, '#نصر'); expect(s).toEqual({ only: ['#نصر'], not: [] });
    s = nextSieve(s, '#نصر'); expect(s).toEqual({ only: [], not: ['#نصر'] });
    s = nextSieve(s, '#نصر'); expect(s).toEqual(NO_SIEVE);
    expect(sieveWords({ only: ['#a', 'bio.md'], not: ['#c'] }, (e) => (e === 'bio.md' ? 'biology' : e))).toBe('only #a, biology · not #c');
  });

  it('as stored: lists of strings, once each, an entry in only not also in not; anything else none', () => {
    expect(cleanSieve({ only: ['#a', '#a', 3, 'bio.md'], not: ['#a', '#b'] })).toEqual({ only: ['#a', 'bio.md'], not: ['#b'] });
    expect(cleanSieve('x')).toEqual(NO_SIEVE);
    expect(cleanSieve(undefined)).toEqual(NO_SIEVE);
  });

  it('the chips: the documents, most items first, then the tags, most used first, each with its count', () => {
    expect(sieveChips(queue)).toEqual([
      ['arabic/safwa.md', 3], ['bio.md', 3], ['notes.md', 1],
      ['#صحيح', 2], ['#مجرد', 2], ['#نصر', 2], ['#Blood', 1], ['#أجوف', 1], ['#إفعال', 1], ['#مزيد', 1],
    ]);
  });

  it('⏎ walks the day as sieved', () => {
    const s = { only: ['#نصر'], not: [] };
    expect(walkOf(sieved(queue, s), appNow(), 0, null, 'all').every((i) => matchesEntry(i, '#نصر'))).toBe(true);
  });
});

describe('the sieve in the queue', () => {
  it('a chip pressed: that alone, the legend saying so; again: all but that; again: everything', async () => {
    await mount();
    expect(chips()).toEqual(['safwa3', 'biology3', 'reading1', '#صحيح2', '#مجرد2', '#نصر2', '#Blood1', '#أجوف1', '#إفعال1', '#مزيد1']);
    expect(rows()).toHaveLength(7);
    await press('#نصر');
    expect(useApp.getState().queueSieve).toEqual({ only: ['#نصر'], not: [] });
    expect(chip('#نصر').dataset.on).toBe('only');
    expect(rows()).toHaveLength(2);
    expect(legend()).toBe('2 due, only #نصر, in priority order');
    // the counts stay the day's, so another chip can be weighed
    expect(chip('bio.md').textContent).toBe('biology3');
    await press('#نصر');
    expect(chip('#نصر').dataset.on).toBe('not');
    expect(rows()).toHaveLength(5);
    expect(legend()).toBe('5 due, not #نصر, in priority order');
    await press('#نصر');
    expect(chip('#نصر').dataset.on).toBe('off');
    expect(rows()).toHaveLength(7);
    expect(host.querySelector('.sieve-clear')).toBeNull();
  });

  it('decks and tags together; ⏎ walks what shows; clear lets everything back', async () => {
    await mount();
    await press('arabic/safwa.md');
    await press('#مزيد'); await press('#مزيد');
    expect(useApp.getState().queueSieve).toEqual({ only: ['arabic/safwa.md'], not: ['#مزيد'] });
    expect(rows()).toHaveLength(2);
    expect(legend()).toBe('2 due, only safwa · not #مزيد, in priority order');
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    const walked = useApp.getState().session?.items ?? [];
    expect(walked).toHaveLength(2);
    expect(walked.every((i) => i.path === 'arabic/safwa.md' && !matchesEntry(i, '#مزيد'))).toBe(true);
    await act(async () => { host.querySelector<HTMLButtonElement>('.sieve-clear')!.click(); });
    expect(useApp.getState().queueSieve).toEqual(NO_SIEVE);
    expect(rows()).toHaveLength(7);
  });

  it('an entry on that the day no longer has still shows, at 0, so nothing sieves out of sight', async () => {
    await mount();
    await act(async () => { useApp.setState({ queueSieve: { only: [], not: ['#gone'] } }); });
    expect(chip('#gone').textContent).toBe('#gone0');
    expect(chip('#gone').dataset.on).toBe('not');
  });

  it('past ten chips: `+ n more`, then `fewer`; a chip that is on always shows', async () => {
    await mount();
    expect(chips()).toHaveLength(10);
    expect(host.querySelector('.sieve-more')).toBeNull();
    // eleven entries: one more tag
    await act(async () => { useApp.setState({ queue: queue.map((i) => (i.kind === 'card' && i.text.includes('ATP') ? { ...i, tags: ['cell'] } : i)) }); });
    expect(chips()).toHaveLength(10);
    const more = host.querySelector<HTMLButtonElement>('.sieve-more')!;
    expect(more.textContent).toBe('+ 1 more');
    await act(async () => { more.click(); });
    expect(chips()).toHaveLength(11);
    expect(host.querySelector('.sieve-more')!.textContent).toBe('fewer');
    await press('#cell');
    await act(async () => { host.querySelector<HTMLButtonElement>('.sieve-more')!.click(); });
    expect(chips().some((c) => c?.startsWith('#cell'))).toBe(true);
    expect(chip('#cell').dataset.on).toBe('only');
  });
});
