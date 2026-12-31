// @vitest-environment jsdom
// What is marked in a book in EPUB (milestones 100 and 101): bookmarks,
// highlights and passages by their places, in the file a PDF's are in; the
// passages in the queue, moved by the same three; the palette's lists. And
// what the pages are drawn of (`words`, `drawAll`), and the type they are set in.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { marksMap, marksMerged, marksPath, parseMarks, parseTextMarks } from '../../vault/marks.js';
import type { Paragraph } from '../epub.js';

vi.mock('@tauri-apps/plugin-dialog', () => ({ open: async () => null }));
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: async () => {} }));
const HASH = 'ef'.repeat(32);
const BOOK = 'books/small.epub';
const files = new Map<string, string>();
const opened: string[] = [];
const fakeVault = {
  root: '/v',
  abs: (rel: string) => `/v/${rel}`,
  fs: {
    blobAt: (abs: string) => (abs === `/v/${BOOK}` ? HASH : null),
    stat: async (p: string) => (files.has(p) || [...files.keys()].some((k) => k.startsWith(`${p}/`)) ? { mtimeMs: 0, size: 0, isDir: !files.has(p) } : null),
    readText: async (p: string) => { const t = files.get(p); if (t === undefined) throw new Error(`no ${p}`); return t; },
    writeText: async (p: string, text: string) => { files.set(p, text); },
    mkdir: async () => {},
    readDir: async (dir: string) => [...files.keys()].filter((k) => k.startsWith(`${dir}/`)).map((k) => ({ name: k.slice(dir.length + 1), isDir: false, isFile: true })),
  },
};
vi.mock('../vault.js', async (orig) => ({ ...(await orig<typeof import('../vault.js')>()), currentVault: () => fakeVault, openNode: (id: string) => { opened.push(id); } }));

const { useApp } = await import('../store.js');
const { bookFor, loadMarks, markList, setMark, textMarksOf } = await import('../book.js');
const { actOnPassage, keepWords, passageItems } = await import('../passages.js');
const { addTextLens } = await import('../epubLens.js');
const { drawAll, saidOf, words } = await import('../epubPages.js');
const { DEFAULT_BOOK_TYPE, SIZE_MAX, cleanBookType, sized } = await import('../bookType.js');
const { minutesLeft, readOn } = await import('../epub.js');

const FILE = `/v/${marksPath(HASH)}`;
const onDisk = () => marksMap(files.get(FILE) ?? null) ?? {};
const flushed = async () => { await new Promise((r) => setTimeout(r, 30)); };

beforeEach(async () => {
  useApp.setState({ vault: '/v', docs: { [BOOK]: { title: 'the small book', type: 'source' } } as never });
  await loadMarks(HASH);
  for (const k of Object.keys(textMarksOf(HASH))) await setMark(HASH, k, null);
});

describe('what is marked in a book in epub', () => {
  it('is read by its place, a PDF\'s entries and ones of a later version left out and left alone', () => {
    const text = JSON.stringify({
      'b-1': { kind: 'bookmark', place: '3:12:40', name: 'the premise', at: 5 },
      'h-1': { kind: 'highlight', range: '3:12:40-3:13:5', text: 'some words', ink: 9, at: 6 },
      's-3:1:0-3:1:4': { kind: 'passage', range: '3:1:0-3:1:4', text: 'four', at: 7, made: '2026-12-30', due: '2027-01-02', ivl: 3, reps: 1 },
      'b-pdf': { kind: 'bookmark', page: 2, y: 0.5, name: 'a page', at: 1 },
      'h-bad': { kind: 'highlight', range: '3:12', text: 'no place', at: 6 },
      'x-later': { kind: 'something', at: 1 },
    });
    expect(Object.keys(parseTextMarks(text)).sort()).toEqual(['b-1', 'h-1', 's-3:1:0-3:1:4']);
    expect(parseTextMarks(text)['s-3:1:0-3:1:4']).toEqual({ kind: 'passage', range: '3:1:0-3:1:4', text: 'four', at: 7, made: '2026-12-30', due: '2027-01-02', ivl: 3, reps: 1 });
    expect(Object.keys(parseMarks(text))).toEqual(['b-pdf']);
    // two devices' entries, laid over one another a key at a time
    const base = marksMap(text)!;
    const merged = marksMerged(base, [['h-1', null], ['b-2', JSON.stringify({ kind: 'bookmark', place: '1:1:0', name: 'the start', at: 9 })]]);
    expect(Object.keys(parseTextMarks(JSON.stringify(merged))).sort()).toEqual(['b-1', 'b-2', 's-3:1:0-3:1:4']);
    expect(merged['x-later']).toEqual({ kind: 'something', at: 1 });
  });

  it('a passage kept is in the queue on its day, named by its words, and moved by next, later and dismiss', async () => {
    expect((await keepWords(BOOK, '3:12:40-3:12:60', 'the words that come back'))?.hash).toBe(HASH);
    await flushed();
    expect(onDisk()).toHaveProperty(['s-3:12:40-3:12:60']);
    const later = new Date(Date.now() + 40 * 86400000);
    const [item] = passageItems(later);
    expect(item).toMatchObject({ kind: 'section', path: BOOK, heading: 'the words that come back', passage: { hash: HASH, boxes: '3:12:40-3:12:60', text: 'the words that come back' } });
    if (item?.kind !== 'section') throw new Error('no passage');
    await actOnPassage(item, 'on');
    const next = textMarksOf(HASH)['s-3:12:40-3:12:60']!;
    expect(next).toMatchObject({ kind: 'passage', range: '3:12:40-3:12:60', text: 'the words that come back', reps: 1 });
    await actOnPassage(passageItems(later)[0] as typeof item, 'done');
    expect(passageItems(later)).toEqual([]);
    // dismissed, its words are still marked
    expect(textMarksOf(HASH)['s-3:12:40-3:12:60']).toMatchObject({ kind: 'passage', text: 'the words that come back' });
    expect(textMarksOf(HASH)['s-3:12:40-3:12:60']).not.toHaveProperty('due');
  });

  it('is listed in the palette in the order of the book, and gone to', async () => {
    expect(bookFor(HASH, 1)).toBe(BOOK);
    await setMark(HASH, 'b-late', { kind: 'bookmark', place: '10:1:0', name: 'later on', at: 1 });
    await setMark(HASH, 'b-early', { kind: 'bookmark', place: '2:9:0', name: 'early on', at: 2 });
    await setMark(HASH, 'h-1', { kind: 'highlight', range: '4:1:0-4:1:9', text: 'nine lett', ink: 1, at: 3 });
    expect((await markList('bookmarks', BOOK)).map((r) => r.title)).toEqual(['early on', 'later on']);
    expect((await markList('highlights', BOOK)).map((r) => [r.title, r.page])).toEqual([['nine lett', undefined]]);
    expect(await markList('passages', BOOK)).toEqual([]);
    const all = await markList('all-bookmarks', null);
    expect(all.map((r) => [r.title, r.sub])).toEqual([['early on', 'the small book'], ['later on', 'the small book']]);
    // not open, it is opened and goes there once it is; open, it goes there
    all[1]!.go();
    expect(opened).toEqual([BOOK]);
    const gone: string[] = [];
    const off = addTextLens(BOOK, { go: (r) => { gone.push(`${r.from.chapter}:${r.from.paragraph}`); }, readHere: async () => {}, contents: () => {} });
    expect(gone).toEqual(['10:1']);
    all[0]!.go();
    expect(gone).toEqual(['10:1', '2:9']);
    off();
  });
});

describe('the pages', () => {
  const at = (ps: Paragraph[], notes = false) => { const into = document.createElement('div'); const els = drawAll(ps, false, into, notes); return { into, els }; };

  it('the letters drawn are the letters counted, whatever is laid over them', () => {
    const p: Paragraph = { k: 'p', t: 'plain slanted strong end', s: [[6, 20, 'i'], [14, 20, 'b'], [20, 20, 'n', '4:2', '1']] };
    const box = document.createElement('p');
    box.append(words(p));
    expect(box.textContent).toBe(p.t);
    expect(box.querySelector<HTMLElement>('.eb-fn')?.dataset).toMatchObject({ to: '4:2', n: '1' });
    expect(box.querySelector('.eb-fn')?.previousSibling?.textContent).toBe('strong');
  });

  it('a formula is drawn from its markup, its letters counted, and kept as its TeX', () => {
    const f = '<math><msup><mi>x</mi><mn>2</mn></msup></math>';
    const p: Paragraph = { k: 'p', t: 'so x2 and y ok', s: [[3, 5, 'f', f], [3, 9, 'i'], [10, 11, 'f', '<math><mi>y</mi></math>', '\\upsilon']] };
    const box = document.createElement('p');
    box.append(words(p));
    expect(box.textContent).toBe(p.t);
    expect(box.querySelectorAll('math')).toHaveLength(2);
    expect(box.querySelector('em math msup mn')?.textContent).toBe('2');
    expect(saidOf(p)).toBe('so $x^2$ and $\\upsilon$ ok');
    // any part of one is all of it; what is beside it is not
    expect(saidOf(p, 0, 4)).toBe('so $x^2$');
    expect(saidOf(p, 4, 9)).toBe('$x^2$ and');
    expect(saidOf(p, 5, 10)).toBe(' and ');
    // letters that are not the paragraph's: the words stand
    box.replaceChildren(words({ ...p, s: [[3, 5, 'f', '<math><mi>z</mi></math>']] }));
    expect(box.querySelector('math')).toBeNull();
    expect(box.textContent).toBe(p.t);
  });

  it('an equation that is all of its paragraph stands in the middle', () => {
    const f = '<math><mi>x</mi></math>';
    const { els } = at([{ k: 'p', t: 'x.', s: [[0, 1, 'f', f]] }, { k: 'p', t: 'x is', s: [[0, 1, 'f', f]] }, { k: 'li', t: 'x', s: [[0, 1, 'f', f]] }]);
    expect(els.map((e) => e!.classList.contains('eb-eq'))).toEqual([true, false, false]);
  });

  it('a note is left out of the page and kept in the count; a part of nothing but notes shows them', () => {
    const { els } = at([{ k: 'p', t: 'text' }, { k: 'p', t: 'a note', x: true }, { k: 'p', t: 'more' }]);
    expect(els.map((e) => e?.textContent ?? null)).toEqual(['text', null, 'more']);
    expect(at([{ k: 'p', t: 'a note', x: true }]).els[0]?.textContent).toBe('a note');
  });

  it('what a book says is text, never markup', () => {
    const { into } = at([{ k: 'p', t: '<img src=x onerror=alert(1)>' }]);
    expect(into.querySelector('img')).toBeNull();
    expect(into.textContent).toBe('<img src=x onerror=alert(1)>');
  });
});

describe('the type of a book', () => {
  it('each value stored that is not one of today\'s is its default', () => {
    expect(cleanBookType(null)).toEqual(DEFAULT_BOOK_TYPE);
    expect(cleanBookType({ move: 'scroll', ltr: { face: 'garamond', size: 22, lead: 'loose', margin: 'wide' }, rtl: { face: 'constructor', size: 900, lead: 'toString', margin: 4 } }))
      .toEqual({ move: 'scroll', ltr: { face: 'garamond', size: 22, lead: 'loose', margin: 'wide' }, rtl: DEFAULT_BOOK_TYPE.rtl });
  });
  it('is sized a script at a time, and no further than it goes', () => {
    let t = DEFAULT_BOOK_TYPE;
    for (let i = 0; i < 40; i++) t = sized(t, 'ltr', 1);
    expect([t.ltr.size, t.rtl.size]).toEqual([SIZE_MAX, DEFAULT_BOOK_TYPE.rtl.size]);
    expect(sized(t, 'ltr', 0)).toEqual(DEFAULT_BOOK_TYPE);
  });
});

describe('how far a book is read', () => {
  it('reading on moves it; a jump ahead does not, until pages are read there; going back never does', () => {
    expect(readOn({ letters: 100, jump: null }, 900)).toEqual({ letters: 900, jump: null });
    expect(readOn({ letters: 100, jump: null }, 50)).toEqual({ letters: 100, jump: null });
    const jumped = { letters: 100, jump: 50_000 };
    expect(readOn(jumped, 50_000)).toBe(jumped);
    expect(readOn(jumped, 53_000)).toBe(jumped);
    expect(readOn(jumped, 54_100)).toEqual({ letters: 54_100, jump: null });
    // a jump back, then on past where it was read to
    expect(readOn({ letters: 100, jump: 20 }, 300)).toEqual({ letters: 300, jump: null });
  });
  it('the minutes left are to the next name in the contents, else to the end', () => {
    const o = { rtl: false, parts: [{ chapter: 1, paragraph: 1, letters: 12_300 }, { chapter: 2, paragraph: 1, letters: 12_300 }], toc: [{ before: 0 }, { before: 12_300 }] } as never;
    expect([minutesLeft(o, 0), minutesLeft(o, 6150), minutesLeft(o, 12_300)]).toEqual([10, 5, 10]);
  });
});
