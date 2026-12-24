// A vault: a tree of Markdown documents, watched, read through `parse`, and
// written through `serialize`, over an `Fs`. In the app that is a
// collection's store (`store.ts`, milestone 59: rows in a database, paths
// made from names and parents); in tests and tools it can be a directory.
// Either is the store of record; this class is a cache with a conflict
// rule: never overwrite a file whose stamp moved since we read it.

import { PRI_DEFAULT, REVIEWS_DIR, formatLogLine, isReading, mergeReadings, mergeReviews, parseLog, reviewFile, meta, parse, serialize, setField, type Block, type Card, type Diagnostic, type Doc, type NodeType, type Reading, type ReadingLine, type Review } from '../format/index.js';
import { cadence } from '../schedule/growth.js';
import { join, relative, sameStamp, type Fs, type Stamp } from './fs.js';
import { ORDER_FILE, childrenAt, cleanOrder, entryOf, followMove, forget, ordered, placeEntry, pruneOrder, restoreOrder, type Order } from './order.js';
import { baseOf, childDirOf, cleanName, dirOf, fileName, isDoc, joinRel, nameOf, normRel, pdfOf, rekey, relFrom, within } from './paths.js';
import { newId, type InkStroke } from './store.js';
import { documents, isDocPath, isHidden, isPdfPath, pdfs, walk, type DocNode, type TreeNode } from './walk.js';

export interface Loaded {
  path: string;
  text: string;
  /** Owned by the cache. Change a file through `update`, not by mutating this. */
  doc: Doc;
  diagnostics: Diagnostic[];
  stamp: Stamp | null;
}

export type VaultEvent =
  | { kind: 'tree'; tree: TreeNode[] }
  | { kind: 'doc'; path: string; loaded: Loaded }
  | { kind: 'gone'; path: string }
  /** A rename or move done through this vault; `from` and `to` are the node's paths, children followed. */
  | { kind: 'moved'; from: string; to: string }
  /** Paths under a dot-directory (`.ilmi/…`) that changed on disk, vault-relative: not documents, but the plugin runtime follows its own files this way. */
  | { kind: 'hidden'; paths: string[] }
  /** The order of the directories (`.ilmi/order.json`) changed, through this vault or on disk. */
  | { kind: 'order'; order: Order };

/** View state in `.ilmi/state.json`. Optional, never required. */
export interface VaultState {
  /** Open folder paths in the sidebar (a document with children counts as one). */
  folders?: string[];
  /** What was open last. */
  tab?: string;
  /** Sidebar width in px, and whether it is hidden. */
  sidebar?: { width?: number; hidden?: boolean };
  /** Inspector width in px, and whether it is open. */
  inspector?: { width?: number; open?: boolean; panel?: string | undefined };
  /** Minutes a day for the queue; 0 is no limit, absent the default (`dayTime.ts`). */
  minutes?: number;
  /** What the day is measured in (`time` when absent), and the items a day when it is items. */
  dayBy?: string;
  items?: number;
  /** The folder an `ilmi://new` link lands in when it names none; `''` or absent is the root. */
  clippings?: string;
  /** Notebooks (documents with `tabs: true`) whose tab rail is folded to a strip. */
  rails?: string[];
  /** The tab rail's width in px. */
  railWidth?: number;
  /** The deck browser's filter chips and sort, per deck (a lens id: a document, a folder, `''` the root). */
  decks?: Record<string, unknown>;
  /** The headings folded in the reader, per document: each heading's key (`2 the table`, a repeat `2 notes (2)`). Never in the file. */
  folds?: Record<string, string[]>;
  /** The deck the last quick card went to (milestone 56): this device's, as the rest of this file is. */
  lastDeck?: string;
  /** What the day's queue is narrowed to on this device (`recall`, `read`, `write`); absent, everything. */
  focus?: string;
  /** The day's queue sieved by deck and tag on this device (`items.ts`'s `Sieve`): paths and `#tag`s kept, and left out. */
  sieve?: { only?: string[]; not?: string[] };
  /** Each book's zoom on this device, by its path, where its pages are not fitted to the pane (1.25 to 3). */
  zooms?: Record<string, number>;
  /** The last day the queue was built on, so the day's start is known once (the backlog tweak runs then). */
  lastDay?: string;
}

/** What `Vault.remove` took, for `Vault.restore`: every file under it as bytes, its directories, and the order as it was. */
export interface Removed {
  path: string;
  /** `ref` names what a file held when the `Fs` can write it back by name alone (a store's PDF): its bytes are then not read. */
  files: { path: string; bytes: Uint8Array; ref?: string }[];
  dirs: string[];
  order: Order;
  /** A PDF on its own: its reading state, put back with it. */
  reading?: PdfState;
}

/** Default file names for new nodes, by type. */
export const NEW_NAMES: Record<NodeType | 'folder', string> = {
  folder: 'untitled folder',
  note: 'untitled',
  source: 'untitled',
  deck: 'untitled deck',
  draft: 'untitled draft',
  extract: 'untitled extract',
};

/** What `Vault.extract` carves out of a document. */
export interface ExtractSpec {
  /** The passage, paragraphs separated by blank lines. */
  text: string;
  /**
   * Indices into the parent's blocks the passage touches. Paragraphs and
   * cards among them get a backref; the marker moves past the last one.
   */
  blocks: number[];
  /** File name; by default the passage's first words. */
  name?: string;
  /**
   * The page of the parent's PDF the passage came from. The child carries it
   * on its `read` line, and the passage lands in the parent as the paragraph
   * the backref hangs on, at `at` among its blocks (its end when not said),
   * under no heading; `blocks` is not used.
   */
  page?: number;
  /** With `page`: the block index the paragraph lands at. */
  at?: number;
  today?: string;
}

/** What `Vault.section` marks in a text source (milestone 50): the passage, and the parent's blocks it touches (the marker moves past them). */
export interface SectionSpec {
  text: string;
  blocks: number[];
  today?: string;
}

/** The note a text source's marked passages go to: `notes.md` in its children directory. */
export const notesOf = (source: string): string => `${childDirOf(source)}/notes.md`;

/** How far out an extract or a section first comes back: the cadence of its priority (milestone 51, FORMAT.md §3). */
const firstGap = (pri: number | undefined): number => cadence(pri ?? PRI_DEFAULT);

/** A day `n` days on. */
function plusDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** A heading's text not already taken in `blocks`: `name`, else `name · 2`, `name · 3`… */
function freeHeading(blocks: readonly Block[], name: string): string {
  const taken = new Set(blocks.flatMap((b) => (b.kind === 'heading' ? [b.text] : [])));
  if (!taken.has(name)) return name;
  for (let n = 2; ; n++) if (!taken.has(`${name} · ${n}`)) return `${name} · ${n}`;
}

/** Words a title does not end on. */
const TAIL_WORDS = new Set(['a', 'an', 'the', 'of', 'and', 'or', 'to', 'in', 'on', 'at', 'for', 'with', 'by', 'from', 'as', 'is', 'are', 'was', 'that', 'this', 'but', 'so', 'if', 'we', 'it']);

/**
 * A file name from a passage, as a person would title it (milestone 40):
 * its first few meaningful words, lower case, up to six, stopping at the
 * end of the first clause once there are two; Markdown, a card's markup,
 * formulas, links' addresses and punctuation dropped; never ending on a
 * small word (`the`, `of`, `and`…). `Typed from the green notebook, pp.
 * 1–19.` → `typed from the green notebook`. The folder's free name is
 * found by the caller.
 */
export function extractName(text: string): string {
  const flat = text
    .replace(/\$\$[\s\S]*?\$\$|\$[^$\n]*\$/g, ' ')
    .replace(/\{\{c\d+::([^}]*?)(?:::[^}]*)?\}\}/g, '$1')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/`[^`]*`/g, ' ')
    .replace(/[*_~#>/\\|]+/g, ' ')
    .replace(/\s+(?:::|:::)\s+[\s\S]*$/, '');
  const words: string[] = [];
  for (const raw of flat.split(/\s+/)) {
    if (!raw) continue;
    const w = raw.replace(/[^\p{L}\p{M}\p{N}'’-]/gu, '').replace(/^['’-]+|['’-]+$/g, '');
    if (w) words.push(w.toLocaleLowerCase());
    // a clause ends here: a title of two words or more stops with it
    if (words.length >= 2 && /[.,;:!?—–)]$|^[—–]$/.test(raw)) break;
    if (words.length >= 6) break;
  }
  while (words.length > 1 && TAIL_WORDS.has(words[words.length - 1]!)) words.pop();
  return cleanName(words.join(' ')) ?? NEW_NAMES.extract;
}

/** What `Vault.importDoc` lands as a new source. */
export interface ImportSpec {
  /** Display name; also the file name, once it is one, unless `name` says otherwise. */
  title: string;
  /** The file name when it is not the title's: a chapter's `NN title`. */
  name?: string;
  /** The body, as pasted, dropped, or fetched. */
  text: string;
  /** A clipped page's address, author, and published date (FORMAT.md §3); each written when given. */
  url?: string;
  author?: string;
  published?: string;
  /** Text pasted rather than imported: a note, editable, with no `type`, `frozen`, or `imported`. */
  note?: boolean;
  today?: string;
}

/** What `Vault.attachImages` is given for one address: the bytes and the content type, or null when the fetch failed. */
export type ImageGet = (url: string) => Promise<{ bytes: Uint8Array; type: string } | null>;

/** The file extension for an image content type; null when it is not an image this keeps. */
export function imageExt(type: string): string | null {
  const t = type.split(';')[0]!.trim().toLowerCase();
  const ext: Record<string, string> = {
    'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp',
    'image/avif': 'avif', 'image/svg+xml': 'svg', 'image/bmp': 'bmp', 'image/tiff': 'tiff',
  };
  return ext[t] ?? null;
}

/** What `Vault.importDeck` lands as a new deck. */
export interface ImportDeckSpec {
  title: string;
  /** The deck as built (`type: deck`, the cards, what did not split); `imported` and `title` are set here. */
  doc: Doc;
  today?: string;
}

/** What `Vault.importPdf` lands as a new pair. */
export interface ImportPdfSpec {
  title: string;
  /** The PDF itself, copied beside the document. */
  bytes: Uint8Array;
  /** Its text, page after page, as the fallback body; may be empty for a scan. */
  text: string;
  today?: string;
}

/** A chapter of a PDF that lands as a notebook: its title, its pages, their text. */
export interface PdfChapterSpec {
  title: string;
  first: number;
  last: number;
  text: string;
}

const STATE_DIR = '.ilmi';
const STATE_FILE = `${STATE_DIR}/state.json`;
/**
 * The reading state of the PDFs that stand on their own (FORMAT.md §1,
 * milestone 70): `{ "<path>.pdf": { "read": "<the read line's attributes>",
 * "pri": <int> } }`, keys sorted. A PDF with a note named after it keeps
 * its state in that note's front matter, as before.
 */
export const READING_FILE = `${STATE_DIR}/reading.json`;

/** What `reading.json` keeps for one PDF: its `read` line, its priority, and that it wants no notes, each as the front matter would write it. */
export interface PdfState {
  read?: string;
  pri?: number;
  /** `notes: none` (2026-11-22). */
  notes?: 'none';
}

const emptyState = (st: PdfState): boolean => st.read === undefined && st.pri === undefined && st.notes === undefined;

/** The front matter a PDF on its own reads as: a source whose pages are itself, with its reading state. */
export function pdfFront(path: string, st: PdfState | undefined): string {
  const lines = ['---', 'type: source', `pdf: ${baseOf(path)}`];
  if (st?.read !== undefined) lines.push(`read: ${st.read}`);
  if (st?.pri !== undefined) lines.push(`pri: ${st.pri}`);
  if (st?.notes !== undefined) lines.push(`notes: ${st.notes}`);
  lines.push('---', '');
  return lines.join('\n');
}

/** The reading state a document's text holds for a PDF on its own: its `read`, `pri` and `notes` lines, nothing else; null when it holds none. */
export function pdfStateOf(text: string): PdfState | null {
  const front = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text)?.[1] ?? '';
  const out: PdfState = {};
  for (const line of front.split('\n')) {
    const m = /^(read|pri|notes): (.*)$/.exec(line);
    if (!m) continue;
    if (m[1] === 'read') out.read = m[2]!.trim();
    else if (m[1] === 'notes') { if (m[2]!.trim() === 'none') out.notes = 'none'; }
    else { const n = Number(m[2]); if (Number.isInteger(n)) out.pri = n; }
  }
  return emptyState(out) ? null : out;
}

function cleanReading(raw: unknown): Record<string, PdfState> {
  const out: Record<string, PdfState> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!isPdfPath(k) || !v || typeof v !== 'object') continue;
    const st: PdfState = {};
    const { read, pri, notes } = v as { read?: unknown; pri?: unknown; notes?: unknown };
    if (typeof read === 'string' && read.trim()) st.read = read.trim();
    if (typeof pri === 'number' && Number.isInteger(pri) && pri >= 0 && pri <= 100) st.pri = pri;
    if (notes === 'none') st.notes = 'none';
    if (!emptyState(st)) out[k] = st;
  }
  return out;
}
/** Pairs of cards said not to be the same fact (milestone 45): `{ "not": ["a|b", …] }`, each pair's two keys in order. */
export const SAME_FILE = `${STATE_DIR}/same.json`;
const TMP_SUFFIX = '.ilmi-tmp';
const MAX_RETRIES = 4;

const localDay = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// --- cards ------------------------------------------------------------------

const ID_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** A fresh block id, `c` and six random characters: the same shape the grader mints (schedule/queue.ts newId). */
function freshId(): string {
  let s = 'c';
  for (let i = 0; i < 6; i++) s += ID_CHARS[Math.floor(Math.random() * ID_CHARS.length)];
  return s;
}

/** Every `^id` a paragraph or card in `doc` carries. */
function usedIds(doc: Doc): Set<string> {
  const ids = new Set<string>();
  for (const b of doc.blocks) if ((b.kind === 'card' || b.kind === 'paragraph') && b.id) ids.add(b.id);
  return ids;
}

/**
 * The card at `index`, where it was last seen; when it has moved, its id finds
 * it, or its text when it has no id. A card at `index` that is not the one
 * named does not count. Throws when no such card is in `doc`.
 */
function cardIn(doc: Doc, path: string, index: number, id?: string, text?: string): Card {
  const same = (b: Card) => (id !== undefined ? b.id === id : text === undefined || b.text === text);
  const at = doc.blocks[index];
  if (at?.kind === 'card' && same(at)) return at;
  const hit = id === undefined && text === undefined ? undefined : doc.blocks.find((b): b is Card => b.kind === 'card' && same(b));
  if (!hit) throw new Error(`no such card in ${path}`);
  return hit;
}

export class VaultConflict extends Error {
  constructor(public readonly path: string) {
    super(`${path} changed on disk since it was read`);
  }
}

export class Vault {
  tree: TreeNode[] = [];
  /** The order chosen for each directory, as `.ilmi/order.json` holds it (`order.ts`). */
  order: Order = {};
  /** The reading state of the PDFs on their own, as `.ilmi/reading.json` holds it (milestone 70). */
  private reading: Record<string, PdfState> = {};
  private cache = new Map<string, Loaded>();
  private listeners = new Set<(ev: VaultEvent) => void>();
  private pending: Promise<void> = Promise.resolve();
  /** Every rename and move made, in order: a write asked for before one follows it (`follow`). */
  private moves: { from: string; to: string }[] = [];
  private unwatch: (() => void) | null = null;

  private constructor(readonly fs: Fs, readonly root: string) {}

  static async open(fs: Fs, root: string): Promise<Vault> {
    const st = await fs.stat(root);
    if (!st) throw new Error(`${root}: no such directory`);
    if (!st.isDir) throw new Error(`${root}: not a directory`);
    const v = new Vault(fs, root);
    v.tree = await walk(fs, root);
    v.order = await v.loadOrder();
    v.reading = await v.loadReading();
    return v;
  }

  abs(rel: string): string {
    return join(this.root, rel);
  }

  /** Every document (`.md`) in the tree, depth first. */
  documents(): string[] {
    return documents(this.tree);
  }

  /** Every PDF on its own in the tree (FORMAT.md §1, milestone 70), depth first: each reads as a document whose pages are itself. */
  pdfs(): string[] {
    return pdfs(this.tree);
  }

  /** The tree node of a document, when it is in the tree. */
  private node(path: string): DocNode | undefined {
    const visit = (nodes: TreeNode[]): DocNode | undefined => {
      for (const n of nodes) {
        if (n.kind === 'doc' && n.path === path) return n;
        const hit = n.kind === 'folder' ? visit(n.children) : n.children ? visit(n.children) : undefined;
        if (hit) return hit;
      }
      return undefined;
    };
    return visit(this.tree);
  }

  /**
   * Where a document's pages are: the file its `pdf` field names, relative to
   * it, when that exists; else `name.pdf` beside it, when that exists; else
   * null. Vault-relative.
   */
  async pagesOf(path: string): Promise<string | null> {
    if (isPdfPath(path)) return this.node(path)?.bare ? path : null;
    if (!isDoc(path)) return null;
    const named = meta((await this.read(path)).doc).pdf;
    if (named !== undefined) {
      // `../book.pdf` from a chapter in the book's children directory: resolved, never out of the vault
      const rel = normRel(joinRel(dirOf(path), named));
      if (rel && (await this.fs.stat(this.abs(rel)))?.isDir === false) return rel;
    }
    return this.node(path)?.pdf ?? null;
  }

  subscribe(fn: (ev: VaultEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(ev: VaultEvent): void {
    for (const fn of this.listeners) fn(ev);
  }

  // --- read ---------------------------------------------------------------

  /** Cached unless `fresh`. Stat before read so a write in between is noticed. */
  async read(path: string, fresh = false): Promise<Loaded> {
    const hit = this.cache.get(path);
    if (hit && !fresh) return hit;
    const abs = this.abs(path);
    const stamp = await this.fs.stat(abs);
    // a PDF on its own reads as a document: a source whose pages are itself, its reading state from `reading.json`, no body
    if (isPdfPath(path)) {
      if (!stamp || stamp.isDir) throw new Error(`${path}: no such file`);
      return this.cachePdf(path, stamp);
    }
    const text = await this.fs.readText(abs);
    const { doc, diagnostics } = parse(text);
    const loaded: Loaded = { path, text, doc, diagnostics, stamp };
    this.cache.set(path, loaded);
    return loaded;
  }

  private cachePdf(path: string, stamp: Stamp | null): Loaded {
    const text = pdfFront(path, this.reading[path]);
    const { doc, diagnostics } = parse(text);
    const loaded: Loaded = { path, text, doc, diagnostics, stamp };
    this.cache.set(path, loaded);
    return loaded;
  }

  /** The reading state of the PDF on its own at `path`, as `reading.json` holds it; undefined for none. */
  pdfState(path: string): PdfState | undefined {
    return this.reading[path];
  }

  diagnostics(path: string): Diagnostic[] {
    return this.cache.get(path)?.diagnostics ?? [];
  }

  // --- write --------------------------------------------------------------

  /**
   * Change a file. `mutate` runs on a copy of the current doc; if the file
   * moved on disk since it was read, it is re-read and `mutate` runs again on
   * the fresh copy, so an external edit and this one both land.
   */
  update(path: string, mutate: (doc: Doc) => void): Promise<Loaded> {
    // in turn with the tree's operations and the watcher's work, so a write never lands
    // between a rename's checks and its move (the old name made again) or under a delete;
    // one asked for before a rename or a move lands where the file went
    const since = this.moves.length;
    return this.serial(() => this.change(this.follow(path, since), mutate));
  }

  /** `update` for the vault's own operations, already in turn (`serial`). */
  private async change(path: string, mutate: (doc: Doc) => void): Promise<Loaded> {
    let cur = await this.read(path);
    for (let attempt = 0; ; attempt++) {
      const doc = structuredClone(cur.doc);
      try {
        mutate(doc);
      } catch (e) {
        // the write gives way to a change found under it: that change is reported, since the watcher will find nothing new
        if (attempt > 0) this.emit({ kind: 'doc', path, loaded: cur });
        throw e;
      }
      const text = serialize(doc);
      const now = await this.fs.stat(this.abs(path));
      if (sameStamp(now, cur.stamp)) return this.commit(path, text);
      if (attempt >= MAX_RETRIES) throw new VaultConflict(path);
      cur = await this.read(path, true);
    }
  }

  /** Overwrite with `doc`. Throws `VaultConflict` if the file moved since it was read. */
  write(path: string, doc: Doc): Promise<Loaded> {
    const since = this.moves.length;
    return this.serial(async () => {
      const at = this.follow(path, since);
      const cur = await this.read(at);
      const now = await this.fs.stat(this.abs(at));
      if (!sameStamp(now, cur.stamp)) throw new VaultConflict(at);
      return this.commit(at, serialize(doc));
    });
  }

  /** Where `path` is now, after the renames and moves made since the `since`-th. */
  private follow(path: string, since: number): string {
    let at = path;
    for (const m of this.moves.slice(since)) at = rekey(at, m.from, m.to) ?? at;
    return at;
  }

  /**
   * A write to a PDF on its own: nothing is written into the file, ever;
   * its `read` and `pri` lines go to `reading.json`, and the rest of what
   * was written is dropped. Reported as a change to the document it reads
   * as, so its row and its queue items follow.
   */
  private async commitPdf(path: string, text: string): Promise<Loaded> {
    const st = pdfStateOf(text);
    const was = this.reading[path];
    if (JSON.stringify(st) !== JSON.stringify(was ?? null)) {
      if (st) this.reading[path] = st; else delete this.reading[path];
      await this.writeReading();
    }
    const loaded = this.cachePdf(path, await this.fs.stat(this.abs(path)));
    this.emit({ kind: 'doc', path, loaded });
    return loaded;
  }

  private async commit(path: string, text: string): Promise<Loaded> {
    if (isPdfPath(path)) return this.commitPdf(path, text);
    const abs = this.abs(path);
    await this.atomicWrite(abs, text);
    const stamp = await this.fs.stat(abs);
    const { doc, diagnostics } = parse(text);
    const loaded: Loaded = { path, text, doc, diagnostics, stamp };
    this.cache.set(path, loaded);
    // our own write is a change too: a lens showing this file in another
    // pane, and the sidebar's counts, follow it the same way as an external one
    this.emit({ kind: 'doc', path, loaded });
    return loaded;
  }

  /** Temp file next to the target, then rename, so a reader never sees a half-written file. */
  private atomicWrite(abs: string, text: string): Promise<void> {
    return this.viaTmp(abs, (tmp) => this.fs.writeText(tmp, text));
  }

  private atomicWriteBytes(abs: string, bytes: Uint8Array): Promise<void> {
    return this.viaTmp(abs, (tmp) => this.fs.writeBytes(tmp, bytes));
  }

  private async viaTmp(abs: string, write: (tmp: string) => Promise<void>): Promise<void> {
    if (this.fs.atomic) return write(abs);
    const tmp = `${abs}${TMP_SUFFIX}`;
    await write(tmp);
    try {
      await this.fs.rename(tmp, abs);
    } catch (e) {
      await this.fs.remove(tmp).catch(() => {});
      throw e;
    }
  }

  // --- watch --------------------------------------------------------------

  async watch(): Promise<() => void> {
    if (!this.unwatch) {
      this.unwatch = await this.fs.watch(this.root, (paths) => {
        void this.changed(paths);
      });
    }
    return () => this.close();
  }

  close(): void {
    this.unwatch?.();
    this.unwatch = null;
  }

  /**
   * Something outside us touched these paths (absolute or vault-relative).
   * Cached files that moved are re-read; anything structural re-walks the
   * tree. Calls are serialized so overlapping bursts do not interleave.
   */
  changed(paths: string[]): Promise<void> {
    const run = this.pending.then(() => this.apply(paths));
    this.pending = run.catch(() => {});
    return run;
  }

  private async apply(paths: string[]): Promise<void> {
    let rewalk = false;
    const hidden: string[] = [];
    for (const p of new Set(paths)) {
      const rel = p.startsWith('/') ? relative(this.root, p) : p;
      if (rel === null || rel === '' || rel.endsWith(TMP_SUFFIX)) continue;
      if (isHidden(rel)) {
        hidden.push(rel);
        continue;
      }
      const st = await this.fs.stat(this.abs(rel));
      if (isDocPath(rel)) {
        const hit = this.cache.get(rel);
        if (!st) {
          if (hit) {
            this.cache.delete(rel);
            this.emit({ kind: 'gone', path: rel });
          }
          rewalk = true;
        } else if (st.isDir) {
          rewalk = true;
        } else if (!hit) {
          rewalk = true;
        } else if (!sameStamp(st, hit.stamp)) {
          const loaded = await this.read(rel, true);
          this.emit({ kind: 'doc', path: rel, loaded });
        }
      } else if (!st || st.isDir || isPdfPath(rel)) {
        // a PDF that came or went is a document's pages coming or going
        rewalk = true;
      }
    }
    if (rewalk) {
      const tree = await walk(this.fs, this.root);
      if (JSON.stringify(tree) !== JSON.stringify(this.tree)) {
        this.tree = tree;
        this.emit({ kind: 'tree', tree });
      }
    }
    if (hidden.includes(ORDER_FILE)) {
      const order = await this.loadOrder();
      if (JSON.stringify(order) !== JSON.stringify(this.order)) {
        this.order = order;
        this.emit({ kind: 'order', order });
      }
    }
    // the reading state of the PDFs on their own changed under us (a sync): each whose state moved reads anew
    if (hidden.includes(READING_FILE)) await this.reloadReading();
    if (hidden.length) this.emit({ kind: 'hidden', paths: hidden });
  }

  /** `reading.json` read again: every PDF on its own whose state differs from what was held is reported as changed. */
  private async reloadReading(): Promise<void> {
    const next = await this.loadReading();
    const was = this.reading;
    this.reading = next;
    for (const path of this.pdfs()) {
      if (JSON.stringify(was[path] ?? null) === JSON.stringify(next[path] ?? null)) continue;
      const stamp = await this.fs.stat(this.abs(path));
      this.emit({ kind: 'doc', path, loaded: this.cachePdf(path, stamp) });
    }
  }

  async loadReading(): Promise<Record<string, PdfState>> {
    const abs = this.abs(READING_FILE);
    if (!(await this.fs.stat(abs))) return {};
    try {
      return cleanReading(JSON.parse(await this.fs.readText(abs)));
    } catch {
      return {};
    }
  }

  /** `reading.json` written as held, keys sorted; with nothing to hold, the file goes. */
  private async writeReading(): Promise<void> {
    const keys = Object.keys(this.reading).sort();
    const abs = this.abs(READING_FILE);
    if (!keys.length) {
      if (await this.fs.stat(abs)) await this.fs.remove(abs);
      return;
    }
    const out: Record<string, PdfState> = {};
    for (const k of keys) out[k] = this.reading[k]!;
    await this.fs.mkdir(this.abs(STATE_DIR));
    await this.atomicWrite(abs, `${JSON.stringify(out, null, 2)}\n`);
  }

  /** The reading state of a PDF on its own moved with it (a rename, a move): its entry follows. */
  private async rekeyReading(from: string, to: string): Promise<void> {
    const st = this.reading[from];
    if (!st) return;
    delete this.reading[from];
    this.reading[to] = st;
    await this.writeReading();
  }

  /**
   * After a PDF on its own moved from `oldPdf` to `newPdf`: every note whose
   * `pdf` field named it names the new file (FORMAT.md §3). Every document
   * is looked at, which is the cost of a PDF that any note may name. A
   * written notebook that moved is followed the same way by the notes
   * attached to it (the notebook itself and what is under it have moved,
   * and are not among them).
   */
  private async retargetNotes(oldPdf: string, newPdf: string): Promise<void> {
    for (const path of this.documents()) {
      if (path === oldPdf || within(path, childDirOf(oldPdf))) continue;
      const named = meta((await this.read(path)).doc).pdf;
      if (named === undefined || normRel(joinRel(dirOf(path), named)) !== oldPdf) continue;
      await this.change(path, (doc) => setField(doc, 'pdf', relFrom(dirOf(path), newPdf)));
    }
  }

  /**
   * A PDF on its own, new in `dir` (milestone 70): the file as `name.pdf`
   * and no `.md` beside it, enrolled in reading from today on the cadence
   * of the default priority, as an imported source is. Resolves to its path.
   */
  addPdf(dir: string, spec: { title: string; bytes: Uint8Array; today?: string }): Promise<string> {
    return this.serial(async () => {
      if (!spec.bytes.length) throw new Error('nothing to import');
      const title = spec.title.trim() || NEW_NAMES.source;
      await this.ensureDir(dir);
      const name = await this.freeName(dir, fileName(title));
      const path = `${joinRel(dir, name)}.pdf`;
      await this.atomicWriteBytes(this.abs(path), spec.bytes);
      this.reading[path] = { read: `due=${spec.today ?? localDay(new Date())} ivl=${firstGap(undefined)} reps=0 pos=0` };
      await this.writeReading();
      await this.rewalk();
      return path;
    });
  }


  // --- tree ---------------------------------------------------------------
  //
  // Every operation goes to disk through `fs`, then re-walks the tree and
  // re-keys the cache, so the UI only ever sees what the directory holds.
  // Names are file names: a folder's, or a document's without `.md`.

  /** Run `fn` after any pending watcher work, and let nothing interleave with it. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.pending.then(fn);
    this.pending = run.then(() => {}, () => {});
    return run;
  }

  /** True when `dir/name`, `dir/name.md`, or `dir/name.pdf` exists: each would collide with, or be adopted by, a node of that name. */
  private async taken(dir: string, name: string): Promise<boolean> {
    for (const ext of ['', '.md', '.pdf']) if (await this.fs.stat(this.abs(joinRel(dir, name + ext)))) return true;
    return false;
  }

  /** `name`, else `name 2`, `name 3`, … the first free one in `dir`. */
  private async freeName(dir: string, name: string): Promise<string> {
    if (!(await this.taken(dir, name))) return name;
    for (let n = 2; ; n++) {
      const cand = `${name} ${n}`;
      if (!(await this.taken(dir, cand))) return cand;
    }
  }

  /** `dir` must be the root, an existing folder, or the children directory of an existing document (made on demand). */
  private async ensureDir(dir: string): Promise<void> {
    if (dir === '') return;
    const st = await this.fs.stat(this.abs(dir));
    if (st?.isDir) return;
    if (st) throw new Error(`${dir}: not a folder`);
    if (!(await this.fs.stat(this.abs(`${dir}.md`)))) throw new Error(`${dir}: no such folder`);
    await this.fs.mkdir(this.abs(dir));
  }

  private async rewalk(): Promise<void> {
    this.tree = await walk(this.fs, this.root);
    this.emit({ kind: 'tree', tree: this.tree });
  }

  /** A new folder in `dir` (`''` for the root, or a document's children directory). Resolves to its path. */
  createFolder(dir: string, name = NEW_NAMES.folder): Promise<string> {
    return this.serial(async () => {
      const clean = cleanName(name);
      if (!clean) throw new Error(`"${name}" is not a folder name`);
      await this.ensureDir(dir);
      const path = joinRel(dir, await this.freeName(dir, clean));
      await this.fs.mkdir(this.abs(path));
      await this.rewalk();
      return path;
    });
  }

  /** The folder `name` in `dir`, made when it is not there (an import's `Parent::Child`). Resolves to its path. */
  folderIn(dir: string, name: string): Promise<string> {
    return this.serial(async () => {
      const clean = cleanName(name);
      if (!clean) throw new Error(`"${name}" is not a folder name`);
      await this.ensureDir(dir);
      const path = joinRel(dir, clean);
      const st = await this.fs.stat(this.abs(path));
      if (st?.isDir) return path;
      if (st) throw new Error(`${path}: not a folder`);
      await this.fs.mkdir(this.abs(path));
      await this.rewalk();
      return path;
    });
  }

  /**
   * A new document of `type` in `dir`. Notes get no front-matter at all;
   * sources, decks, drafts, and extracts get `type:`; a draft also starts
   * today's writing schedule. Resolves to the document's path.
   */
  createDoc(dir: string, type: NodeType, name = NEW_NAMES[type], today?: string): Promise<string> {
    return this.serial(async () => {
      const clean = cleanName(name);
      if (!clean) throw new Error(`"${name}" is not a file name`);
      await this.ensureDir(dir);
      const path = `${joinRel(dir, await this.freeName(dir, clean))}.md`;
      const doc: Doc = { blocks: [] };
      if (type !== 'note') setField(doc, 'type', type);
      if (type === 'draft') {
        const day = today ?? localDay(new Date());
        setField(doc, 'started', day);
        setField(doc, 'write', { due: day, ivl: 1, reps: 0 });
      }
      await this.commit(path, serialize(doc));
      await this.rewalk();
      return path;
    });
  }

  /**
   * A new written notebook in `dir` (FORMAT.md §3, *Written notes*): a note
   * with no body whose `written` is `id`, ruled, one sheet; with `pdf`
   * (vault-relative) it names that file, relative to itself, and so is one
   * of its notes. Resolves to the document's path.
   */
  createWritten(dir: string, name: string, id: string, pdf?: string): Promise<string> {
    return this.serial(async () => {
      const clean = cleanName(name);
      if (!clean) throw new Error(`"${name}" is not a file name`);
      await this.ensureDir(dir);
      const path = `${joinRel(dir, await this.freeName(dir, clean))}.md`;
      const doc: Doc = { blocks: [] };
      setField(doc, 'written', id);
      setField(doc, 'paper', 'ruled');
      setField(doc, 'sheets', [1]);
      if (pdf !== undefined) setField(doc, 'pdf', relFrom(dir, pdf));
      await this.commit(path, serialize(doc));
      await this.rewalk();
      return path;
    });
  }

  /**
   * A new source in `dir` from imported text: `type: source`, frozen,
   * `imported` today, not enrolled (no `read` or `write`); with `note`, a
   * note instead (no `type`, editable, no `imported`). The text is read as a body the same way a
   * file on disk is, so headings and cards in it are what they would be
   * there. Front-matter in the text is kept, except the fields this sets.
   * The file is named after the title; when the two differ (a numbered
   * name, a character a file name cannot hold, a `name` of its own) the
   * title is written as a field. Resolves to the document's path.
   */
  importDoc(dir: string, spec: ImportSpec): Promise<string> {
    return this.serial(async () => {
      const text = spec.text.trim();
      if (!text) throw new Error('nothing to import');
      const title = spec.title.trim() || NEW_NAMES.source;
      await this.ensureDir(dir);
      const name = await this.freeName(dir, fileName(spec.name ?? title));
      const path = `${joinRel(dir, name)}.md`;
      const { doc } = parse(`${text}\n`);
      if (spec.note) {
        setField(doc, 'type', null);
        setField(doc, 'frozen', null);
        setField(doc, 'imported', null);
      } else {
        setField(doc, 'type', 'source');
        setField(doc, 'frozen', true);
        setField(doc, 'imported', spec.today ?? localDay(new Date()));
      }
      setField(doc, 'read', null);
      setField(doc, 'write', null);
      if (spec.url?.trim()) setField(doc, 'url', spec.url.trim());
      if (spec.author?.trim()) setField(doc, 'author', spec.author.trim());
      if (spec.published?.trim()) setField(doc, 'published', spec.published.trim());
      if (title !== name || meta(doc).title !== undefined) setField(doc, 'title', title);
      await this.commit(path, serialize(doc));
      await this.rewalk();
      return path;
    });
  }

  /**
   * The images a clipped document refers to, downloaded into its own
   * folder (`name/img-01.png` …, where its extracts live; the extension
   * from the content type) and its `![alt](src)` links pointed at them,
   * relative to the document. `get` fetches one address; one that fails,
   * or answers with something that is not an image, leaves its absolute
   * address in place. One write of the document at the end, none when
   * nothing landed. Resolves to the files landed, vault-relative.
   */
  async attachImages(path: string, srcs: string[], get: ImageGet): Promise<string[]> {
    if (!isDoc(path) || !(await this.fs.stat(this.abs(path)))) throw new Error(`${path}: no such document`);
    const dir = childDirOf(path);
    const stem = baseOf(dir);
    const landed = new Map<string, string>();
    let n = 0;
    for (const src of [...new Set(srcs)]) {
      let got: Awaited<ReturnType<ImageGet>>;
      try {
        got = await get(src);
      } catch {
        got = null;
      }
      const ext = got && got.bytes.length ? imageExt(got.type) : null;
      if (!got || !ext) continue;
      n++;
      const file = `img-${String(n).padStart(2, '0')}.${ext}`;
      await this.serial(async () => {
        await this.ensureDir(dir);
        await this.atomicWriteBytes(this.abs(joinRel(dir, file)), got.bytes);
      });
      // the path as Markdown reads it: no bare spaces in a destination, so each segment is percent-encoded
      landed.set(src, `${stem.split('/').map(encodeURIComponent).join('/')}/${file}`);
    }
    if (landed.size) {
      await this.update(path, (doc) => {
        for (const b of doc.blocks) {
          for (const [src, rel] of landed) b.text = b.text.split(`](${src})`).join(`](${rel})`);
        }
      });
      await this.rewalk();
    }
    return [...landed.values()].map((rel) => joinRel(dirOf(path), rel));
  }

  /**
   * An image pasted or dropped into a page, written into the document's own
   * folder as the next `img-NN.<ext>` there (§1; the extension from the
   * content type, else from `name`). Resolves to the path as the document's
   * Markdown refers to it, relative to the document and percent-encoded by
   * segment, the way `attachImages` writes it.
   */
  async addImage(path: string, bytes: Uint8Array, type: string, name = ''): Promise<string> {
    if (!isDoc(path) || !(await this.fs.stat(this.abs(path)))) throw new Error(`${path}: no such document`);
    const ext = imageExt(type) ?? (/\.(png|jpe?g|gif|webp|avif|svg|bmp|tiff?)$/i.exec(name)?.[1]?.toLowerCase() ?? null);
    if (!ext || !bytes.length) throw new Error('not an image');
    const dir = childDirOf(path);
    const file = await this.serial(async () => {
      await this.ensureDir(dir);
      const used = (await this.fs.readDir(this.abs(dir))).map((e) => /^img-(\d+)\./.exec(e.name)?.[1]).filter((n): n is string => !!n).map(Number);
      const f = `img-${String(Math.max(0, ...used) + 1).padStart(2, '0')}.${ext === 'jpeg' ? 'jpg' : ext}`;
      await this.atomicWriteBytes(this.abs(joinRel(dir, f)), bytes);
      return f;
    });
    await this.rewalk();
    return `${baseOf(dir).split('/').map(encodeURIComponent).join('/')}/${file}`;
  }

  /**
   * A new source with pages in `dir`: the PDF copied to `name.pdf`, and
   * `name.md` beside it, `type: source`, frozen, `imported` today, `pdf: name.pdf`, with the
   * extracted text as the body under a `## text` heading (nothing when the
   * PDF has no text). The title is written as a field when it differs from
   * the name, as `importDoc` does. Resolves to the document's path.
   */
  importPdf(dir: string, spec: ImportPdfSpec): Promise<string> {
    return this.serial(async () => {
      if (!spec.bytes.length) throw new Error('nothing to import');
      const title = spec.title.trim() || NEW_NAMES.source;
      await this.ensureDir(dir);
      const name = await this.freeName(dir, fileName(title));
      const path = `${joinRel(dir, name)}.md`;
      const pdf = `${joinRel(dir, name)}.pdf`;
      const text = spec.text.trim();
      const { doc } = parse(text ? `## text\n\n${text}\n` : '');
      setField(doc, 'type', 'source');
      setField(doc, 'frozen', true);
      setField(doc, 'imported', spec.today ?? localDay(new Date()));
      setField(doc, 'pdf', `${name}.pdf`);
      setField(doc, 'read', null);
      setField(doc, 'write', null);
      if (title !== name || meta(doc).title !== undefined) setField(doc, 'title', title);
      await this.atomicWriteBytes(this.abs(pdf), spec.bytes);
      await this.commit(path, serialize(doc));
      await this.rewalk();
      return path;
    });
  }

  /**
   * A PDF book as a notebook (milestone 46): the pair as `importPdf` lands
   * it, but with `tabs: true` and the chapters' titles as its body, and a
   * frozen source per chapter in its children directory (`NN title.md`,
   * the title as a field), each `pdf: ../name.pdf` with its `pages`
   * (FORMAT.md §3) and its pages' text under `## text`. Resolves to the
   * book's document and the chapters' paths, in order.
   */
  importPdfBook(dir: string, spec: ImportPdfSpec & { chapters: PdfChapterSpec[] }): Promise<{ book: string; paths: string[] }> {
    return this.serial(async () => {
      if (!spec.bytes.length) throw new Error('nothing to import');
      const title = spec.title.trim() || NEW_NAMES.source;
      const today = spec.today ?? localDay(new Date());
      await this.ensureDir(dir);
      const name = await this.freeName(dir, fileName(title));
      const book = `${joinRel(dir, name)}.md`;
      const pdf = `${joinRel(dir, name)}.pdf`;
      const contents = spec.chapters.map((c, i) => `${i + 1}. ${c.title}`).join('\n');
      const { doc } = parse(`${contents}\n`);
      setField(doc, 'type', 'source');
      setField(doc, 'frozen', true);
      setField(doc, 'imported', today);
      setField(doc, 'pdf', `${name}.pdf`);
      setField(doc, 'tabs', true);
      if (title !== name || meta(doc).title !== undefined) setField(doc, 'title', title);
      await this.atomicWriteBytes(this.abs(pdf), spec.bytes);
      await this.commit(book, serialize(doc));
      const folder = childDirOf(book);
      await this.ensureDir(folder);
      const width = String(spec.chapters.length).length;
      const paths: string[] = [];
      for (const [i, c] of spec.chapters.entries()) {
        const ctitle = c.title.trim() || `chapter ${i + 1}`;
        const cname = await this.freeName(folder, fileName(`${String(i + 1).padStart(Math.max(2, width), '0')} ${ctitle}`));
        const path = `${joinRel(folder, cname)}.md`;
        const text = c.text.trim();
        const { doc: ch } = parse(text ? `## text\n\n${text}\n` : '');
        setField(ch, 'type', 'source');
        setField(ch, 'frozen', true);
        setField(ch, 'imported', today);
        setField(ch, 'title', ctitle);
        setField(ch, 'pdf', relFrom(folder, pdf));
        setField(ch, 'pages', { first: c.first, last: c.last });
        await this.commit(path, serialize(ch));
        paths.push(path);
      }
      await this.rewalk();
      return { book, paths };
    });
  }

  /**
   * A new deck in `dir` from imported cards: `imported` today, named after
   * the title, the title written as a field when the two differ, as
   * `importDoc` does. Resolves to the document's path.
   */
  importDeck(dir: string, spec: ImportDeckSpec): Promise<string> {
    return this.serial(async () => {
      if (!spec.doc.blocks.length) throw new Error('nothing to import');
      const title = spec.title.trim() || NEW_NAMES.deck;
      await this.ensureDir(dir);
      const name = await this.freeName(dir, fileName(title));
      const path = `${joinRel(dir, name)}.md`;
      const doc = spec.doc;
      setField(doc, 'type', 'deck');
      setField(doc, 'imported', spec.today ?? localDay(new Date()));
      if (title !== name || meta(doc).title !== undefined) setField(doc, 'title', title);
      await this.commit(path, serialize(doc));
      await this.rewalk();
      return path;
    });
  }

  /**
   * Rename a folder or a document in place. A document's children directory
   * and its pages move with it (a `pdf` field naming the old stem follows),
   * and if the document is an extract its parent's backrefs follow. Resolves
   * to the new path; a no-op resolves to the old one.
   */
  rename(path: string, name: string): Promise<string> {
    return this.serial(async () => {
      const clean = cleanName(name);
      if (!clean) throw new Error(`"${name}" is not a name`);
      if (clean === nameOf(path)) return path;
      const dir = dirOf(path);
      const to = isDoc(path) ? `${joinRel(dir, clean)}.md` : isPdfPath(path) ? `${joinRel(dir, clean)}.pdf` : joinRel(dir, clean);
      const pagesMoved = await this.relocate(path, to);
      // a PDF on its own: its reading state follows, and the notes that name it name the new file
      if (isPdfPath(path)) {
        await this.rekeyReading(path, to);
        await this.retargetNotes(path, to);
      }
      if (isDoc(path)) {
        // a written notebook: the notes attached to it name the new file
        if (meta((await this.read(to)).doc).written) await this.retargetNotes(path, to);
        await this.retargetBackrefs(dir, nameOf(path), clean);
        if (pagesMoved && meta((await this.read(to)).doc).pdf === `${nameOf(path)}.pdf`) {
          await this.change(to, (doc) => setField(doc, 'pdf', `${clean}.pdf`));
        }
        // the chapters under it that name its pages (`../old.pdf`) name the new file
        if (pagesMoved) await this.retargetPages(childDirOf(path), childDirOf(to), pdfOf(path), pdfOf(to));
      }
      await this.rewalk();
      await this.writeOrder(followMove(this.order, path, to));
      return to;
    });
  }

  /**
   * Move a folder or a document into `dir` (`''` for the root, a folder, or a
   * document's children directory, made on demand). A document's children
   * directory and its pages go with it, and a sibling file its `pdf` field
   * names. A children directory the move leaves empty is removed. Refuses a
   * move into its own subtree or onto an existing name. Resolves to the new
   * path.
   */
  move(path: string, dir: string): Promise<string> {
    return this.serial(async () => {
      if (dirOf(path) === dir) return path;
      if (within(dir, childDirOf(path))) throw new Error(`cannot move ${path} into itself`);
      await this.ensureDir(dir);
      const to = joinRel(dir, baseOf(path));
      // a `pdf` field naming a sibling that is not the stem's pages: it goes along, so the name still resolves
      const was = isDoc(path) ? meta((await this.read(path)).doc) : undefined;
      const named = was?.pdf;
      await this.relocate(path, to);
      if (isPdfPath(path)) {
        await this.rekeyReading(path, to);
        await this.retargetNotes(path, to);
      }
      // a written notebook: the notes attached to it name it where it is now
      if (was?.written) await this.retargetNotes(path, to);
      // (a sibling that is a document of its own, a PDF on its own or a written notebook, stays where it is, as any note may name it: the field follows instead, below)
      const own = named !== undefined && !named.includes('/') && (isDocPath(named) || this.node(joinRel(dirOf(path), named))?.bare === true);
      if (named !== undefined && !named.includes('/') && named !== baseOf(pdfOf(path)) && !own) {
        const from = joinRel(dirOf(path), named);
        const dest = joinRel(dir, named);
        if ((await this.fs.stat(this.abs(from)))?.isDir === false && !(await this.fs.stat(this.abs(dest)))) await this.fs.rename(this.abs(from), this.abs(dest));
      }
      // a chapter naming its book's pages by a path (`../book.pdf`): the field follows, so it still resolves from the new place
      if (named !== undefined && (named.includes('/') || own)) {
        const target = normRel(joinRel(dirOf(path), named));
        if (target && !within(target, childDirOf(path)) && (await this.fs.stat(this.abs(target)))?.isDir === false) {
          const next = relFrom(dir, target);
          if (next !== named) await this.change(to, (doc) => setField(doc, 'pdf', next));
        }
      }
      await this.dropIfEmpty(dirOf(path));
      await this.rewalk();
      await this.writeOrder(followMove(this.order, path, to));
      return to;
    });
  }

  /**
   * A drop on the row of `target`: `into` moves `path` inside it (a folder,
   * or a document's children directory, made on demand); `before` / `after`
   * move it to `target`'s directory and write that directory's order with it
   * beside `target`, every other entry in the order shown now. Resolves to
   * the node's new path.
   */
  async place(path: string, target: string, mode: 'into' | 'before' | 'after'): Promise<string> {
    if (mode === 'into') return this.move(path, childDirOf(target));
    if (path === target) return path;
    const dir = dirOf(target);
    const to = await this.move(path, dir);
    const shown = ordered(childrenAt(this.tree, dir) ?? [], this.order[dir]).map((n) => entryOf(n.path));
    await this.setOrder(dir, placeEntry(shown, entryOf(to), entryOf(target), mode));
    return to;
  }

  /** `dir`, when it is a document's children directory with nothing left in it, removed. A plain folder stays, empty or not. */
  private async dropIfEmpty(dir: string): Promise<void> {
    if (dir === '' || !(await this.fs.stat(this.abs(`${dir}.md`)))) return;
    const st = await this.fs.stat(this.abs(dir));
    if (!st?.isDir) return;
    const entries = await this.fs.readDir(this.abs(dir));
    if (entries.every((e) => e.name.startsWith('.'))) await this.fs.remove(this.abs(dir));
  }

  /**
   * Set the order of directory `dir` (`order.ts`): `names` its entries in
   * order, or null for none (sort by name). The file is written with every
   * stale name dropped.
   */
  setOrder(dir: string, names: string[] | null): Promise<Order> {
    return this.serial(async () => {
      const next = { ...this.order };
      if (names && names.length) next[dir] = [...new Set(names)];
      else delete next[dir];
      await this.writeOrder(next);
      return this.order;
    });
  }

  async loadOrder(): Promise<Order> {
    const abs = this.abs(ORDER_FILE);
    if (!(await this.fs.stat(abs))) return {};
    try {
      return cleanOrder(JSON.parse(await this.fs.readText(abs)));
    } catch {
      return {};
    }
  }

  /** Write `next`, pruned against the tree, when it differs from what is held (stale names held count as a difference); an order never set writes nothing. */
  private async writeOrder(next: Order): Promise<void> {
    const pruned = pruneOrder(next, this.tree);
    if (JSON.stringify(pruned) === JSON.stringify(this.order)) return;
    this.order = pruned;
    await this.fs.mkdir(this.abs(STATE_DIR));
    await this.atomicWrite(this.abs(ORDER_FILE), `${JSON.stringify(pruned, null, 2)}\n`);
    this.emit({ kind: 'order', order: pruned });
  }

  /**
   * Drop one card block from a document: the paragraph, its `^id`, and its
   * schedule lines. `index` is where the card was last seen; when it has moved,
   * its id finds it, or its text when it has no id. Throws when no such card is there.
   */
  removeCard(path: string, index: number, id?: string, text?: string): Promise<Loaded> {
    return this.update(path, (doc) => {
      doc.blocks.splice(doc.blocks.indexOf(cardIn(doc, path, index, id, text)), 1);
    });
  }

  /**
   * Forget a card's schedule so it reads as new again: its bare `sr` line,
   * its `sr r` line, and its `sr cN` lines go; the text, id, extract backrefs, and its own priority
   * stay. Finds the card the way `removeCard` does. A card with no schedule
   * is left as it is.
   */
  resetCard(path: string, index: number, id?: string, text?: string): Promise<Loaded> {
    return this.update(path, (doc) => {
      const card = cardIn(doc, path, index, id, text);
      const pri = card.sched?.pri;
      const rPri = card.reverse?.pri;
      delete card.sched;
      delete card.reverse;
      delete card.blanks;
      if (pri !== undefined) card.sched = { pri };
      if (rPri !== undefined) card.reverse = { pri: rPri };
    });
  }

  /**
   * Cut a card out of `from` and append it to `to`, another document in the
   * vault. Text, id, and schedule travel with it; extract backrefs are dropped,
   * they point into the source's children and go with the card as they do on
   * delete. An id the destination already uses is replaced by a fresh one. The
   * destination is written first, so a crash between the two writes duplicates
   * the card rather than losing it; a card that changes under the move is
   * likewise left in the source, with a `VaultConflict`. Resolves to the
   * destination as written, the card its last block.
   */
  moveCard(from: string, index: number, to: string, id?: string, text?: string): Promise<Loaded> {
    return this.serial(async () => {
      if (from === to) throw new Error(`cannot move a card onto ${from}`);
      if (!isDoc(to) || !(await this.fs.stat(this.abs(to)))) throw new Error(`${to}: no such document`);
      // read fresh: the cache may trail an edit the watcher has not delivered yet
      const card = structuredClone(cardIn((await this.read(from, true)).doc, from, index, id, text));
      delete card.extracts;
      const dest = await this.change(to, (doc) => {
        const moved = structuredClone(card);
        // a list item lands as a card of its own at the end (FORMAT.md §5.2)
        delete moved.item;
        delete moved.joined;
        const taken = usedIds(doc);
        if (moved.id !== undefined && taken.has(moved.id)) {
          do moved.id = freshId(); while (taken.has(moved.id));
        }
        doc.blocks.push(moved);
      });
      await this.change(from, (doc) => {
        const cur = cardIn(doc, from, index, id, text);
        const seen = { ...cur };
        delete seen.extracts;
        // not the card that was copied: keep it, a duplicate is visible and a loss is not
        if (JSON.stringify(seen) !== JSON.stringify(card)) throw new VaultConflict(from);
        doc.blocks.splice(doc.blocks.indexOf(cur), 1);
      });
      return dest;
    });
  }

  /**
   * Delete a folder, or a document with its children directory and its
   * pages. Resolves to what went (every file's bytes and the order as it
   * was), so `restore` can bring it back.
   */
  remove(path: string): Promise<Removed> {
    return this.serial(async () => {
      const files: Removed['files'] = [];
      const dirs: string[] = [];
      const take = async (rel: string): Promise<void> => {
        const st = await this.fs.stat(this.abs(rel));
        if (!st) return;
        if (!st.isDir) {
          // a store's PDF or image is put back by its name: a book whose pages are not on this device is not fetched to be deleted
          const ref = this.fs.writeRef ? await this.fs.ref?.(this.abs(rel)) : null;
          files.push(ref ? { path: rel, bytes: new Uint8Array(0), ref } : { path: rel, bytes: await this.fs.readBytes(this.abs(rel)) });
          return;
        }
        dirs.push(rel);
        for (const e of await this.fs.readDir(this.abs(rel))) await take(joinRel(rel, e.name));
      };
      await take(path);
      if (isDoc(path)) {
        await take(childDirOf(path));
        await take(pdfOf(path));
      }
      const removed: Removed = { path, files, dirs, order: structuredClone(this.order) };
      await this.fs.remove(this.abs(path));
      if (isDoc(path)) {
        await this.fs.remove(this.abs(childDirOf(path)));
        await this.fs.remove(this.abs(pdfOf(path)));
      }
      // a PDF on its own takes its reading state with it
      if (isPdfPath(path) && this.reading[path]) {
        removed.reading = this.reading[path];
        delete this.reading[path];
        await this.writeReading();
      }
      for (const key of [...this.cache.keys()]) {
        if (rekey(key, path, path) !== null) {
          this.cache.delete(key);
          this.emit({ kind: 'gone', path: key });
        }
      }
      await this.dropIfEmpty(dirOf(path));
      await this.rewalk();
      await this.writeOrder(forget(this.order, path));
      return removed;
    });
  }

  /**
   * Put back what `remove` took: its files as they were (a children
   * directory the delete left empty and removed is made again), and its
   * place in its directory's order. Refuses when its name was taken since.
   */
  restore(r: Removed): Promise<void> {
    return this.serial(async () => {
      if (await this.fs.stat(this.abs(r.path))) throw new Error(`${nameOf(r.path)} already exists`);
      const parent = dirOf(r.path);
      if (parent !== '' && !(await this.fs.stat(this.abs(parent)))) await this.fs.mkdir(this.abs(parent));
      for (const d of r.dirs) await this.fs.mkdir(this.abs(d));
      for (const f of r.files) {
        await this.fs.mkdir(this.abs(dirOf(f.path)));
        if (f.ref && this.fs.writeRef) await this.fs.writeRef(this.abs(f.path), f.ref);
        else await this.atomicWriteBytes(this.abs(f.path), f.bytes);
        this.cache.delete(f.path);
      }
      if (r.reading) {
        this.reading[r.path] = r.reading;
        await this.writeReading();
      }
      await this.rewalk();
      await this.writeOrder(restoreOrder(this.order, r.order, r.path));
    });
  }

  /**
   * A copy of a document (its children directory and its pages with it) or a
   * folder, beside it as `name copy` (`name copy 2`, …), right after it in
   * its directory's order; a `title` gets ` copy` too. Resolves to the copy's path.
   */
  duplicate(path: string): Promise<string> {
    return this.serial(async () => {
      const dir = dirOf(path);
      const name = await this.freeName(dir, `${nameOf(path)} copy`);
      const to = isDoc(path) ? `${joinRel(dir, name)}.md` : isPdfPath(path) ? `${joinRel(dir, name)}.pdf` : joinRel(dir, name);
      const copy = async (from: string, dest: string): Promise<void> => {
        const st = await this.fs.stat(this.abs(from));
        if (!st) return;
        if (!st.isDir) {
          const ref = this.fs.writeRef ? await this.fs.ref?.(this.abs(from)) : null;
          if (ref) await this.fs.writeRef!(this.abs(dest), ref);
          else await this.atomicWriteBytes(this.abs(dest), await this.fs.readBytes(this.abs(from)));
          return;
        }
        await this.fs.mkdir(this.abs(dest));
        for (const e of await this.fs.readDir(this.abs(from))) await copy(joinRel(from, e.name), joinRel(dest, e.name));
      };
      if (!(await this.fs.stat(this.abs(path)))) throw new Error(`${path}: no such node`);
      await copy(path, to);
      if (isDoc(path)) {
        await copy(childDirOf(path), childDirOf(to));
        await copy(pdfOf(path), pdfOf(to));
        const m = meta((await this.read(to, true)).doc);
        const t = m.title;
        if (t !== undefined) await this.change(to, (doc) => setField(doc, 'title', `${t} copy`));
        // a written notebook's copy is a notebook of its own: a new id, and what is written on each sheet under it (its passages stay the first one's)
        if (m.written) {
          const id = newId();
          const ink = this.fs as { pageInk?(hash: string, page: number): Promise<InkStroke[]>; setPageInk?(hash: string, page: number, strokes: readonly InkStroke[]): Promise<unknown> };
          if (ink.pageInk && ink.setPageInk) {
            for (const sheet of m.written.sheets) {
              const strokes = await ink.pageInk(m.written.id, sheet);
              if (strokes.length) await ink.setPageInk(id, sheet, strokes);
            }
          }
          await this.change(to, (doc) => setField(doc, 'written', id));
        }
      }
      await this.rewalk();
      const shown = ordered(childrenAt(this.tree, dir) ?? [], this.order[dir]).map((n) => entryOf(n.path));
      await this.writeOrder({ ...this.order, [dir]: placeEntry(shown, entryOf(to), entryOf(path), 'after') });
      return to;
    });
  }

  /**
   * Carve a passage of `parent` into a child extract (FORMAT.md §6.3): a new
   * file in the parent's children directory with `type: extract` and its own
   * reading schedule due today, a backref on each touched paragraph, and the
   * parent's marker moved past the last touched block. From a page
   * (`spec.page`), the child's line carries `page=<n>`, the passage lands as
   * a paragraph in the parent with the backref on it (at `spec.at`, else its
   * end; no page heading is made), and the marker stays where it is. Resolves to the child's path.
   */
  extract(parent: string, spec: ExtractSpec): Promise<string> {
    return this.serial(async () => {
      if (!isDoc(parent) || !(await this.fs.stat(this.abs(parent)))) throw new Error(`${parent}: no such document`);
      const text = spec.text.trim();
      if (!text) throw new Error('nothing to extract');
      const clean = spec.name === undefined ? extractName(text) : cleanName(spec.name);
      if (!clean) throw new Error(`"${spec.name}" is not a file name`);
      const dir = childDirOf(parent);
      await this.ensureDir(dir);
      const name = await this.freeName(dir, clean);
      const path = `${joinRel(dir, name)}.md`;
      const today = spec.today ?? localDay(new Date());
      const pm = meta((await this.read(parent)).doc);
      const doc: Doc = {
        blocks: text.split(/\n[ \t]*\n+/).map((t) => t.trim()).filter(Boolean).map((t) => ({ kind: 'paragraph', text: t })),
      };
      setField(doc, 'type', 'extract');
      setField(doc, 'imported', today);
      // the extract starts at the parent's priority (a `pri=` left on the parent's read line counts), its first interval that priority's cadence
      const pri = pm.pri ?? pm.read?.pri;
      if (pri !== undefined) setField(doc, 'pri', pri);
      const ivl = firstGap(pri);
      setField(doc, 'read', spec.page === undefined ? { due: today, ivl, reps: 0, pos: 0 } : { due: today, ivl, reps: 0, pos: 0, page: spec.page });
      await this.commit(path, serialize(doc));
      await this.change(parent, (d) => {
        if (spec.page !== undefined) {
          d.blocks.splice(Math.max(0, Math.min(spec.at ?? d.blocks.length, d.blocks.length)), 0, { kind: 'paragraph', text: text.replace(/\n[ \t]*\n+/g, '\n'), extracts: [name] });
          return;
        }
        let last = -1;
        let prose = 0;
        d.blocks.forEach((b, i) => {
          const isProse = b.kind !== 'card';
          if (spec.blocks.includes(i)) {
            if (b.kind === 'paragraph' || b.kind === 'card') b.extracts = [...(b.extracts ?? []).filter((n) => n !== name), name];
            if (isProse) last = prose;
          }
          if (isProse) prose++;
        });
        // the marker moves past the passage; a note has no marker (FORMAT.md §3)
        const dm = meta(d);
        if (dm.read && dm.type !== 'note' && last >= 0) setField(d, 'read', { ...dm.read, pos: Math.max(dm.read.pos ?? 0, last + 1) });
      });
      await this.rewalk();
      return path;
    });
  }

  /**
   * The note a text source's marked passages go to (`notes.md` in its
   * children directory), made when it is not there: no type, titled
   * `<source's title> — notes`. Resolves to its path.
   */
  private async notesFor(source: string): Promise<string> {
    const path = notesOf(source);
    if (await this.fs.stat(this.abs(path))) return path;
    await this.ensureDir(childDirOf(source));
    const sm = meta((await this.read(source)).doc);
    const doc: Doc = { blocks: [] };
    setField(doc, 'title', `${sm.title ?? nameOf(source)} — notes`);
    await this.commit(path, serialize(doc));
    return path;
  }

  /**
   * Mark a passage of a text source (milestone 50, FORMAT.md §6.5): a `##`
   * section at the end of the source's note, named from the passage's first
   * words as an extract would be, enrolled (`made` today, back on the
   * cadence of the source's priority, which the line carries when the
   * source has one), a `from: <source>` line under the heading, then the
   * passage as paragraphs. Nothing goes back to the source but its marker,
   * moved past the last touched block. Resolves to the note's path, the
   * heading's index there, its text and its interval.
   */
  section(source: string, spec: SectionSpec): Promise<{ note: string; index: number; text: string; ivl: number }> {
    return this.serial(async () => {
      if (!isDoc(source) || !(await this.fs.stat(this.abs(source)))) throw new Error(`${source}: no such document`);
      const text = spec.text.trim();
      if (!text) throw new Error('nothing to mark');
      const today = spec.today ?? localDay(new Date());
      const pm = meta((await this.read(source)).doc);
      const note = await this.notesFor(source);
      const pri = pm.pri ?? pm.read?.pri;
      const ivl = firstGap(pri);
      let made = { index: 0, text: '', ivl };
      await this.change(note, (d) => {
        const heading = freeHeading(d.blocks, extractName(text));
        made = { index: d.blocks.length, text: heading, ivl };
        d.blocks.push(
          { kind: 'heading', level: 2, text: heading, read: { made: today, due: plusDays(today, ivl), ivl, ...(pri !== undefined ? { pri } : {}) } },
          { kind: 'paragraph', text: `from: ${pm.title ?? nameOf(source)}` },
          ...text.split(/\n[ \t]*\n+/).map((t) => t.trim()).filter(Boolean).map((t): Block => ({ kind: 'paragraph', text: t })),
        );
      });
      await this.change(source, (d) => {
        let last = -1;
        let prose = 0;
        d.blocks.forEach((b, i) => {
          const isProse = b.kind !== 'card';
          if (spec.blocks.includes(i) && isProse) last = prose;
          if (isProse) prose++;
        });
        const dm = meta(d);
        if (dm.read && dm.type !== 'note' && last >= 0) setField(d, 'read', { ...dm.read, pos: Math.max(dm.read.pos ?? 0, last + 1) });
      });
      await this.rewalk();
      return { note, ...made };
    });
  }

  /**
   * An extract document of a text source folded into the source's note
   * as a section (milestone 50, offered, never forced): its title the
   * heading, its reading schedule the heading's line (`made` its import
   * day; enrolled afresh when it had none), a `from: <source>` line, then
   * its body as it is, cards with their ids and `sr` lines; the file goes,
   * and the source's backrefs to it with it. Resolves as `section` does.
   */
  absorbExtract(extract: string): Promise<{ note: string; index: number; text: string }> {
    return this.serial(async () => {
      const loaded = await this.read(extract);
      const em = meta(loaded.doc);
      const source = `${dirOf(extract)}.md`;
      if (em.type !== 'extract' || !(await this.fs.stat(this.abs(source)))) throw new Error(`${extract}: not an extract of a document`);
      const pm = meta((await this.read(source)).doc);
      const today = localDay(new Date());
      const note = await this.notesFor(source);
      const name = nameOf(extract);
      let made = { index: 0, text: '' };
      await this.change(note, (d) => {
        const heading = freeHeading(d.blocks, em.title ?? name);
        made = { index: d.blocks.length, text: heading };
        const r = em.read;
        const pri = em.pri ?? r?.pri;
        const gap = firstGap(pri);
        const line = r?.due !== undefined
          ? { made: em.imported ?? today, due: r.due, ivl: r.ivl ?? gap, ...(r.reps ? { reps: r.reps } : {}), ...(r.af !== undefined ? { af: r.af } : {}), ...(pri !== undefined ? { pri } : {}) }
          : { made: em.imported ?? today, due: plusDays(today, gap), ivl: gap, ...(pri !== undefined ? { pri } : {}) };
        const body = loaded.doc.blocks.map((b) => structuredClone(b));
        for (const b of body) if ((b.kind === 'paragraph' || b.kind === 'card') && b.extracts) delete b.extracts;
        d.blocks.push({ kind: 'heading', level: 2, text: heading, read: line }, { kind: 'paragraph', text: `from: ${pm.title ?? nameOf(source)}` }, ...body);
      });
      await this.change(source, (d) => {
        for (const b of d.blocks) {
          if ((b.kind === 'paragraph' || b.kind === 'card') && b.extracts?.includes(name)) {
            const rest = b.extracts.filter((n) => n !== name);
            if (rest.length) b.extracts = rest;
            else delete b.extracts;
          }
        }
      });
      await this.fs.remove(this.abs(extract));
      for (const key of [...this.cache.keys()]) if (rekey(key, extract, extract) !== null) { this.cache.delete(key); this.emit({ kind: 'gone', path: key }); }
      await this.rewalk();
      await this.writeOrder(forget(this.order, extract));
      return { note, ...made };
    });
  }

  /**
   * Rename on disk (`from` → `to`, both vault-relative), children directory
   * and pages included, then re-key the cache. Resolves to whether pages moved.
   */
  private async relocate(from: string, to: string): Promise<boolean> {
    if (await this.taken(dirOf(to), nameOf(to))) throw new Error(`${nameOf(to)} already exists`);
    await this.fs.rename(this.abs(from), this.abs(to));
    let pages = false;
    if (isDoc(from)) {
      const kids = await this.fs.stat(this.abs(childDirOf(from)));
      if (kids?.isDir) await this.fs.rename(this.abs(childDirOf(from)), this.abs(childDirOf(to)));
      const pdf = await this.fs.stat(this.abs(pdfOf(from)));
      if (pdf && !pdf.isDir) {
        await this.fs.rename(this.abs(pdfOf(from)), this.abs(pdfOf(to)));
        pages = true;
      }
    }
    for (const [key, loaded] of [...this.cache]) {
      const next = rekey(key, from, to);
      if (next === null) continue;
      this.cache.delete(key);
      this.cache.set(next, { ...loaded, path: next });
    }
    this.moves.push({ from, to });
    this.emit({ kind: 'moved', from, to });
    return pages;
  }

  /**
   * After a document's pages moved from `oldPdf` to `newPdf` with its
   * children directory (`oldDir` → `newDir`): every document under it whose
   * `pdf` field named the old file by a path names the new one.
   */
  private async retargetPages(oldDir: string, newDir: string, oldPdf: string, newPdf: string): Promise<void> {
    if (!(await this.fs.stat(this.abs(newDir)))?.isDir) return;
    const docs: string[] = [];
    const visit = async (dir: string) => {
      for (const e of await this.fs.readDir(this.abs(dir))) {
        const rel = joinRel(dir, e.name);
        if (e.isDir) await visit(rel);
        else if (isDoc(rel)) docs.push(rel);
      }
    };
    await visit(newDir);
    for (const path of docs) {
      const named = meta((await this.read(path)).doc).pdf;
      if (named === undefined || !named.includes('/')) continue;
      const was = joinRel(oldDir, path.slice(newDir.length + 1));
      if (normRel(joinRel(dirOf(was), named)) !== oldPdf) continue;
      await this.change(path, (doc) => setField(doc, 'pdf', relFrom(dirOf(path), newPdf)));
    }
  }

  /** If `dir` is a document's children directory, point that document's `<!-- extract old -->` lines at `next`. */
  private async retargetBackrefs(dir: string, old: string, next: string): Promise<void> {
    if (dir === '') return;
    const parent = `${dir}.md`;
    if (!(await this.fs.stat(this.abs(parent)))) return;
    const cur = await this.read(parent);
    if (!cur.doc.blocks.some((b) => 'extracts' in b && b.extracts?.includes(old))) return;
    await this.change(parent, (doc) => {
      for (const b of doc.blocks) {
        if ('extracts' in b && b.extracts) b.extracts = b.extracts.map((n) => (n === old ? next : n));
      }
    });
  }

  // --- the review log -----------------------------------------------------
  //
  // `.ilmi/reviews/<yyyy-mm>.jsonl` (format/reviews.ts): appended to, never
  // rewritten, so two devices syncing the folder each add their lines; read
  // whole, every `.jsonl` there (a sync tool's conflict copy too), with
  // duplicates collapsed and lines that are not reviews skipped. The same
  // files hold what was read, a line each (a `Reading`), told apart by
  // their shape.

  /** Add reviews to their months' files, one line each. Nothing is read back. */
  appendReviews(reviews: readonly Review[]): Promise<void> {
    return this.appendLog(reviews);
  }

  /** Add reading lines (and ones taking a reading back) to their months' files. */
  appendReadings(readings: readonly ReadingLine[]): Promise<void> {
    return this.appendLog(readings);
  }

  private appendLog(reviews: readonly (Review | ReadingLine)[]): Promise<void> {
    if (!reviews.length) return Promise.resolve();
    return this.serial(async () => {
      await this.fs.mkdir(this.abs(REVIEWS_DIR));
      const byFile = new Map<string, string[]>();
      for (const r of reviews) byFile.set(reviewFile(r.at), [...(byFile.get(reviewFile(r.at)) ?? []), formatLogLine(r)]);
      for (const [rel, lines] of byFile) {
        const abs = this.abs(rel);
        const text = `${lines.join('\n')}\n`;
        if (this.fs.appendText) {
          await this.fs.appendText(abs, text);
          continue;
        }
        const was = (await this.fs.stat(abs)) ? await this.fs.readText(abs) : '';
        await this.atomicWrite(abs, was && !was.endsWith('\n') ? `${was}\n${text}` : `${was}${text}`);
      }
    });
  }

  /** Every review logged, oldest first; none when there is no log. */
  async loadReviews(): Promise<Review[]> {
    return (await this.loadLog()).reviews;
  }

  /** Every reading logged and not taken back, oldest first; none when there is no log. */
  async loadReadings(): Promise<Reading[]> {
    return (await this.loadLog()).readings;
  }

  /** The log read once: its reviews and its readings, each merged, and how many lines of either the files hold (what a store counts). */
  async loadLog(): Promise<{ reviews: Review[]; readings: Reading[]; lines: number }> {
    const dir = this.abs(REVIEWS_DIR);
    if (!(await this.fs.stat(dir))?.isDir) return { reviews: [], readings: [], lines: 0 };
    const names = (await this.fs.readDir(dir)).filter((e) => e.isFile && e.name.endsWith('.jsonl')).map((e) => e.name).sort();
    const reviews: Review[][] = [];
    const readings: ReadingLine[][] = [];
    let lines = 0;
    for (const name of names) {
      try {
        const all = parseLog(await this.fs.readText(join(dir, name)));
        lines += all.length;
        reviews.push(all.filter((x): x is Review => !isReading(x)));
        readings.push(all.filter(isReading));
      } catch {
        // a file that cannot be read is a file without reviews
      }
    }
    return { reviews: mergeReviews(reviews), readings: mergeReadings(readings), lines };
  }

  // --- state --------------------------------------------------------------

  async loadState(): Promise<VaultState> {
    const abs = this.abs(STATE_FILE);
    if (!(await this.fs.stat(abs))) return {};
    try {
      const parsed: unknown = JSON.parse(await this.fs.readText(abs));
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as VaultState) : {};
    } catch {
      return {};
    }
  }

  /** The pairs said not to be the same fact (`SAME_FILE`); none without the file or when it does not read. */
  async loadNotSame(): Promise<string[]> {
    const abs = this.abs(SAME_FILE);
    if (!(await this.fs.stat(abs))) return [];
    try {
      const parsed: unknown = JSON.parse(await this.fs.readText(abs));
      const not = parsed && typeof parsed === 'object' ? (parsed as { not?: unknown }).not : undefined;
      return Array.isArray(not) ? not.filter((k): k is string => typeof k === 'string') : [];
    } catch {
      return [];
    }
  }

  /** Write the pairs said not to be the same fact, sorted, each once. */
  async saveNotSame(keys: readonly string[]): Promise<void> {
    await this.fs.mkdir(this.abs(STATE_DIR));
    await this.atomicWrite(this.abs(SAME_FILE), `${JSON.stringify({ not: [...new Set(keys)].sort() }, null, 2)}\n`);
  }

  async saveState(patch: VaultState): Promise<VaultState> {
    const next = { ...(await this.loadState()), ...patch };
    await this.fs.mkdir(this.abs(STATE_DIR));
    await this.atomicWrite(this.abs(STATE_FILE), `${JSON.stringify(next, null, 2)}\n`);
    return next;
  }
}
