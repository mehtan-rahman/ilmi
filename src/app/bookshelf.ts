// The shelf (milestone 98): the documents that are books, on four planks.
// Nothing is copied and nothing is kept twice: a book is a document with a
// `shelf` line (FORMAT.md §3), its folder where it was. The plank is the
// reading loop too: on `reading` a book is enrolled, off it it is not.
// Pure lists first, then what is done to a book, each with its undo.

import { open as pickFile } from '@tauri-apps/plugin-dialog';
import { meta, parse, parseTags, serialize, setField, type Doc, type Plank, type ShelfLine } from '../format/index.js';
import { mapBook } from '../import/epub.js';
import { titleFromFileName } from '../import/index.js';
import { dayOf, whenToDate } from '../schedule/index.js';
import { childDirOf, dirOf, isDoc, isPdfPath, nameOf as nameOfPath, pdfStateOf, within, type PdfState } from '../vault/index.js';
import { appNow } from './clock.js';
import { coverOf, keepPicture } from './covers.js';
import { fileName, readEpub, readPdfBook } from './fetch.js';
import { failed, fileKind, notify } from './land.js';
import { titleOf } from './names.js';
import { readImagePath } from './pageImages.js';
import { byName } from './tagTree.js';
import { useApp, type DocInfo } from './store.js';
import { currentVault, enrolIn, importBookNode, removeNode } from './vault.js';

export const PLANK_NAME: Record<Plank, string> = { reading: 'reading', unread: 'not started', finished: 'finished', reference: 'reference' };

export interface Book {
  path: string;
  title: string;
  author: string;
  line: ShelfLine;
  /** How far in, 0–1, when its pages can say. */
  read?: number;
  /** When it is next. */
  due?: string;
}

/** A notebook's chapters: a book split into documents, its reading theirs. */
const chaptersOf = (path: string, docs: Record<string, DocInfo>): string[] =>
  (docs[path]?.tabs && !docs[path]?.pdf ? Object.keys(docs).filter((p) => within(p, childDirOf(path))).sort(byName) : []);

/** Every book on the shelf, as the collection has them now. */
export function booksOf(docs: Record<string, DocInfo>): Book[] {
  const out: Book[] = [];
  for (const [path, info] of Object.entries(docs)) {
    if (!info.shelf) continue;
    const b: Book = { path, title: titleOf(path, docs, null), author: info.author ?? '', line: info.shelf };
    const { pos, y } = info.read ?? {};
    if (info.pdf && info.shelf.pages && info.read) b.read = pos ? Math.min(1, (pos - 1 + (y ?? 1)) / info.shelf.pages) : 0;
    const due = [info.read?.due, ...chaptersOf(path, docs).map((p) => docs[p]?.read?.due)].filter((d): d is string => !!d).sort((a, z) => +whenToDate(a) - +whenToDate(z))[0];
    if (due) b.due = due;
    out.push(b);
  }
  return out;
}

/** Whether a document can be a book: someone else's words, or a notebook. */
export const canShelve = (path: string, docs: Record<string, DocInfo>): boolean => {
  const i = docs[path];
  return !!i && !i.written && (i.type === 'source' || (isDoc(path) && !!i.tabs));
};

const newest = (a: Book, b: Book): number => (a.line.since === b.line.since ? 0 : (a.line.since ?? '') < (b.line.since ?? '') ? 1 : -1);

/** A plank's books as they stand on it: the latest put there first, `reference` by title. */
export function onPlank(books: readonly Book[], plank: Plank): Book[] {
  const here = books.filter((b) => b.line.on === plank).sort((a, b) => byName(a.title, b.title));
  return plank === 'reference' ? here : here.sort(newest);
}

/** The finished ones by the year they were, the latest first; those with no day last, under no year. */
export function byYear(books: readonly Book[]): { year: string; books: Book[] }[] {
  const out: { year: string; books: Book[] }[] = [];
  for (const b of books) {
    const year = b.line.since?.slice(0, 4) ?? '';
    const g = out.find((x) => x.year === year);
    if (g) g.books.push(b); else out.push({ year, books: [b] });
  }
  return out.sort((a, b) => (a.year < b.year ? 1 : a.year > b.year ? -1 : 0));
}

/** The person's own tags over the books, the most used first. */
export function shelfTags(books: readonly Book[]): string[] {
  const n = new Map<string, number>();
  for (const b of books) for (const t of b.line.tags ?? []) n.set(t, (n.get(t) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1] || byName(a[0], b[0])).map(([t]) => t);
}

// ── what is done to a book ───────────────────────────────────────

const today = (): string => dayOf(appNow());
const nameOf = (path: string): string => titleOf(path, useApp.getState().docs, null);

/**
 * `path` and its chapters changed as one, said in a notice whose undo puts each back as it was. A change that leaves
 * a document as it is writes nothing.
 */
async function change(paths: readonly string[], fn: (doc: Doc, path: string) => void, line: string | null): Promise<void> {
  const vault = currentVault();
  if (!vault) return;
  const before: [string, Doc][] = [];
  for (const p of paths) {
    before.push([p, structuredClone((await vault.read(p)).doc)]);
    await vault.update(p, (doc) => fn(doc, p));
  }
  if (line === null) return;
  notify(line, null, async () => {
    for (const [p, doc] of before) await vault.update(p, (now) => { if (doc.frontmatter) now.frontmatter = structuredClone(doc.frontmatter); else delete now.frontmatter; });
  });
}

/** The day's queue made to follow the plank: a book on `reading` is in it, one anywhere else is not. */
function follow(doc: Doc, on: Plank): void {
  if (on === 'reading') enrolIn(doc);
  else if (meta(doc).read) setField(doc, 'read', null);
}

/** Put a book on a plank, or a document on the shelf. One already there stays as it is. */
export async function putOn(path: string, on: Plank): Promise<void> {
  const { docs } = useApp.getState();
  const was = docs[path]?.shelf;
  if (was?.on === on && (on !== 'reading' || docs[path]?.read || chaptersOf(path, docs).some((c) => docs[c]?.read))) return;
  const chapters = chaptersOf(path, docs);
  // of a book split into chapters the first is what is read next; off the plank, none of them is
  const others = on === 'reading' ? (chapters.some((c) => docs[c]?.read) ? [] : chapters.slice(0, 1)) : chapters.filter((c) => docs[c]?.read);
  await change([path, ...others], (doc, p) => {
    if (p !== path) { follow(doc, on); return; }
    setField(doc, 'shelf', { ...meta(doc).shelf, on, since: today() });
    if (!chapters.length) follow(doc, on);
  }, `${nameOf(path)}: ${PLANK_NAME[on]}`);
  if (!was) await cover(path);
}

/** Put a document on the shelf, where its reading says: one in the queue is being read, any other is not started. */
export const shelve = (path: string): Promise<void> => {
  const { docs } = useApp.getState();
  return putOn(path, docs[path]?.read || chaptersOf(path, docs).some((c) => docs[c]?.read) ? 'reading' : 'unread');
};

/** Off the shelf: the line goes, tags and look with it; the document and its reading stay. */
export const unshelve = (path: string): Promise<void> => change([path], (doc) => setField(doc, 'shelf', null), `${nameOf(path)}: off the shelf`);

/** Change what the shelf keeps of a book: its tags, its look. */
async function setLine(path: string, patch: (line: ShelfLine) => ShelfLine): Promise<void> {
  await currentVault()?.update(path, (doc) => {
    const line = meta(doc).shelf;
    if (!line) return;
    const next = Object.fromEntries(Object.entries(patch(line)).filter(([, v]) => v !== undefined && !(Array.isArray(v) && !v.length))) as unknown as ShelfLine;
    setField(doc, 'shelf', next);
  });
}
export type Hand = Pick<ShelfLine, 'cloth' | 'ink' | 'type' | 'cover' | 'spine'>;
export const setLook = (path: string, look: { [K in keyof Hand]?: Hand[K] | undefined }): Promise<void> => setLine(path, (l) => ({ ...l, ...look }) as ShelfLine);

/** A tag as typed, as a card's is written: one word, in lowercase, its spaces hyphens. */
export const tagOf = (typed: string): string | undefined => parseTags(typed.trim().toLowerCase().replace(/^#+/, '').replace(/[\s,]+/g, '-').replace(/^-+|-+$/g, ''))[0];
export async function tagBook(path: string, typed: string, on: boolean): Promise<void> {
  const tag = tagOf(typed);
  if (tag) await setLine(path, (l) => ({ ...l, tags: on ? [...new Set([...(l.tags ?? []), tag])] : (l.tags ?? []).filter((t) => t !== tag) }));
}

export const setAuthor = async (path: string, author: string): Promise<void> => { await currentVault()?.update(path, (doc) => setField(doc, 'author', author.trim() || null)); };

/** The book's own cover, found and kept, and how long it is: its first page, when it has pages. */
export async function cover(path: string): Promise<void> {
  const info = useApp.getState().docs[path];
  const pdf = isPdfPath(path) ? path : info?.pdf;
  if (!pdf || info?.written) return;
  try {
    const { hash, pages } = await coverOf(pdf);
    await setLine(path, (l) => ({ ...l, pages: l.pages ?? pages, ...(hash ? { cover: hash } : {}) }));
  } catch (e) { console.error('cover', pdf, e); }
}

/** Past its last page a book that was being read is finished: what a dismissal in the queue says of the plank (`Session.tsx`). */
export function finishedBy(doc: Doc, day: string, pos?: number): void {
  const { shelf, read } = meta(doc);
  if (shelf?.on !== 'reading' || !shelf.pages || Math.max(read?.pos ?? 0, pos ?? 0) < shelf.pages) return;
  setField(doc, 'shelf', { ...shelf, on: 'finished', since: day });
}

// ── a book brought in ────────────────────────────────────────────

/** The state a PDF on its own lands with: its line and who wrote it, as `reading.json` holds them. */
function pdfStateFor(line: ShelfLine, author: string): PdfState {
  const { doc } = parse('');
  setField(doc, 'shelf', line);
  if (author) setField(doc, 'author', author);
  return pdfStateOf(serialize(doc)) ?? {};
}

/** Where a book added on the shelf is filed: the folder most of the shelf is in, `books` for the first. */
export function booksDir(books: readonly Book[]): string {
  const n = new Map<string, number>();
  for (const b of books) n.set(dirOf(b.path), (n.get(dirOf(b.path)) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1] || byName(a[0], b[0]))[0]?.[0] ?? 'books';
}

/** About how many words a printed page has: how thick a book with no pages is. */
const PAGE_WORDS = 280;

/** One file onto the shelf, not started; null for what is no book. */
async function bring(file: string): Promise<string | null> {
  const vault = currentVault()!;
  const kind = fileKind(file);
  const dir = booksDir(booksOf(useApp.getState().docs));
  const line: ShelfLine = { on: 'unread', since: today() };
  if (kind !== 'pdf' && kind !== 'epub') return null;
  // the first book makes the shelf's folder
  if (dir && !(await vault.fs.stat(vault.abs(dir))) && !vault.documents().includes(`${dir}.md`)) await vault.createFolder(dirOf(dir), nameOfPath(dir));
  if (kind === 'pdf') {
    const r = await readPdfBook(file);
    return vault.addPdf(dir, { title: r.title, bytes: r.bytes, state: pdfStateFor({ ...line, pages: r.pages, ...(r.cover ? { cover: r.cover } : {}) }, r.author) });
  }
  const read = await readEpub(file);
  const book = mapBook(read);
  if (!book.chapters.length) throw new Error('no chapters in that book');
  const { book: path } = await importBookNode(dir, { title: (book.title || titleFromFileName(fileName(file).replace(/\.epub$/i, ''))).trim(), chapters: book.chapters }, false);
  const hash = read.cover ? await keepPicture(unbase64(read.cover)).catch(() => null) : null;
  await vault.update(path, (doc) => {
    setField(doc, 'shelf', { ...line, pages: Math.max(1, Math.round(book.words / PAGE_WORDS)), ...(hash ? { cover: hash } : {}) });
    if (book.creators.length) setField(doc, 'author', book.creators.join('; '));
  });
  return path;
}

/** Files added on the shelf (picked, or dropped on it), one after another, said as one at the end with one undo; what would not go on is named. */
export async function addBooks(files: readonly string[]): Promise<string[]> {
  if (!currentVault()) return [];
  const added: string[] = [];
  const not: string[] = [];
  for (const f of files) {
    try {
      const path = await bring(f);
      if (path === null) { not.push(`${fileName(f)} is not an epub or a pdf`); continue; }
      added.push(path);
      // seen as it lands, whatever the shelf was narrowed to
      useApp.setState({ shelfView: { sel: path, tag: null, find: '' } });
    } catch (e) {
      console.error(f, e);
      not.push(`${fileName(f)}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  const [one] = added;
  const said = [...(one ? [`added ${added.length === 1 ? nameOf(one) : `${added.length} books`} to the shelf`] : []), ...not.slice(0, 1), ...(not.length > 1 ? [`${not.length - 1} more not added`] : [])];
  if (one) notify(said.join(', '), added.length === 1 ? one : null, async () => { for (const p of added) await removeNode(p); });
  else if (said.length) notify(said.join(', '));
  return added;
}

const unbase64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** `add a book`: the file picker, several allowed. */
export async function pickBooks(pick: () => Promise<string | string[] | null> = () => pickFile({ multiple: true, directory: false, filters: [{ name: 'epub or pdf', extensions: ['epub', 'pdf'] }] })): Promise<string[]> {
  const picked = await pick();
  return picked === null ? [] : addBooks(Array.isArray(picked) ? picked : [picked]);
}

/** A picture chosen by hand for a book's spine or its cover. */
export async function pickPicture(path: string, as: 'spine' | 'cover', pick: () => Promise<string | string[] | null> = () => pickFile({ multiple: false, directory: false, filters: [{ name: 'picture', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'heic'] }] })): Promise<void> {
  const picked = await pick();
  const file = Array.isArray(picked) ? picked[0] : picked;
  if (!file) return;
  const hash = await keepPicture((await readImagePath(file)).bytes);
  await setLook(path, { [as]: hash });
}

export const act = (what: string, work: Promise<unknown>): void => { work.catch(failed(what)); };
