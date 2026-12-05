// @vitest-environment jsdom
// The day sieved by deck and tag (items.ts's `Sieve`): two decks and a
// source, some cards tagged. The model (an entry matched, only and not,
// round by a press, as stored, the entries with their counts) and the
// queue's one word, `filter`: the list it opens (the decks, each dropping its
// own tags down, narrowed as typed, the keys its own), a row pressed going
// round only → not → off, what is on shown after the word with × to take it
// off, ⏎ walking the day as sieved, an entry the day no longer has still
// listed, closed by Escape or a press elsewhere.

import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { parse } from '../../format/index.js';
import { docItems, isDue, type QueueItem } from '../../schedule/index.js';
import { setClockDay, appNow } from '../clock.js';
import { NO_SIEVE, cleanSieve, matchesEntry, toggleEntry, withEntry, entryParts, sieveTree, sieved, tagEntry, walkOf, type Sieve } from '../items.js';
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
const word = () => host.querySelector<HTMLButtonElement>('.sieve-word');
const openList = () => act(async () => { word()!.click(); });
/** A row as read: its mark, its name and its count (the chevron aside). */
const said = (b: HTMLElement) => ['.sv-mark', '.sv-name', '.sv-n'].map((c) => b.querySelector(c)?.textContent ?? '').join('');
const listed = () => Array.from(host.querySelectorAll<HTMLElement>('.sieve-pop .sv-row')).map(said);
const drop = (e: string) => act(async () => { row(e).querySelector<HTMLElement>('.sv-drop')!.click(); });
const row = (e: string) => host.querySelector<HTMLButtonElement>(`.sieve-pop .sv-row[data-sieve="${e}"]`)!;
const onChips = () => Array.from(host.querySelectorAll<HTMLElement>('.sieve-on')).map((c) => `${c.dataset.on}:${c.querySelector('.sieve-label')!.textContent}`);
const rows = () => Array.from(host.querySelectorAll<HTMLElement>('.qlist li:not(.fold)'));
const legend = () => host.querySelector('.legend')?.textContent;
const press = (e: string) => act(async () => { row(e).click(); });
const leaveOut = (e: string) => act(async () => { row(e).querySelector<HTMLElement>('.sv-out')!.click(); });
const field = () => host.querySelector<HTMLInputElement>('.sieve-pop .sv-field')!;
const type = (text: string) => act(async () => {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  set.call(field(), text);
  field().dispatchEvent(new Event('input', { bubbles: true }));
});
const keyIn = (k: string) => act(async () => { field().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); });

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

  it('a tag within a deck: that deck\'s cards with it; the last ` #` is where the tag starts', () => {
    expect(entryParts('#نصر')).toEqual({ tag: 'نصر' });
    expect(entryParts('arabic/safwa.md')).toEqual({ where: 'arabic/safwa.md' });
    expect(entryParts('a b/c #d.md #نصر')).toEqual({ where: 'a b/c #d.md', tag: 'نصر' });
    expect(tagEntry('arabic/safwa.md', 'نصر')).toBe('arabic/safwa.md #نصر');
    const write = queue.find((i) => i.kind === 'card' && i.text.includes('كَتَبَ'))!;
    expect(matchesEntry(write, 'arabic/safwa.md #نصر')).toBe(true);
    expect(matchesEntry(write, 'arabic/ #نصر')).toBe(true);
    expect(matchesEntry(write, 'bio.md #نصر')).toBe(false);
    expect(matchesEntry(write, 'arabic/safwa.md #Blood')).toBe(false);
  });

  it('only keeps what matches one, not drops what matches one; a row pressed keeps only it, its − leaves it out, each again lets it be', () => {
    const paths = (s: Sieve) => sieved(queue, s).map((i) => i.path);
    expect(sieved(queue, NO_SIEVE)).toBe(queue);
    expect(new Set(paths({ only: ['bio.md'], not: [] }))).toEqual(new Set(['bio.md']));
    expect(new Set(paths({ only: [], not: ['bio.md'] }))).toEqual(new Set(['arabic/safwa.md', 'notes.md']));
    // only a tag: its cards alone, and of them not the مزيد
    expect(sieved(queue, { only: ['#صحيح'], not: ['#مزيد'] }).map((i) => i.kind === 'card' && i.text.slice(0, 5))).toEqual(['كَتَب']);
    let s = NO_SIEVE;
    s = toggleEntry(s, '#نصر', 'only'); expect(s).toEqual({ only: ['#نصر'], not: [] });
    s = toggleEntry(s, '#نصر', 'only'); expect(s).toEqual(NO_SIEVE);
    s = toggleEntry(s, '#نصر', 'not'); expect(s).toEqual({ only: [], not: ['#نصر'] });
    // from left out, kept only: in one list at most
    s = toggleEntry(s, '#نصر', 'only'); expect(s).toEqual({ only: ['#نصر'], not: [] });
    s = toggleEntry(s, '#نصر', 'not'); expect(s).toEqual({ only: [], not: ['#نصر'] });
    s = toggleEntry(s, '#نصر', 'not'); expect(s).toEqual(NO_SIEVE);
    expect(withEntry({ only: ['a.md'], not: ['#x'] }, '#x', 'off')).toEqual({ only: ['a.md'], not: [] });
  });

  it('as stored: lists of strings, once each, an entry in only not also in not; anything else none', () => {
    expect(cleanSieve({ only: ['#a', '#a', 3, 'bio.md'], not: ['#a', '#b'] })).toEqual({ only: ['#a', 'bio.md'], not: ['#b'] });
    expect(cleanSieve('x')).toEqual(NO_SIEVE);
    expect(cleanSieve(undefined)).toEqual(NO_SIEVE);
  });

  it('the tree: the decks, most items first, each with its cards\' tags within it, most used first, with counts', () => {
    expect(sieveTree(queue)).toEqual([
      { entry: 'arabic/safwa.md', n: 3, tags: [['arabic/safwa.md #صحيح', 2], ['arabic/safwa.md #مجرد', 2], ['arabic/safwa.md #نصر', 2], ['arabic/safwa.md #أجوف', 1], ['arabic/safwa.md #إفعال', 1], ['arabic/safwa.md #مزيد', 1]] },
      { entry: 'bio.md', n: 3, tags: [['bio.md #Blood', 1]] },
      { entry: 'notes.md', n: 1, tags: [] },
    ]);
    // an entry on the day no longer has: under its deck when that is listed, else a row of its own
    const t = sieveTree(queue, { only: ['bio.md #gone'], not: ['#old', 'old.md'] });
    expect(t.find((d) => d.entry === 'bio.md')!.tags).toEqual([['bio.md #Blood', 1], ['bio.md #gone', 0]]);
    expect(t.slice(3)).toEqual([{ entry: '#old', n: 0, tags: [] }, { entry: 'old.md', n: 0, tags: [] }]);
  });

  it('⏎ walks the day as sieved', () => {
    const s = { only: ['#نصر'], not: [] };
    expect(walkOf(sieved(queue, s), appNow(), 0, null, 'all').every((i) => matchesEntry(i, '#نصر'))).toBe(true);
  });
});

describe('the sieve in the queue', () => {
  it('one word, `filter`, at the end of the focus line; nothing listed until it is pressed', async () => {
    await mount();
    expect(word()?.textContent).toBe('filter');
    expect(word()!.dataset.on).toBe('0');
    expect(host.querySelector('.focus-line .focus-row + .sieve')).not.toBeNull();
    // the focus's own row is only its four words
    expect(host.querySelectorAll('.focus-row button')).toHaveLength(4);
    expect(host.querySelector('.sieve-pop')).toBeNull();
    expect(onChips()).toEqual([]);
    expect(rows()).toHaveLength(7);
  });

  it('the list: the decks with their counts; ▸ drops a deck\'s tags down under it, without pressing the deck', async () => {
    await mount();
    await openList();
    expect(listed()).toEqual(['safwa3', 'biology3', 'reading1']);
    await drop('arabic/safwa.md');
    expect(useApp.getState().queueSieve).toEqual(NO_SIEVE);
    expect(listed()).toEqual(['safwa3', '#صحيح2', '#مجرد2', '#نصر2', '#أجوف1', '#إفعال1', '#مزيد1', 'biology3', 'reading1']);
    expect(row('arabic/safwa.md #نصر').dataset.nested).toBe('1');
    await drop('arabic/safwa.md');
    expect(listed()).toEqual(['safwa3', 'biology3', 'reading1']);
  });

  it('a tag pressed under its deck: that deck\'s cards with it; its −: all but those; again, back', async () => {
    await mount();
    await openList();
    await drop('arabic/safwa.md');
    await press('arabic/safwa.md #نصر');
    expect(useApp.getState().queueSieve).toEqual({ only: ['arabic/safwa.md #نصر'], not: [] });
    expect(row('arabic/safwa.md #نصر').querySelector('.sv-mark')!.textContent).toBe('✓');
    expect(rows()).toHaveLength(2);
    expect(onChips()).toEqual(['only:safwa #نصر']);
    expect(word()!.dataset.on).toBe('1');
    // the counts stay the day's, so another can be weighed
    expect(said(row('bio.md'))).toBe('biology3');
    // pressed again: no longer
    await press('arabic/safwa.md #نصر');
    expect(rows()).toHaveLength(7);
    expect(onChips()).toEqual([]);
    await leaveOut('arabic/safwa.md #نصر');
    expect(row('arabic/safwa.md #نصر').dataset.on).toBe('not');
    expect(row('arabic/safwa.md #نصر').querySelector('.sv-mark')!.textContent).toBe('');
    expect(row('arabic/safwa.md #نصر').querySelector('.sv-out')!.getAttribute('title')).toBe('let it back');
    expect(rows()).toHaveLength(5);
    expect(onChips()).toEqual(['not:not safwa #نصر']);
    await leaveOut('arabic/safwa.md #نصر');
    expect(rows()).toHaveLength(7);
    expect(onChips()).toEqual([]);
    expect(legend()).toBe('7 due, in priority order');
  });

  it('opened again, a deck with a tag of its own on is dropped down, so what is on is in view', async () => {
    await mount();
    await act(async () => { useApp.setState({ queueSieve: { only: [], not: ['arabic/safwa.md #مزيد'] } }); });
    await openList();
    expect(listed()).toContain('#مزيد1');
    expect(row('arabic/safwa.md #مزيد').dataset.on).toBe('not');
    expect(row('arabic/safwa.md').querySelector('.sv-drop')!.getAttribute('data-down')).toBe('1');
  });

  it('typed: a deck by its name, a tag by its own with its deck shown over it; → ← drop and lift; ⏎ presses; Escape closes', async () => {
    await mount();
    await openList();
    await type('مزيد');
    expect(listed()).toEqual(['safwa3', '#مزيد1']);
    await type('BLOOD');
    expect(listed()).toEqual(['biology3', '#Blood1']);
    await keyIn('ArrowDown');
    await keyIn('Enter');
    expect(useApp.getState().queueSieve).toEqual({ only: ['bio.md #Blood'], not: [] });
    // ⇧⏎ leaves it out instead
    await act(async () => { field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true })); });
    expect(useApp.getState().queueSieve).toEqual({ only: [], not: ['bio.md #Blood'] });
    // ⏎ in the list never entered the queue
    expect(useApp.getState().session).toBeNull();
    await type('');
    // the lit row is the first: → drops safwa down, ← lifts it
    await keyIn('ArrowUp'); await keyIn('ArrowUp');
    await keyIn('ArrowRight');
    expect(listed()).toHaveLength(3 + 6);
    await keyIn('ArrowDown');
    await keyIn('ArrowLeft');
    expect(listed()).toEqual(['safwa3', 'biology3', 'reading1']);
    await type('nothing like it');
    expect(host.querySelector('.sv-none')?.textContent).toBe('nothing by that name today');
    await keyIn('Escape');
    expect(host.querySelector('.sieve-pop')).toBeNull();
  });

  it('what is on, after the word: × takes it off; clear in the list lets everything back; ⏎ walks what shows', async () => {
    await mount();
    await openList();
    await press('arabic/safwa.md');
    await drop('arabic/safwa.md');
    await leaveOut('arabic/safwa.md #مزيد');
    expect(useApp.getState().queueSieve).toEqual({ only: ['arabic/safwa.md'], not: ['arabic/safwa.md #مزيد'] });
    expect(onChips()).toEqual(['only:safwa', 'not:not safwa #مزيد']);
    expect(rows()).toHaveLength(2);
    // a press elsewhere closes the list
    await act(async () => { document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); });
    expect(host.querySelector('.sieve-pop')).toBeNull();
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    const walked = useApp.getState().session?.items ?? [];
    expect(walked).toHaveLength(2);
    expect(walked.every((i) => i.path === 'arabic/safwa.md' && !matchesEntry(i, '#مزيد'))).toBe(true);
    await act(async () => { host.querySelector<HTMLButtonElement>('.sieve-on[data-sieve="arabic/safwa.md #مزيد"] .sieve-off')!.click(); });
    expect(useApp.getState().queueSieve).toEqual({ only: ['arabic/safwa.md'], not: [] });
    await openList();
    await act(async () => { host.querySelector<HTMLButtonElement>('.sv-clear')!.click(); });
    expect(useApp.getState().queueSieve).toEqual(NO_SIEVE);
    expect(rows()).toHaveLength(7);
  });

  it('an entry on that the day no longer has is still shown and listed, at 0, so nothing sieves out of sight', async () => {
    await mount();
    await act(async () => { useApp.setState({ queueSieve: { only: [], not: ['#gone'] } }); });
    expect(onChips()).toEqual(['not:not #gone']);
    await openList();
    expect(said(row('#gone'))).toBe('#gone0');
    expect(row('#gone').dataset.on).toBe('not');
  });

  it('with nothing to choose between (one deck, no tags) there is no word', async () => {
    await mount();
    await act(async () => { useApp.setState({ queue: queue.filter((i) => i.path === 'notes.md') }); });
    expect(word()).toBeNull();
  });
});
