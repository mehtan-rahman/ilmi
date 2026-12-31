// A book in EPUB as the app reads it (milestone 99): the file stays whole in
// the collection, and the Rust side (`epub.rs`) gives its outline, a part's
// paragraphs and a picture out of it by its SHA-256. A place in it is a
// chapter, a paragraph and a letter (`format/place.ts`); how far that is
// through the book is counted in letters here. What is pure of that is above,
// what reads the collection below.

import { invoke } from '@tauri-apps/api/core';
import { parsePlace, type Place } from '../format/index.js';
import { join, type StoreFs } from '../vault/index.js';
import { keepPicture } from './covers.js';
import { currentVault } from './vault.js';

/** `[from, to, kind, where?, label?]` in the paragraph's letters: `i` italic, `b` bold, `c` small capitals, `u` raised, `d` lowered, `m` code, `a` a link, `n` a footnote's number, `g` a small picture in the line, `f` a formula (its markup, and its TeX when the book has it). */
export type Span = [from: number, to: number, kind: 'i' | 'b' | 'c' | 'u' | 'd' | 'm' | 'a' | 'n' | 'g' | 'f', where?: string, label?: string];

/** A paragraph (`epub_text.rs`, `Block`): short names, there are thousands. */
export interface Paragraph {
  k: 'p' | 'h' | 'li' | 'pre' | 'td' | 'cap' | 'dt' | 'dd' | 'img' | 'hr';
  t?: string;
  s?: Span[];
  /** A heading's level, a list item's depth. */
  n?: number;
  /** Quotations it is in. */
  q?: number;
  /** A list item's mark; a picture's words. */
  m?: string;
  a?: 'c' | 'r';
  /** An empty line stood above it. */
  g?: true;
  /** A footnote, shown where its number is. */
  x?: true;
  /** A cell: its table, row and column, how many columns and rows it takes, whether it heads them. */
  c?: [table: number, row: number, col: number, cols: number, rows: number, head: boolean];
  src?: string;
  w?: number;
  h?: number;
}

/** An entry of the contents, and how many of the book's letters stand before it. */
export interface TocEntry { title: string; depth: number; chapter: number; paragraph: number; before: number }

/** A run of a chapter's paragraphs that begins a page: its chapter and first paragraph, from 1, and how many letters it has. */
export interface Part { chapter: number; paragraph: number; letters: number }

export interface Outline {
  title: string;
  creators: string[];
  language: string;
  rtl: boolean;
  /** What it is laid out in, in order. */
  parts: Part[];
  toc: TocEntry[];
  words: number;
  cover: string | null;
}

type Laid = Pick<Outline, 'parts'>;

/** Which part a place is in, from 0; one past the book is in its last. */
export function partOf(o: Laid, p: Pick<Place, 'chapter' | 'paragraph'>): number {
  let lo = 0;
  let hi = o.parts.length - 1;
  while (lo < hi) {
    const m = (lo + hi + 1) >> 1;
    const x = o.parts[m]!;
    if (x.chapter < p.chapter || (x.chapter === p.chapter && x.paragraph <= p.paragraph)) lo = m; else hi = m - 1;
  }
  return Math.max(0, lo);
}

/** A part's first letter. */
export const startOf = (o: Laid, part: number): Place => ({ chapter: o.parts[part]?.chapter ?? 1, paragraph: o.parts[part]?.paragraph ?? 1, letter: 0 });

/** How many of the book's letters are before a place; `paragraphs` are its part's. */
export function lettersBefore(o: Laid, p: Place, paragraphs: readonly Paragraph[]): number {
  const part = partOf(o, p);
  let n = 0;
  for (let i = 0; i < part; i++) n += o.parts[i]!.letters;
  const at = p.chapter === o.parts[part]?.chapter ? p.paragraph - o.parts[part]!.paragraph : 0;
  for (let i = 0; i < Math.min(at, paragraphs.length); i++) n += paragraphs[i]!.t?.length ?? 0;
  return n + Math.min(p.letter, paragraphs[at]?.t?.length ?? 0);
}

export const lettersIn = (o: Laid): number => o.parts.reduce((n, p) => n + p.letters, 0);

/** The part so many letters into the book, and how many into it. */
export function partAtLetter(o: Laid, letter: number): { part: number; letter: number } {
  let left = Math.max(0, letter);
  for (let i = 0; i < o.parts.length; i++) {
    if (left < o.parts[i]!.letters || i === o.parts.length - 1) return { part: i, letter: Math.min(left, o.parts[i]!.letters) };
    left -= o.parts[i]!.letters;
  }
  return { part: 0, letter: 0 };
}

/** The place so many letters into a part. */
export function placeIn(o: Laid, part: number, letter: number, paragraphs: readonly Paragraph[]): Place {
  const at = startOf(o, part);
  let left = letter;
  for (const p of paragraphs) {
    const n = p.t?.length ?? 0;
    if (left < n) return { ...at, letter: left };
    left -= n;
    at.paragraph++;
  }
  return { ...at, paragraph: Math.max(o.parts[part]?.paragraph ?? 1, at.paragraph - 1) };
}

/** How far through a place is, as a percent, 99 at most: 100 is said by the end being reached. */
export const percentAt = (o: Laid, p: Place, paragraphs: readonly Paragraph[]): number =>
  Math.min(99, Math.floor((lettersBefore(o, p, paragraphs) / Math.max(1, lettersIn(o))) * 100));

/** What the contents call where a place is: the last entry at or before it. */
export function entryAt(o: Pick<Outline, 'toc'>, p: Pick<Place, 'chapter' | 'paragraph'>): TocEntry | null {
  let at: TocEntry | null = null;
  for (const t of o.toc) if ((t.chapter < p.chapter || (t.chapter === p.chapter && t.paragraph <= p.paragraph)) && (!at || t.chapter > at.chapter || (t.chapter === at.chapter && t.paragraph >= at.paragraph))) at = t;
  return at;
}

/** How far the book is read, in letters; `jump` where the last jump went, until enough is read there. */
export interface ReadPoint { letters: number; jump: number | null }
/** About three pages. */
const READ_THERE = 4000;
/** Reading on past the read point moves it. After a jump ahead it stays (a look at a later chapter is no reading of what is between) until a few pages have been read there. */
export function readOn(s: ReadPoint, at: number): ReadPoint {
  if (at <= s.letters) return s;
  return s.jump === null || s.jump <= s.letters || at - s.jump > READ_THERE ? { letters: at, jump: null } : s;
}

/** Letters read in a minute: a word of Arabic is written in fewer. */
const PACE = { ltr: 1230, rtl: 750 };
/** Minutes left until the contents name the next chapter, or until the end. */
export function minutesLeft(o: Pick<Outline, 'toc' | 'parts' | 'rtl'>, at: number): number {
  const next = o.toc.find((t) => t.before > at)?.before ?? lettersIn(o);
  return Math.round((next - at) / PACE[o.rtl ? 'rtl' : 'ltr']);
}

export interface Found { chapter: number; paragraph: number; from: number; to: number; before: string; text: string; after: string }
export interface Hits { found: Found[]; all: number }

/** Where a link in the text goes, when it is in the book: `3:12`. */
export const placeOfLink = (to: string): Place | null => parsePlace(`${to.replace(/-\d+$/, '')}:0`);

/** About how many words a printed page has: how thick a book with no pages is. */
export const printedPages = (words: number): number => Math.max(1, Math.round(words / 280));

/** Reading time at 220 words a minute: minutes under an hour, else hours to a half. */
export function readingLabel(words: number): string {
  const minutes = Math.round(words / 220);
  return minutes < 60 ? `~${Math.max(1, minutes)} min` : `~${Math.round(minutes / 30) / 2} h`;
}

// ── read out of the collection ───────────────────────────────────

/** An open book: its outline, its parts as they are asked for, its pictures. */
export interface OpenEpub {
  hash: string;
  outline: Outline;
  /** From 0. */
  part(n: number): Promise<Paragraph[]>;
  picture(name: string): Promise<Uint8Array>;
  /** Every place some words are, the first `most` of them. */
  find(words: string, most: number): Promise<Hits>;
}

/** The book at vault-relative `path`, fetched first when it is not on this device. */
export async function openEpub(path: string): Promise<OpenEpub> {
  const vault = currentVault();
  if (!vault) throw new Error('no collection open');
  const fs = vault.fs as StoreFs;
  const abs = join(vault.root, path);
  await fs.pieces(abs);
  const hash = fs.blobAt(abs);
  if (hash === null) throw new Error('the book is not here');
  const at = { root: vault.root, hash };
  const outline = await invoke<Outline>('epub_open', at);
  const parts = new Map<number, Promise<Paragraph[]>>();
  return {
    hash,
    outline,
    part(n) {
      let p = parts.get(n);
      if (!p) {
        p = invoke<Paragraph[]>('epub_part', { ...at, part: n });
        p.catch(() => parts.delete(n));
        parts.set(n, p);
      }
      return p;
    },
    find: (words, most) => invoke<Hits>('epub_find', { ...at, words, most }),
    picture: async (name) => new Uint8Array(await invoke<ArrayBuffer>('epub_picture', { ...at, name })),
  };
}

/** The cover of the book at `path`, kept, and how long it would be printed. */
export async function epubCover(path: string): Promise<{ hash: string | null; pages: number }> {
  const book = await openEpub(path);
  const { cover, words } = book.outline;
  return { hash: cover ? await book.picture(cover).then(keepPicture).catch(() => null) : null, pages: printedPages(words) };
}
