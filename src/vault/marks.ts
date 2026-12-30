// What is left on a book's pages (milestone 77): bookmarks, marks by a
// letter, highlights, portals, and (milestone 81) passages: boxes on the
// pages that come back in the day's queue by themselves, kept here and in
// no note. One file a PDF, `.ilmi/marks/<sha256>.json`
// (FORMAT.md §1), named by the PDF's SHA-256 as its ink is: it follows the
// file through a rename, a chapter cut from a book and the book share it,
// and it stays when the last document that names the PDF is deleted.
//
// The file is one object, an entry a key, the keys sorted at both levels,
// two spaces, a newline at the end: the same marks are the same bytes. An
// entry's place is its page (as the PDF numbers them, from 1) and how far
// down it (`y`, 0 the top, 1 the bottom), never pixels; a highlight's
// `quads` are `[page, x, y, w, h]`, fractions of the page from its top left,
// as a section's boxes are. Numbers are written to four decimals.
//
// Merging is the engine's (`src/sync/engine.ts`): each entry is a register
// (`~m|<sha256>|<id>`), so two devices that each add one end with both.
//
// A book in EPUB has no pages (milestone 100): its entries say where by its
// places (`3:12:40`, `format/place.ts`), a bookmark by `place`, a highlight
// and a passage by `range`, and are typed apart (`TextMark`).
//
// This file is the pure side: reading, writing, and what changed between two.

import { normalizeBoxes, parseBoxes } from '../format/boxes.js';
import { formatPlace, formatRange, parsePlace, parseRange } from '../format/place.js';

export const MARKS_DIR = '.ilmi/marks';

/** Where a PDF's marks are kept, by its SHA-256; a written notebook's by its id (32 hex, FORMAT.md §3). */
export const marksPath = (hash: string): string => `${MARKS_DIR}/${hash}.json`;

/** The PDF (or the written notebook) a marks file is of, by the file's path or its name; null for any other file. */
export function marksHashOf(pathOrName: string): string | null {
  const m = /(?:^|\/)([0-9a-f]{64}|[0-9a-f]{32})\.json$/.exec(pathOrName);
  return m && (pathOrName === m[0] || pathOrName === marksPath(m[1]!)) ? m[1]! : null;
}

interface Base {
  /** The page, as the PDF numbers them, from 1. */
  page: number;
  /** How far down the page, 0 to 1. */
  y: number;
  /** When it was made, ms since 1970: the order lists are in, and which of two collection marks of one letter stands. */
  at: number;
}
export interface Bookmark extends Base { kind: 'bookmark'; name: string }
/** A place by a letter: `a`–`z` the book's, `A`–`Z` the collection's. Its key is `m-<letter>`. */
export interface LetterMark extends Base { kind: 'mark'; letter: string }
/** `[page, x, y, w, h]`: a line's rectangle, fractions of its page. */
export type Quad = [page: number, x: number, y: number, w: number, h: number];
export interface Highlight extends Base { kind: 'highlight'; quads: Quad[]; text: string; ink: number }
/** A place tied to another: `to` in this PDF, or in the one `pdf` names by its SHA-256. */
export interface Portal extends Base { kind: 'portal'; to: { page: number; y: number; pdf?: string } }
/**
 * A passage (FORMAT.md §6.5): boxes on the pages that come back on the
 * reading loop until dismissed. `boxes` is what it is (`page:x:y:w:h`, `,`
 * between, as a section's); its key is `s-<boxes>`, so the same boxes are
 * one passage on every device. `page` and `y` are its first box's. The
 * rest is a section's line: no `due` is a passage dismissed.
 */
export interface PassageMark extends Base { kind: 'passage'; boxes: string; made?: string; due?: string; ivl?: number; reps?: number; af?: number; pri?: number }
export type Mark = Bookmark | LetterMark | Highlight | Portal | PassageMark;
/** A PDF's marks, by their keys. */
export type Marks = Record<string, Mark>;

// ── in a book in EPUB (milestone 100) ──
interface TextBase { at: number }
export interface TextBookmark extends TextBase { kind: 'bookmark'; place: string; name: string }
export interface TextHighlight extends TextBase { kind: 'highlight'; range: string; text: string; ink: number }
/** Words that come back (FORMAT.md §6.5): a passage as a PDF's is, `range` standing where its boxes do; its key is `s-<range>`. */
export interface TextPassage extends TextBase { kind: 'passage'; range: string; text: string; made?: string; due?: string; ivl?: number; reps?: number; af?: number; pri?: number }
export type TextMark = TextBookmark | TextHighlight | TextPassage;
export type TextMarks = Record<string, TextMark>;

/** How many inks a highlight has. */
export const INKS = 4;

/** A passage's key: its boxes, or its words' range, as written. */
export const passageId = (boxes: string): string => `s-${boxes}`;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const WHEN = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z)?$/;
const count = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;

const r4 = (n: number): number => Math.round(n * 10000) / 10000;
const unit = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= -0.5 && v <= 1.5;
const pageNo = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1;
const obj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

const madeAt = (v: Record<string, unknown>): number => (typeof v.at === 'number' && Number.isFinite(v.at) ? Math.round(v.at) : 0);
const inkOf = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= INKS ? v : 1);

/** What of a section's line an entry holds, a value that does not read left out. */
function lineOf(v: Record<string, unknown>): { made?: string; due?: string; ivl?: number; reps?: number; af?: number; pri?: number } {
  return {
    ...(typeof v.made === 'string' && DAY.test(v.made) ? { made: v.made } : {}),
    ...(typeof v.due === 'string' && WHEN.test(v.due) ? { due: v.due } : {}),
    ...(count(v.ivl) ? { ivl: v.ivl } : {}),
    ...(count(v.reps) ? { reps: v.reps } : {}),
    ...(typeof v.af === 'number' && Number.isFinite(v.af) && v.af >= 1.1 ? { af: v.af } : {}),
    ...(count(v.pri) && v.pri <= 100 ? { pri: v.pri } : {}),
  };
}

/** One entry of a book in EPUB as it is typed, or null for one that does not read, or is a PDF's. */
export function textMarkOf(v: unknown): TextMark | null {
  if (!obj(v)) return null;
  const at = madeAt(v);
  if (v.kind === 'bookmark') {
    const p = typeof v.place === 'string' ? parsePlace(v.place) : null;
    return p && typeof v.name === 'string' ? { kind: 'bookmark', place: formatPlace(p), name: v.name, at } : null;
  }
  const r = typeof v.range === 'string' ? parseRange(v.range) : null;
  if (!r || typeof v.text !== 'string') return null;
  const words = { range: formatRange(r), text: v.text, at };
  if (v.kind === 'highlight') return { kind: 'highlight', ...words, ink: inkOf(v.ink) };
  return v.kind === 'passage' ? { kind: 'passage', ...words, ...lineOf(v) } : null;
}

/** One entry as it is typed, or null for one that does not read (kept out of the lists, never out of the file's merge). */
export function markOf(v: unknown): Mark | null {
  if (!obj(v) || !pageNo(v.page) || !unit(v.y)) return null;
  const base = { page: v.page, y: r4(v.y), at: madeAt(v) };
  switch (v.kind) {
    case 'bookmark': return typeof v.name === 'string' ? { ...base, kind: 'bookmark', name: v.name } : null;
    case 'mark': return typeof v.letter === 'string' && /^[A-Za-z]$/.test(v.letter) ? { ...base, kind: 'mark', letter: v.letter } : null;
    case 'highlight': {
      if (!Array.isArray(v.quads) || typeof v.text !== 'string') return null;
      const quads: Quad[] = [];
      for (const q of v.quads as unknown[]) {
        if (!Array.isArray(q) || q.length !== 5 || !pageNo(q[0]) || !q.slice(1).every(unit)) return null;
        quads.push([q[0], r4(q[1] as number), r4(q[2] as number), r4(q[3] as number), r4(q[4] as number)]);
      }
      return quads.length ? { ...base, kind: 'highlight', quads, text: v.text, ink: inkOf(v.ink) } : null;
    }
    case 'portal': {
      const to = v.to;
      if (!obj(to) || !pageNo(to.page) || !unit(to.y)) return null;
      const pdf = typeof to.pdf === 'string' && /^[0-9a-f]{64}$/.test(to.pdf) ? to.pdf : undefined;
      return { ...base, kind: 'portal', to: { page: to.page, y: r4(to.y), ...(pdf ? { pdf } : {}) } };
    }
    case 'passage': {
      if (typeof v.boxes !== 'string' || !parseBoxes(v.boxes)) return null;
      return { ...base, kind: 'passage', boxes: normalizeBoxes(v.boxes), ...lineOf(v) };
    }
    default: return null;
  }
}

/** A value with every object's keys in order, so the same value is the same text. */
function sorted(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sorted);
  if (!obj(v)) return v;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(v).sort()) out[k] = sorted(v[k]);
  return out;
}

/** The file as its entries, whatever they hold: what the merge reads. Null for a text that is not an object of objects. */
export function marksMap(text: string | null): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(text ?? '');
    return obj(v) && Object.values(v).every(obj) ? v : null;
  } catch { return null; }
}

/** One entry as a register holds it: its keys in order, no space. */
export const entryText = (entry: unknown): string => JSON.stringify(sorted(entry));

/** The file's text for these entries: keys sorted at every level, two spaces, a newline at the end. */
export function marksText(entries: Record<string, unknown>): string {
  return `${JSON.stringify(sorted(entries), null, 2)}\n`;
}

/** A PDF's marks from its file's text: the entries that read, as typed; a text that is no such file holds none. */
export function parseMarks(text: string | null): Marks {
  const out: Marks = {};
  for (const [k, v] of Object.entries(marksMap(text) ?? {})) {
    const m = markOf(v);
    if (m) out[k] = m;
  }
  return out;
}

/** A book in EPUB's marks from its file's text. */
export function parseTextMarks(text: string | null): TextMarks {
  const out: TextMarks = {};
  for (const [k, v] of Object.entries(marksMap(text) ?? {})) {
    const m = textMarkOf(v);
    if (m) out[k] = m;
  }
  return out;
}

/** The file's text for a book's marks; `rest` the entries of the file that did not read, kept as they were. */
export function serializeMarks(marks: Marks | TextMarks, rest: Record<string, unknown> = {}): string {
  return marksText({ ...rest, ...marks });
}

/** What changed from one file's entries to another's: each entry set, with its register's text, and each gone (null). */
export function marksDiff(was: Record<string, unknown>, now: Record<string, unknown>): [id: string, value: string | null][] {
  const out: [string, string | null][] = [];
  for (const id of Object.keys(now).sort()) {
    const v = entryText(now[id]);
    if (!(id in was) || entryText(was[id]) !== v) out.push([id, v]);
  }
  for (const id of Object.keys(was).sort()) if (!(id in now)) out.push([id, null]);
  return out;
}

/** The entries of a file with each register laid over them: one set is as the register has it, one taken away is gone. */
export function marksMerged(base: Record<string, unknown>, regs: Iterable<[id: string, value: string | null]>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const [id, value] of regs) {
    if (value === null) { delete out[id]; continue; }
    try { const v: unknown = JSON.parse(value); if (obj(v)) out[id] = v; } catch { /* a register that does not read changes nothing */ }
  }
  return out;
}
