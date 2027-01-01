import { create } from 'zustand';
import type { NodeType, PaperKind, PlaceLine, ShelfLine, WrittenMeta, ReadSchedule, Reading, Review, SectionSchedule, WriteSchedule } from '../format/index.js';
import type { QueueItem } from '../schedule/index.js';
import { NO_SIEVE, type Focus, type Sieve } from './items.js';
import type { Order, TreeNode } from '../vault/index.js';
import type { DeckView } from './deck.js';
import { emptyPanes, type Panes } from './panes.js';
import { onePane, twoPanes } from './platform.js';
import { cleanRecents, type Recent } from './recents.js';
import { NUDGE_SERVER } from './nudge.js';
import type { SyncSettings, SyncState } from './sync.js';
import type { StorageSettings } from './storage.js';
import { DEFAULT_BOOK_TYPE, cleanBookType, type BookType } from './bookType.js';

// App state that is not on disk, plus a read-only mirror of what is. The
// vault (src/app/vault.ts) is the store of record for the tree and the
// documents and keeps this in step; nothing here writes a file.

export type Theme = 'light' | 'dark' | 'eink';

/** A folder lens: its items, its cards, its numbers; a deck's lens: its cards or its numbers. */
export type LensView = 'items' | 'cards' | 'numbers';
export const THEMES: readonly Theme[] = ['light', 'dark', 'eink'];

/** The accent presets from the prototype: one hue, one chroma; gold sets its own lightness. */
export type Accent = 'gold' | 'ink' | 'blue' | 'red' | 'sage' | 'graphite';
export interface AccentPreset { label: string; h: number; c: number; light: number; dark: number }

/**
 * An accent of one's own as the presets are given: the hue and chroma of
 * `#rrggbb` in OKLCH, and a lightness for each theme near the colour's own
 * but held where the accent stays readable (on paper, and on the dark).
 */
export function accentOf(hex: string): { h: number; c: number; light: number; dark: number } {
  const n = parseInt(hex.slice(1), 16);
  const lin = (v: number) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
  const r = lin((n >> 16) & 255), g = lin((n >> 8) & 255), b = lin(n & 255);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const c = Math.hypot(A, B);
  const h = c < 1e-4 ? 0 : ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360;
  const hold = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  const round = (v: number, p: number) => Math.round(v * p) / p;
  return { h: round(h, 10), c: round(Math.min(c, 0.2), 1000), light: round(hold(L, 0.42, 0.66), 100), dark: round(hold(L + 0.12, 0.7, 0.84), 100) };
}
export const ACCENTS: Record<Accent, AccentPreset> = {
  gold: { label: 'gold', h: 86, c: 0.135, light: 0.62, dark: 0.8 },
  ink: { label: 'ink', h: 256, c: 0.085, light: 0.52, dark: 0.74 },
  blue: { label: 'pen blue', h: 248, c: 0.115, light: 0.52, dark: 0.74 },
  red: { label: 'proof red', h: 25, c: 0.15, light: 0.52, dark: 0.74 },
  sage: { label: 'sage', h: 150, c: 0.06, light: 0.52, dark: 0.74 },
  graphite: { label: 'graphite', h: 256, c: 0, light: 0.52, dark: 0.74 },
};

/** What the tweaks panel sets. Kept outside the vault, in the webview's storage. */
export interface Tweaks {
  theme: Theme;
  accent: Accent;
  density: number;
  /** The page's text size as a factor of 18px (⌘= ⌘− ⌘0). */
  zoom: number;
  /** Reopen the last vault on start, without a click. */
  reopen: boolean;
  /** Download a clipped page's images into the document's folder. */
  clipImages: boolean;
  /** Draw images the text names by an absolute address; off, their alt stands in. */
  remoteImages: boolean;
  /** The queue row names its document by its title; off, by its path. */
  queueTitles: boolean;
  /** Postpone the backlog (reading and writing due before today, below the fold) when the day starts. Off by default. */
  backlog: boolean;
  /** A queue focus (recall, read, write) keeps to the day's budget: only what is above the fold of that kind. Off by default: a focus walks everything due of its kind. */
  focusBudget: boolean;
  /** A card never tested comes up answered first, to learn, and is tested at the session's end. On by default. */
  learnNew: boolean;
  /** A tap under the finger for a session's reveal, grades and the like (`haptics.ts`). On by default; shown only where the device can. */
  haptics: boolean;
  /** The deck a word looked up is put in (`lookup.ts`). */
  vocabDeck: string;
  /** Every word looked up is made a card at once. Off by default. */
  vocabAuto: boolean;
  /** An accent of one's own (`#rrggbb`), over the presets; null, and the preset in `accent` is used. */
  accentHex: string | null;
  /** How books in EPUB are set (milestone 100): one setting for every book of a script. */
  bookType: BookType;
}
export const DENSITY_MIN = 0.6;
export const DENSITY_MAX = 1.6;
export const ZOOM_MIN = 0.7;
export const ZOOM_MAX = 1.8;
export const ZOOM_STEP = 0.1;
const TWEAKS_KEY = 'ilmi.tweaks';
const DEFAULT_TWEAKS: Tweaks = { accentHex: null, theme: 'light', accent: 'gold', density: 1, zoom: 1, reopen: true, clipImages: true, remoteImages: true, queueTitles: false, backlog: false, focusBudget: false, learnNew: true, haptics: true, vocabDeck: 'vocab.md', vocabAuto: false, bookType: DEFAULT_BOOK_TYPE };

function loadTweaks(): Tweaks {
  try {
    const raw = globalThis.localStorage?.getItem(TWEAKS_KEY);
    if (!raw) return DEFAULT_TWEAKS;
    const t = JSON.parse(raw) as Partial<Tweaks>;
    return {
      theme: THEMES.includes(t.theme as Theme) ? (t.theme as Theme) : DEFAULT_TWEAKS.theme,
      accent: t.accent !== undefined && t.accent in ACCENTS ? t.accent : DEFAULT_TWEAKS.accent,
      density: typeof t.density === 'number' && t.density >= DENSITY_MIN && t.density <= DENSITY_MAX ? t.density : DEFAULT_TWEAKS.density,
      zoom: typeof t.zoom === 'number' && t.zoom >= ZOOM_MIN && t.zoom <= ZOOM_MAX ? t.zoom : DEFAULT_TWEAKS.zoom,
      reopen: typeof t.reopen === 'boolean' ? t.reopen : DEFAULT_TWEAKS.reopen,
      clipImages: typeof t.clipImages === 'boolean' ? t.clipImages : DEFAULT_TWEAKS.clipImages,
      remoteImages: typeof t.remoteImages === 'boolean' ? t.remoteImages : DEFAULT_TWEAKS.remoteImages,
      queueTitles: typeof t.queueTitles === 'boolean' ? t.queueTitles : DEFAULT_TWEAKS.queueTitles,
      backlog: typeof t.backlog === 'boolean' ? t.backlog : DEFAULT_TWEAKS.backlog,
      focusBudget: typeof t.focusBudget === 'boolean' ? t.focusBudget : DEFAULT_TWEAKS.focusBudget,
      learnNew: typeof t.learnNew === 'boolean' ? t.learnNew : DEFAULT_TWEAKS.learnNew,
      haptics: typeof t.haptics === 'boolean' ? t.haptics : DEFAULT_TWEAKS.haptics,
      vocabDeck: typeof t.vocabDeck === 'string' && t.vocabDeck ? t.vocabDeck : DEFAULT_TWEAKS.vocabDeck,
      vocabAuto: typeof t.vocabAuto === 'boolean' ? t.vocabAuto : DEFAULT_TWEAKS.vocabAuto,
      bookType: cleanBookType(t.bookType),
      accentHex: typeof t.accentHex === 'string' && /^#[0-9a-f]{6}$/i.test(t.accentHex) ? t.accentHex.toLowerCase() : null,
    };
  } catch {
    return DEFAULT_TWEAKS;
  }
}

function saveTweaks(t: Tweaks): void {
  try {
    globalThis.localStorage?.setItem(TWEAKS_KEY, JSON.stringify(t));
  } catch { /* private window, or no storage: the session keeps them */ }
}

// The vaults opened before, the same way: outside any vault, in the webview's storage.
const RECENTS_KEY = 'ilmi.recents';

function loadRecents(): Recent[] {
  try {
    const raw = globalThis.localStorage?.getItem(RECENTS_KEY);
    return raw ? cleanRecents(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

function saveRecents(list: Recent[]): void {
  try {
    globalThis.localStorage?.setItem(RECENTS_KEY, JSON.stringify(list));
  } catch { /* as the tweaks: the session keeps them */ }
}

/** What the sidebar and the lenses need to know about a document without opening it. */
export interface DocInfo {
  type: NodeType;
  title?: string;
  frozen: boolean;
  /** Card blocks, and how many of them have something due. */
  cards: number;
  due: number;
  /** Sections that come back (FORMAT.md §6.5) due now; absent for none. */
  sections?: number;
  read?: ReadSchedule;
  write?: WriteSchedule;
  /** The `pri` field; absent means the default. */
  pri?: number;
  /**
   * Vault-relative path of the document's pages, when it opens as them: a
   * PDF beside it (or one it names, when that PDF is not a document of its
   * own), or, for a PDF on its own, itself (milestone 70).
   */
  pdf?: string;
  /** A note attached to a PDF on its own (its `pdf` field names one): that PDF's path. The note opens as itself and is the PDF's notes. */
  of?: string;
  /** A PDF on its own: the note that is its notes (the first in path order naming it), when one does. */
  note?: string;
  /** A PDF on its own: every note that names it, in path order (milestone 81); absent for none. */
  notes?: string[];
  /** `tabs: true`: its children are tabs in a rail beside its page (`tabs.ts`). */
  tabs?: true;
  /** `notes: none` (a PDF on its own: in `reading.json`): its pages want no notes, so its bar offers no `create notes` nor `+` (2026-11-22). */
  noNotes?: true;
  /** It is a book on the shelf, and where (milestone 98); who wrote it. */
  shelf?: ShelfLine;
  author?: string;
  /** How far a book in EPUB is read (milestone 99). */
  place?: PlaceLine;
  /** The `pages` field: which pages of its PDF it is (a chapter of a book that landed as a notebook). */
  pages?: { first: number; last: number };
  /** A written notebook (milestone 82): its id, paper and sheets. Its `pdf` is its own path: it opens as its pages. */
  written?: WrittenMeta;
}

export interface Sidebar {
  width: number;
  hidden: boolean;
}

export interface Inspector {
  width: number;
  open: boolean;
  /** A plugin's panel shown in the inspector's place (`<plugin>:<id>`, `ilmi.ui.panel`); absent, the inspector. */
  panel?: string | undefined;
}

/** A card selected in a reader or a deck, for the inspector's card editor. */
export interface SelectedCard {
  path: string;
  /** Child index in the document's blocks. */
  index: number;
}

/**
 * A card to land on once its document is showing: opened from the palette
 * or a query. The lens for `path` selects it, scrolls to it, and clears
 * this. Transient; never saved.
 */
export interface Reveal {
  path: string;
  /** The block index when it was named; `id` finds the card if that has moved. */
  index: number;
  id?: string;
  /** A section's heading, not a card (a section opened from the queue): its text finds it if it has moved. */
  heading?: string;
  /** The caret in a fresh line after it (a heading: after its section) instead of on it, to write there: a passage just boxed, a clip. */
  write?: true;
  /** A block of any kind, found by the search index: landed on where it is. */
  block?: true;
}

/** A book's note asked to show a section on the pages (`path` the pages'): its boxes lit and scrolled to, flashed (`seq` changes each time). Transient. */
export interface BookFocus {
  path: string;
  text: string;
  seq: number;
}

/**
 * The heading the caret is under in a reader, for the inspector's section
 * part, the palette and the heading's menu: the page, the heading's place
 * among the page's headings (the outline's count, empty ones left out), and
 * its text. Transient; never saved.
 */
export interface CaretHeading {
  path: string;
  nth: number;
  text: string;
  /** Its section's line as the page holds it now, when it has one. */
  read?: SectionSchedule;
}

export const INSP_MIN = 220;
export const INSP_MAX = 520;
export const INSP_DEFAULT = 280;

/** The kinds of element a session walks. */
export type El = 'card' | 'read' | 'write' | 'section';

/** A review session: the elements, in order, and a number that changes each time one starts. */
export interface Session {
  seq: number;
  items: QueueItem[];
  /** Studying one deck (`study`): the lens it came from and its title; the header names it and the end goes back to it. */
  deck?: { id: string; title: string };
  /** The element it is on: kept here, not in the lens, so its tab left and come back to goes on from where it was. */
  at?: number;
  /** What was done to each element so far (`Session.tsx`): kept with the session for the same reason. */
  marks?: SessionMarks;
  /** Studied ahead of the schedule (a cram): a card graded into its steps is not asked again in it. */
  cram?: boolean;
  /** Reps (`practice.ts`): every card asked as a test until it is got right twice; its answers are reviews only under a scheduler without dates. */
  practice?: boolean;
  /** Kept to the day's minutes (`dayTime.ts`): what was left of them when it began, and the time spent on its elements since (each as the log counts it). */
  timed?: { left: number; spent: number };
  /** The minutes ran out: the session waits at `done for today` until `keep going`. */
  stopped?: boolean;
}

/**
 * A session's record of itself, by `seq:index`: grades given, cards learnt, what was done to a topic. Held by reference, changed in place.
 * `returns`: a card graded into its learning steps (due later today) is asked again, appended to the walk (in practice put back among the rest): by the asking
 * graded, the index of the element that asks it again. `dropped`: the indexes of those not to be asked after all (the grade
 * that brought one back was given again, and moved its card out of today); the walk steps over them and does not count them.
 */
export interface SessionMarks {
  given: Map<string, unknown>;
  learnt: Map<string, string>;
  acted: Map<string, { action: string; word: string }>;
  returns: Map<string, number>;
  dropped: Set<number>;
}

export const SIDE_MIN = 160;
export const SIDE_MAX = 440;
export const SIDE_DEFAULT = 232;

/** A notice over the canvas. `seq` tells one from the next; `undo` says one is held for it (`src/app/land.ts`). */
export interface Notice {
  seq: number;
  line: string;
  /** The document `open` opens, or null for none. */
  open: string | null;
  undo: boolean;
}

export interface AppState {
  theme: Theme;
  accent: Accent;
  density: number; // --rho: 1 regular, <1 compact, >1 airy
  /** The page's text size, `--zoom`: 1 is 18px. A tweak, kept with the others. */
  zoom: number;
  /** Reopen the last vault on start. A tweak, kept with the others. */
  reopen: boolean;
  /** Download a clipped page's images. A tweak, kept with the others. */
  clipImages: boolean;
  /** Show images from the web in the reader. A tweak, kept with the others. */
  remoteImages: boolean;
  /** The queue row shows the document's title rather than its path. A tweak, kept with the others. */
  queueTitles: boolean;
  /** Postpone the backlog when the day starts (`vault.ts`'s `dayStarted`). A tweak, kept with the others, off by default. */
  backlog: boolean;
  /** A queue focus (recall, read, write) keeps to the day's budget: only what is above the fold of that kind. Off by default: a focus walks everything due of its kind. */
  focusBudget: boolean;
  /** A card never tested comes up answered first, to learn (`Session.tsx`). A tweak, kept with the others, on by default. */
  learnNew: boolean;
  /** A tap under the finger for what a session does (`haptics.ts`). A tweak, kept with the others, on by default. */
  haptics: boolean;
  /** Tweaks, kept with the others: where a word looked up goes, and whether it goes by itself. */
  vocabDeck: string;
  vocabAuto: boolean;
  /** An accent of one's own (`#rrggbb`), over the presets; null, and the preset is used. A tweak, kept with the others. */
  bookType: BookType;
  accentHex: string | null;
  /** Whether this device can make one (an iPhone): asked of the native side once at launch. */
  canHaptics: boolean;
  /** The collections there are, the last opened first (the welcome's rows, Open Recent); in the webview's storage. */
  recents: Recent[];
  /** Collections that did not open when last tried. */
  gone: string[];
  /** False until the start decision is made, so the welcome does not flash before a vault reopens itself. */
  started: boolean;
  /** On an iPad (`platform.ts`): the welcome is `connect` and the clones, the shell one pane. Set once at launch. */
  mobile: boolean;
  /** The shell is a phone's (milestone 56, `platform.ts`): set by App from the window. */
  phone: boolean;
  /** The quick card's composer, open on the deck it will land in (`quick.ts`). */
  quickCard: { deck: string } | null;
  /** The deck the last quick card went to, on this device. */
  lastDeck: string | null;
  /** The sidebar drawn as a sheet over the page (an iPad in portrait), open. Not saved. */
  sideSheet: boolean;
  /** A book in epub has the whole screen: its words alone. */
  full: boolean;
  /** A new collection is being named, on the welcome. */
  namingVault: boolean;
  /** Absolute path of the open vault, or null before one is picked. */
  vault: string | null;
  /** Vault-relative document paths, tree order. */
  files: string[];
  tree: TreeNode[];
  docs: Record<string, DocInfo>;
  /** Open folders (and documents with children) in the sidebar, by path; `''` is the root. */
  open: Record<string, true>;
  sidebar: Sidebar;
  inspector: Inspector;
  /** The inspector asked for (⌘⇧I, the toggle) while the window has no room for it: shown anyway (`layout.ts`). Not saved. */
  inspForced: boolean;
  /** The inspector asked for over a book, which opens without it (milestone 70); closed again when a book next opens. Not saved. */
  bookInsp: boolean;
  panes: Panes;
  /** The tabs closed in this run of the open collection, the last closed last: ⌘⇧T opens them again. Not saved. */
  closedTabs: string[];
  paletteOpen: boolean;
  /** The palette is choosing a note to move this section to (milestone 50); null otherwise. */
  sectionMove: CaretHeading | null;
  /**
   * The palette is choosing the note for a PDF on its own (milestone 70): a
   * note that is there, or a new one, named as typed, in a folder picked
   * next (`place`, the name chosen). `book.ts` holds who asked. With `kind`
   * `written` (milestone 82) what is made is a written notebook for the PDF:
   * nothing that is there is offered, only the name and then the folder.
   * Null otherwise.
   */
  noteAttach: { pdf: string; step: 'pick' | 'place'; name?: string; kind?: 'written' } | null;
  tweaksOpen: boolean;
  /** A context menu is open (`popMenu.ts` sets it): the keys are its own, and the canvas counts its panes as covered. Not saved. */
  menuOpen: boolean;
  selectedCard: SelectedCard | null;
  /** Where each document's card view stands (`:cards/` tabs): the card's block, and its id when it has one. Not saved. */
  cardAt: Record<string, { block: number; id?: string }>;
  reveal: Reveal | null;
  /** How much of a collection from before the search index has been read into it: 1 is all of it. */
  searchShare: number;
  /** Moves when a page of ink changes (milestone 58): a reader showing its picture reads it again. */
  inkRev: number;
  caretHeading: CaretHeading | null;
  /** The sections whose boxes are drawn inline in a book's notes (`show boxes here`), by document, by heading text. Not saved. */
  inlineBoxes: Record<string, string[]>;
  bookFocus: BookFocus | null;
  /** Where the intake places its next source: the folder it was opened from. */
  intakeDir: string;
  /** The open collection has said what it holds (`docs` is published): until then a document with no info is one not known yet, not one that has gone. Not saved. */
  docsKnown: boolean;
  /** Every element over the vault, sorted, as of `queueAt`; the saved queries filter it. */
  queue: QueueItem[];
  queueAt: Date;
  /** How many elements the day holds; the day's queue folds there. 0 is no fold. Per vault, in `.ilmi/state.json`. */
  /** Minutes a day for the queue (`dayTime.ts`); 0, no limit. */
  minutes: number;
  /** What the day is measured in, and the items a day when it is items (0, no limit). */
  dayBy: import('./dayTime.js').DayBy;
  items: number;
  /** Where an `ilmi://new` link lands a clipping when it names no folder; `''` is the root. Per vault, in `.ilmi/state.json`. */
  clipDir: string;
  /** The last few things done in a session, newest first. */
  log: string[];
  /** The one notice over the canvas: what just landed, with `undo` and `open`; null when there is none. */
  notice: Notice | null;
  /** The row an OS file drag is over (a tree or folder-lens row, by path), lit as a drop target; null when none. */
  fileOver: string | null;
  /** Dropped or picked files that need a choice, waiting on the intake, oldest first. */
  intakeFiles: string[];
  /** The order chosen for each directory (`.ilmi/order.json`, `vault/order.ts`); the tree and the folder lens list by it. */
  order: Order;
  /** Notebooks (documents with `tabs: true`) whose tab rail is folded to a strip, by path. Per vault, in `.ilmi/state.json`. */
  railFolded: Record<string, true>;
  /** The tab rail's width in px, one for every notebook (`tabs.ts`'s `clampRail`). Per vault, in `.ilmi/state.json`. */
  railWidth: number;
  /** A tab just made from outside the rail (a notebook's `new tab`): the rail that shows it begins its rename, once. Not kept. */
  railRename: string | null;
  /** The deck browser's chips and sort, per lens id (`.ilmi/state.json`'s `decks`). */
  deckViews: Record<string, DeckView>;
  /** The headings folded in the reader, by document path: the keys `fold.ts` gives them. Per vault, in `.ilmi/state.json`'s `folds`. */
  folds: Record<string, string[]>;
  /** Every review logged (`.ilmi/reviews/`), oldest first, for the numbers. Empty without a log. */
  reviews: Review[];
  /** Everything read that was logged (the same files, a reading's lines), oldest first, for the numbers' reading layer. Empty until something is. */
  readings: Reading[];
  /** What the numbers' year of days is of: the cards' reviews, or what was read. Not remembered past the session. */
  numbersLayer: 'cards' | 'reading';
  /** Pairs of cards said not to be the same fact (`.ilmi/same.json`, `same.ts`'s `pairKey`): never listed again. */
  notSame: string[];
  /** What a folder's or a deck's lens shows: its items, its cards, or its numbers. Not remembered. */
  lensViews: Record<string, LensView>;
  /** The queue shown for one exam only (`examKey`); null, everything. Not remembered. */
  examFilter: string | null;
  /** The day's queue narrowed to one thing to do (`items.ts`'s `Focus`): this device's, kept in `.ilmi/state.json`. */
  queueFocus: Focus;
  /** The day's queue sieved by deck and tag (`items.ts`'s `Sieve`): this device's, kept in `.ilmi/state.json`. */
  queueSieve: Sieve;
  /** Each book's zoom, by its id, where it is not fit (1): this device's, kept with the collection's view state. */
  bookZooms: Record<string, number>;
  /** The shelf as it is looked at (`Shelf.tsx`): the book picked, the tag it is narrowed to, what is looked for. Not remembered. */
  shelfView: { sel: string | null; tag: string | null; find: string };
  /** On a phone: the picked book's details are up, over the shelf. */
  shelfSheet: boolean;
  /** Sync by git (`sync.ts`): where the open vault stands with its remote. */
  sync: SyncState;
  /** The open vault's remote and token, kept with the tweaks (`sync.ts`); empty when none. */
  syncSettings: SyncSettings;
  /** The folder the open collection is mirrored to (`keep.ts`); empty, none. */
  mirror: string;
  /** The storage the open collection syncs through and what this device keeps of its files (`storage.ts`, milestone 63). */
  storage: StorageSettings;
  /** The files of the open collection whose bytes are not on this device, by path: a book's row says so. */
  away: string[];
  session: Session | null;
  /** What the session is on now, for its tab and the inspector. */
  sessionEl: { kind: El; label: string; item: QueueItem } | null;
  setTheme(theme: Theme): void;
  cycleTheme(): void;
  setAccent(accent: Accent): void;
  /** An accent of one's own, over the presets; a preset chosen afterwards puts it away. */
  setAccentHex(hex: string): void;
  setDensity(rho: number): void;
  setZoom(zoom: number): void;
  setReopen(on: boolean): void;
  setClipImages(on: boolean): void;
  setRemoteImages(on: boolean): void;
  setQueueTitles(on: boolean): void;
  setBacklog(on: boolean): void;
  setFocusBudget(on: boolean): void;
  setLearnNew(on: boolean): void;
  setHaptics(on: boolean): void;
  setVocabDeck(path: string): void;
  setVocabAuto(on: boolean): void;
  setBookType(t: BookType): void;
  /** Replace the recents list; it is saved as the tweaks are. */
  setRecents(list: Recent[]): void;
  setPanes(next: Panes | ((cur: Panes) => Panes)): void;
}

const tweaks = loadTweaks();

/**
 * The theme on the page at once, not only from App's effect: a covered
 * WebKit window throttles the timers React's effects wait on, and the page
 * kept the theme before last for a while (41's window run 3).
 */
function showTheme(theme: Theme): void {
  if (typeof document !== 'undefined') document.documentElement.setAttribute('data-theme', theme);
}

export const useApp = create<AppState>((set, get) => ({
  theme: tweaks.theme,
  accent: tweaks.accent,
  density: tweaks.density,
  zoom: tweaks.zoom,
  reopen: tweaks.reopen,
  clipImages: tweaks.clipImages,
  remoteImages: tweaks.remoteImages,
  queueTitles: tweaks.queueTitles,
  backlog: tweaks.backlog,
  focusBudget: tweaks.focusBudget,
  learnNew: tweaks.learnNew,
  haptics: tweaks.haptics,
  vocabDeck: tweaks.vocabDeck,
  vocabAuto: tweaks.vocabAuto,
  bookType: tweaks.bookType,
  accentHex: tweaks.accentHex,
  canHaptics: false,
  recents: loadRecents(),
  gone: [],
  started: false,
  mobile: false,
  phone: false,
  quickCard: null,
  lastDeck: null,
  sideSheet: false,
  full: false,
  namingVault: false,
  vault: null,
  files: [],
  tree: [],
  docs: {},
  open: { '': true },
  sidebar: { width: SIDE_DEFAULT, hidden: false },
  inspector: { width: INSP_DEFAULT, open: true },
  inspForced: false,
  bookInsp: false,
  panes: emptyPanes(),
  closedTabs: [],
  paletteOpen: false,
  shelfView: { sel: null, tag: null, find: '' },
  shelfSheet: false,
  sectionMove: null,
  noteAttach: null,
  tweaksOpen: false,
  menuOpen: false,
  selectedCard: null,
  cardAt: {},
  reveal: null,
  searchShare: 1,
  inkRev: 0,
  caretHeading: null,
  inlineBoxes: {},
  bookFocus: null,
  intakeDir: '',
  queue: [],
  queueAt: new Date(0),
  minutes: 0,
  dayBy: 'time',
  items: 0,
  clipDir: '',
  log: [],
  notice: null,
  fileOver: null,
  intakeFiles: [],
  order: {},
  railFolded: {},
  railWidth: 200,
  railRename: null,
  deckViews: {},
  folds: {},
  reviews: [],
  readings: [],
  numbersLayer: 'cards',
  examFilter: null,
  queueFocus: 'all',
  queueSieve: NO_SIEVE,
  bookZooms: {},
  notSame: [],
  lensViews: {},
  sync: { on: false, repo: false, busy: null, offline: false, toPush: 0, conflicts: [], at: null },
  syncSettings: { url: '', token: '', server: NUDGE_SERVER },
  mirror: '',
  storage: { on: false, kind: 'folder', folder: '', endpoint: '', bucket: '', key: '', secret: '', address: '', user: '', password: '', appKey: '', clientId: '', clientSecret: '', place: '', account: '', dev: '', keep: null },
  away: [],
  // (true until a collection is being opened: with none open there is nothing still to be said)
  docsKnown: true,
  session: null,
  sessionEl: null,
  setTheme: (theme) => { set({ theme }); showTheme(theme); persist(get()); },
  cycleTheme: () => {
    const i = THEMES.indexOf(get().theme);
    const theme = THEMES[(i + 1) % THEMES.length] ?? 'light';
    set({ theme });
    showTheme(theme);
    persist(get());
  },
  setAccent: (accent) => { set({ accent, accentHex: null }); persist(get()); },
  setAccentHex: (accentHex) => { set({ accentHex }); persist(get()); },
  setDensity: (density) => { set({ density: Math.min(DENSITY_MAX, Math.max(DENSITY_MIN, density)) }); persist(get()); },
  setZoom: (zoom) => { set({ zoom: Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom)) * 100) / 100 }); persist(get()); },
  setReopen: (reopen) => { set({ reopen }); persist(get()); },
  setClipImages: (clipImages) => { set({ clipImages }); persist(get()); },
  setRemoteImages: (remoteImages) => { set({ remoteImages }); persist(get()); },
  setQueueTitles: (queueTitles) => { set({ queueTitles }); persist(get()); },
  setBacklog: (backlog) => { set({ backlog }); persist(get()); },
  setFocusBudget: (focusBudget) => { set({ focusBudget }); persist(get()); },
  setLearnNew: (learnNew) => { set({ learnNew }); persist(get()); },
  setVocabDeck: (vocabDeck) => { set({ vocabDeck }); persist(get()); },
  setVocabAuto: (vocabAuto) => { set({ vocabAuto }); persist(get()); },
  setHaptics: (haptics) => { set({ haptics }); persist(get()); },
  setBookType: (bookType) => { set({ bookType }); persist(get()); },
  setRecents: (recents) => { set({ recents }); saveRecents(recents); },
  setPanes: (next) => set({ panes: typeof next === 'function' ? next(get().panes) : next }),
}));

// a phone shows one pane: whatever asks for a second is folded back into the first. An iPad holds two, for any two
// documents (side by side on its side, one above the other upright): a third is folded into the second
useApp.subscribe((s) => {
  if (!s.mobile || s.panes.panes.length <= 1) return;
  const panes = s.phone ? onePane(s.panes) : twoPanes(s.panes);
  if (panes !== s.panes) useApp.setState({ panes });
});

const persist = (s: AppState) => saveTweaks({ accentHex: s.accentHex, theme: s.theme, accent: s.accent, density: s.density, zoom: s.zoom, reopen: s.reopen, clipImages: s.clipImages, remoteImages: s.remoteImages, queueTitles: s.queueTitles, backlog: s.backlog, focusBudget: s.focusBudget, learnNew: s.learnNew, haptics: s.haptics, vocabDeck: s.vocabDeck, vocabAuto: s.vocabAuto, bookType: s.bookType });

declare global {
  interface Window {
    ilmi: {
      theme(name?: Theme): Theme;
      cycleTheme(): Theme;
      density(rho?: number): number;
    };
  }
}

// `ilmi.theme('dark')` from the devtools console; the tweaks panel (⌘,) is
// the same knobs with a face.
export function exposeConsole(): void {
  window.ilmi = {
    theme(name) {
      if (name !== undefined) {
        if (!THEMES.includes(name)) throw new Error(`theme: one of ${THEMES.join(', ')}`);
        useApp.getState().setTheme(name);
      }
      return useApp.getState().theme;
    },
    cycleTheme() {
      useApp.getState().cycleTheme();
      return useApp.getState().theme;
    },
    density(rho) {
      if (rho !== undefined) useApp.getState().setDensity(rho);
      return useApp.getState().density;
    },
  };
}
