// @vitest-environment jsdom
// The shelf (milestone 98) over a collection in memory: the planks, what
// putting a book on one does to the queue, its tags and look, what adding
// does, and the view with its keys, its menu, the drag and the inspector.

import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { meta, parse, type Doc, type ShelfLine } from '../../format/index.js';
import { Vault, storeFs } from '../../vault/index.js';
import { memStore } from '../../vault/mem-store.js';

let vault: Vault;
const opened: string[] = [];
vi.mock('../vault.js', async (orig) => ({ ...(await orig<typeof import('../vault.js')>()), currentVault: () => vault, openNode: vi.fn((p: string) => { opened.push(p); }) }));
vi.mock('../clock.js', () => ({ appNow: () => new Date(2026, 11, 30, 9) }));
const covers: string[] = [];
const HASH = 'ab'.repeat(32);
vi.mock('../covers.js', () => ({
  coverOf: vi.fn(async (rel: string) => { covers.push(rel); return { hash: HASH, pages: 208 }; }),
  keepPicture: vi.fn(async () => HASH),
  useCovers: () => ({ of: () => null, ready: true }),
}));

vi.mock('../fetch.js', async (orig) => ({
  ...(await orig<typeof import('../fetch.js')>()),
  readPdfBook: vi.fn(async (p: string) => { if (p.includes('broken')) throw new Error('no pages'); return { bytes: new TextEncoder().encode('%PDF-1.7\n'), title: 'Range', author: 'David Epstein', pages: 339, cover: HASH }; }),
}));

const { useApp } = await import('../store.js');
type DocInfo = import('../store.js').DocInfo;
const B = await import('../bookshelf.js');
const { Shelf, ShelfBook } = await import('../Shelf.js');
const { undoNotice } = await import('../land.js');
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const infoFrom = (doc: Doc): DocInfo => {
  const m = meta(doc);
  return { type: m.type ?? 'note', frozen: !!m.frozen, cards: 0, due: 0, ...(m.title ? { title: m.title } : {}), ...(m.author ? { author: m.author } : {}), ...(m.shelf ? { shelf: m.shelf } : {}), ...(m.read ? { read: m.read } : {}), ...(m.tabs ? { tabs: true as const } : {}), ...(m.pdf ? { pdf: m.pdf } : {}) } as DocInfo;
};
/** The store told what the collection holds, as the app's events tell it. */
async function sync(): Promise<void> {
  const docs: Record<string, DocInfo> = {};
  for (const p of [...vault.documents(), ...vault.alone()]) docs[p] = infoFrom((await vault.read(p)).doc);
  await act(async () => { useApp.setState({ docs, docsKnown: true }); });
}
const fm = async (p: string) => meta((await vault.read(p)).doc);

const FILES: Record<string, string> = {
  'books/hamming.md': '---\ntype: source\ntitle: The Art of Doing Science and Engineering\nauthor: Richard W. Hamming\nshelf: on=reading since=2026-12-01 tags=nonfiction pages=432\nread: due=2026-12-30 ivl=1d reps=3 pos=100\n---\nx\n',
  'books/stoner.md': '---\ntype: source\ntitle: Stoner\nauthor: John Williams\nshelf: on=unread since=2026-12-02 tags=novels\n---\nx\n',
  'books/emma.md': '---\ntype: source\ntitle: Emma\nshelf: on=finished since=2025-03-02 tags=novels\n---\nx\n',
  'books/piranesi.md': '---\ntype: source\ntitle: Piranesi\nshelf: on=finished since=2026-02-02 tags=novels\n---\nx\n',
  'course.md': '---\ntype: note\ntabs: true\n---\n',
  'course/one.md': 'one\n',
  'course/two.md': 'two\n',
  'essay.md': '---\ntype: source\n---\nx\n',
  'note.md': 'mine\n',
};

let host: HTMLDivElement;
let root: Root;
const q = <T extends Element = HTMLElement>(s: string) => document.querySelector<T>(s);
const qa = (s: string) => [...document.querySelectorAll<HTMLElement>(s)];
const on = (plank: string) => qa(`[data-plank="${plank}"] .bk`).map((x) => x.dataset.path);
const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); await sync(); };

beforeEach(async () => {
  opened.length = 0;
  covers.length = 0;
  const fs = storeFs(memStore(), '/v');
  await fs.mkdir('/v');
  for (const d of ['books', 'course', 'library']) await fs.mkdir(`/v/${d}`);
  for (const [p, t] of Object.entries(FILES)) await fs.writeText(`/v/${p}`, t);
  await fs.writeBytes('/v/library/alone.pdf', new TextEncoder().encode('%PDF-1.7\n'));
  vault = await Vault.open(fs, '/v');
  useApp.setState({ vault: '/v', shelfView: { sel: null, tag: null, find: '' }, shelfSheet: false, phone: false, mobile: false, notice: null });
  await sync();
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () => { root.render(createElement('div', null, createElement(Shelf, { active: true }), createElement('div', { className: 'insp' }, createElement(ShelfBook)))); });
});
afterEach(() => { act(() => root.unmount()); host.remove(); vault.close(); document.querySelectorAll('.pop-menu, .bk-ghost').forEach((x) => x.remove()); });

describe('what is on it', () => {
  it('stands on the planks: the latest first, the finished by year, what is read by how far in and when', () => {
    expect(on('reading')).toEqual(['books/hamming.md']);
    expect(on('unread')).toEqual(['books/stoner.md']);
    expect(qa('[data-plank="finished"] .year').map((y) => [...y.querySelectorAll<HTMLElement>('.bk')].map((b) => b.dataset.path))).toEqual([['books/piranesi.md'], ['books/emma.md']]);
    expect(qa('.yr').map((x) => x.textContent)).toEqual(['2026', '2025']);
    expect(q('[data-plank="reference"] .bare')).not.toBeNull();
    expect(B.shelfTags(B.booksOf(useApp.getState().docs))).toEqual(['novels', 'nonfiction']);
  });
  it('how far in is of its pages, for a book that has them', () => {
    const line: ShelfLine = { on: 'reading', pages: 200 };
    const one = (read: object) => B.booksOf({ 'a.pdf': { type: 'source', frozen: false, cards: 0, due: 0, pdf: 'a.pdf', shelf: line, read } as unknown as DocInfo })[0]!.read;
    expect(one({ due: '2026-12-30', ivl: 1, reps: 0, pos: 0 })).toBe(0);
    expect(one({ due: '2026-12-30', ivl: 1, reps: 1, pos: 101 })).toBeCloseTo(0.505);
    expect(one({ due: '2026-12-30', ivl: 1, reps: 1, pos: 101, y: 0 })).toBeCloseTo(0.5);
    expect(one({ due: '2026-12-30', ivl: 1, reps: 1, pos: 900 })).toBe(1);
  });
  it('a tag narrows it, and so does a name; planks with nothing then are not drawn', async () => {
    await act(async () => { q<HTMLButtonElement>('.kinds [data-tag="novels"]')!.click(); });
    expect(qa('.bk')).toHaveLength(3);
    expect(q('[data-plank="reading"]')).toBeNull();
    await act(async () => { useApp.setState({ shelfView: { sel: null, tag: null, find: 'hamm' } }); });
    expect(qa('.bk').map((b) => b.dataset.path)).toEqual(['books/hamming.md']);
    await act(async () => { useApp.setState({ shelfView: { sel: null, tag: null, find: 'zzz' } }); });
    expect(q('.none')).not.toBeNull();
  });
});

describe('a book moved', () => {
  it('to `reading` is in the queue today; off it, it is not; undo puts back the place it had', async () => {
    await B.putOn('books/stoner.md', 'reading');
    expect(await fm('books/stoner.md')).toMatchObject({ shelf: { on: 'reading', since: '2026-12-30', tags: ['novels'] }, read: { due: '2026-12-30', pos: 0 } });
    await sync();
    await B.putOn('books/hamming.md', 'finished');
    const m = await fm('books/hamming.md');
    expect(m.shelf).toMatchObject({ on: 'finished', since: '2026-12-30', pages: 432 });
    expect(m.read).toBeUndefined();
    await undoNotice();
    expect(await fm('books/hamming.md')).toMatchObject({ shelf: { on: 'reading', since: '2026-12-01' }, read: { pos: 100, reps: 3 } });
  });
  it('a notebook\'s first chapter is what is read, and none of them once it is off', async () => {
    await B.shelve('course.md');
    await sync();
    expect((await fm('course.md')).shelf?.on).toBe('unread');
    await B.putOn('course.md', 'reading');
    await sync();
    expect((await fm('course.md')).read).toBeUndefined();
    expect((await fm('course/one.md')).read?.due).toBe('2026-12-30');
    expect((await fm('course/two.md')).read).toBeUndefined();
    expect(B.booksOf(useApp.getState().docs).find((b) => b.path === 'course.md')?.due).toBe('2026-12-30');
    await B.putOn('course.md', 'reference');
    expect((await fm('course/one.md')).read).toBeUndefined();
  });
  it('a PDF on its own is put on it with its cover and its length, its state in `reading.json`', async () => {
    await B.shelve('library/alone.pdf');
    expect(covers).toEqual(['library/alone.pdf']);
    expect((await fm('library/alone.pdf')).shelf).toEqual({ on: 'unread', since: '2026-12-30', pages: 208, cover: HASH });
    expect(JSON.parse(await vault.fs.readText('/v/.ilmi/reading.json'))['library/alone.pdf'].shelf).toContain('on=unread');
    await sync();
    await B.unshelve('library/alone.pdf');
    expect((await fm('library/alone.pdf')).shelf).toBeUndefined();
  });
  it('dismissed at its last page it is finished, and before that it stays where it is', () => {
    const doc = (pos: number) => parse(`---\ntype: source\nshelf: on=reading pages=200\nread: due=2026-12-30 ivl=1d reps=1 pos=${pos}\n---\n`).doc;
    const a = doc(200); B.finishedBy(a, '2026-12-30');
    expect(meta(a).shelf).toEqual({ on: 'finished', since: '2026-12-30', pages: 200 });
    const b = doc(120); B.finishedBy(b, '2026-12-30');
    expect(meta(b).shelf?.on).toBe('reading');
    // the page the reader is at now, not yet in the line
    B.finishedBy(b, '2026-12-30', 200);
    expect(meta(b).shelf?.on).toBe('finished');
  });
  it('what can be a book: a source, a PDF, a notebook; not a note', () => {
    const { docs } = useApp.getState();
    expect(['essay.md', 'library/alone.pdf', 'course.md', 'note.md'].map((p) => B.canShelve(p, docs))).toEqual([true, true, true, false]);
  });
  it('a tag is one word, and the last one gone leaves none', async () => {
    expect(B.tagOf(' Science  Fiction ')).toBe('science-fiction');
    expect(B.tagOf('#Novels')).toBe('novels');
    await B.tagBook('books/stoner.md', 'Campus Novel', true);
    expect((await fm('books/stoner.md')).shelf?.tags).toEqual(['novels', 'campus-novel']);
    await B.tagBook('books/stoner.md', 'novels', false);
    await B.tagBook('books/stoner.md', 'campus-novel', false);
    expect((await fm('books/stoner.md')).shelf?.tags).toBeUndefined();
  });
  it('the first book added makes its folder, and is on the shelf not started; what is no book is said', async () => {
    for (const p of [...vault.documents()].filter((x) => x.startsWith('books/'))) await vault.remove(p);
    await vault.remove('books');
    await sync();
    expect(await B.addBooks(['/dl/range.pdf', '/dl/notes.txt', '/dl/broken.pdf'])).toEqual(['books/Range.pdf']);
    expect(await fm('books/Range.pdf')).toMatchObject({ author: 'David Epstein', shelf: { on: 'unread', since: '2026-12-30', pages: 339, cover: HASH } });
    expect((await fm('books/Range.pdf')).read).toBeUndefined();
    expect(useApp.getState().notice?.line).toBe('added Range to the shelf, notes.txt is not an epub or a pdf, 1 more not added');
  });
  it('a book added is filed where most of the shelf is, `books` for the first', () => {
    expect(B.booksDir([])).toBe('books');
    const at = (path: string) => ({ path, title: '', author: '', line: { on: 'unread' as const } });
    expect(B.booksDir([at('library/a.md'), at('library/b.md'), at('c.md')])).toBe('library');
  });
});

describe('under the hand', () => {
  const book = (p: string) => q<HTMLButtonElement>(`.bk[data-path="${p}"]`)!;
  const key = (k: string) => act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); });
  it('a click picks, a double click opens, the arrows go along, ⏎ opens', async () => {
    await act(async () => { book('books/stoner.md').click(); });
    expect(useApp.getState().shelfView.sel).toBe('books/stoner.md');
    expect(q('.shelf-book .sb-t')!.textContent).toBe('Stoner');
    expect(opened).toEqual([]);
    await act(async () => { book('books/stoner.md').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); });
    await key('ArrowRight');
    expect(useApp.getState().shelfView.sel).toBe('books/piranesi.md');
    await key('Enter');
    expect(opened).toEqual(['books/stoner.md', 'books/piranesi.md']);
  });
  it('a tap opens, on a device', async () => {
    await act(async () => { useApp.setState({ mobile: true }); });
    await act(async () => { book('books/stoner.md').click(); });
    expect(opened).toEqual(['books/stoner.md']);
  });
  it('its menu has the planks, and takes it off', async () => {
    await act(async () => { book('books/stoner.md').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); });
    expect(qa('.pop-menu .ci').map((x) => x.dataset.act)).toEqual(['open', 'to-reading', 'to-unread', 'to-finished', 'to-reference', 'off']);
    await act(async () => { q('.pop-menu [data-act="off"]')!.click(); });
    await settle();
    expect((await fm('books/stoner.md')).shelf).toBeUndefined();
    expect(on('unread')).toEqual([]);
  });
  it('dragged to a plank or a tag it goes there, and Escape lets it go', async () => {
    const drag = async (from: HTMLElement, to: Element, how: 'drop' | 'escape') => {
      document.elementFromPoint = () => to;
      await act(async () => {
        from.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 10, clientY: 10 }));
        window.dispatchEvent(new MouseEvent('pointermove', { clientX: 60, clientY: 80 }));
      });
      expect(to.getAttribute('data-over')).toBe('1');
      expect(q('.bk-ghost')).not.toBeNull();
      if (how === 'escape') await key('Escape');
      await act(async () => { window.dispatchEvent(new MouseEvent('pointerup', {})); });
      expect(q('.bk-ghost')).toBeNull();
      await settle();
    };
    await drag(book('books/stoner.md'), q('[data-plank="reference"]')!, 'escape');
    expect(on('unread')).toEqual(['books/stoner.md']);
    await drag(book('books/stoner.md'), q('[data-plank="reference"]')!, 'drop');
    expect(on('reference')).toEqual(['books/stoner.md']);
    await drag(book('books/stoner.md'), q('.kinds [data-tag="nonfiction"]')!, 'drop');
    expect((await fm('books/stoner.md')).shelf?.tags).toEqual(['novels', 'nonfiction']);
  });
  it('the inspector says where it stands, and changes it', async () => {
    await act(async () => { book('books/stoner.md').click(); });
    expect(q('.where [aria-checked="true"]')!.dataset.to).toBe('unread');
    await act(async () => { q('.where [data-to="finished"]')!.click(); });
    await settle();
    expect(on('finished')[0]).toBe('books/stoner.md');
    await act(async () => { q('[data-act="look"]')!.click(); });
    await act(async () => { q('[data-look="type"][aria-label="mono"]')!.click(); });
    await settle();
    expect((await fm('books/stoner.md')).shelf?.type).toBe('mono');
    await act(async () => { q('[data-act="look-reset"]')!.click(); });
    await settle();
    expect((await fm('books/stoner.md')).shelf?.type).toBeUndefined();
  });
});
