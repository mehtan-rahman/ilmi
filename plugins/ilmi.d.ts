// Generated from src/plugins/api.ts by `npm run plugins`; edit that file.
// The plugin API, version 4 (1; 2 added the scheduler slot and the cache; 3
// a settings row that does something, a picked file's bytes, the review log
// for a plugin that is not scheduling, and a cache for the device; 4 a panel
// in the inspector's place and synced files of its own; a plugin written
// for an earlier one runs as it did): what `activate(ilmi)` is handed. Types only;
// this file is copied verbatim to `plugins/ilmi.d.ts` by `npm run plugins`,
// so a plugin's TypeScript sees the same names the app does. Everything a
// plugin can do through this handle, the app does through the same
// functions. A registration returns a disposer; the runtime calls every
// disposer when the plugin is turned off, the vault closes, or its files
// change on disk.

/** The API version this file describes. A plugin's manifest names the one it was written for: this one, or one before it (each only added to the last). */
export type ApiVersion = 4;

/** `plugin.json`. */
export interface PluginManifest {
  /** Lowercase letters, digits, and hyphens; the folder name under `.ilmi/plugins/`. */
  id: string;
  name: string;
  version: string;
  /** The API version the plugin was written against: the app's, or one before it that the app still runs. */
  api: ApiVersion | 1 | 2 | 3;
  description?: string;
  author?: string;
  repo?: string;
}

/** Every registration gives one of these back. Calling it twice is harmless. */
export type Dispose = () => void;

// ── documents, as the format module sees them ───────────────────

export type NodeType = 'note' | 'source' | 'deck' | 'draft' | 'extract';
export type CardForm = 'cloze' | 'qa' | 'bidir';

export interface Heading { kind: 'heading'; level: number; text: string; setext?: true }
export interface Paragraph { kind: 'paragraph'; text: string; id?: string; extracts?: string[] }
export interface CardSchedule {
  due?: string;
  state?: 'new' | 'learning' | 'review' | 'relearning';
  stability?: number;
  difficulty?: number;
  reps?: number;
  lapses?: number;
  steps?: number;
  ivl?: number;
  last?: string;
  grade?: number;
  pri?: number;
}
export interface Card { kind: 'card'; text: string; id?: string; sched?: CardSchedule; /** A both-ways card's back-to-front schedule, its `sr r` line. */ reverse?: CardSchedule; blanks?: Record<number, CardSchedule>; extracts?: string[] }
export interface Raw { kind: 'raw'; text: string }
export type Block = Heading | Paragraph | Card | Raw;

/** A parsed file. Front-matter is opaque here; change it through `ilmi.format.setField`. */
export interface Doc {
  frontmatter?: unknown;
  blocks: Block[];
}

export interface Diagnostic { line: number; message: string }

/** A cloze's blank: its answer and its group number, when numbered. */
export interface Blank { answer: string; n: number | null; raw: string }

export type CardFields =
  | { form: 'cloze'; parts: (string | Blank)[] }
  | { form: 'qa'; front: string; back: string }
  | { form: 'bidir'; left: string; right: string };

export interface Format {
  parse(text: string): { doc: Doc; diagnostics: Diagnostic[] };
  serialize(doc: Doc): string;
  /** `cloze`, `qa`, `bidir`, or null when the text is not a card. */
  cardForm(text: string): CardForm | null;
  /** The sides of a card's text, or null when it is not one. */
  cardFields(text: string): CardFields | null;
  /** Read or set a front-matter field: `type`, `title`, `frozen`, `pri`, and the rest FORMAT.md names. `null` removes. */
  setField(doc: Doc, key: string, value: unknown): void;
  meta(doc: Doc): { type: NodeType; title?: string; frozen: boolean; pri?: number };
}

// ── the vault ────────────────────────────────────────────────────

export type VaultEvent =
  | { kind: 'tree' }
  | { kind: 'doc'; path: string }
  | { kind: 'gone'; path: string }
  | { kind: 'moved'; from: string; to: string };

export interface VaultApi {
  /** The vault directory's name. */
  name: string;
  /** Every document path, tree order, vault-relative with `/`. */
  list(): string[];
  /** A file's text. Any file inside the vault. */
  read(path: string): Promise<string>;
  /** Replace a file's text. A document goes through the format module and is normalized; other files are written as they are. */
  write(path: string, text: string): Promise<void>;
  /** A new file; `path` must not exist. The folders on the way are made. Resolves to the path as written (a document is renamed `name 2.md` when the name is taken). */
  create(path: string, text: string): Promise<string>;
  remove(path: string): Promise<void>;
  /** A new file name (no extension) for a document or folder; resolves to the new path. */
  rename(path: string, name: string): Promise<string>;
  /** Vault changes, as the app sees them. */
  watch(fn: (ev: VaultEvent) => void): Dispose;
  /** A document, parsed. A copy: change it through `update`. */
  doc(path: string): Promise<Doc>;
  /** Change a document; `fn` runs on a copy and may run again if the file moved on disk in between. */
  update(path: string, fn: (doc: Doc) => void): Promise<void>;
  /**
   * Append a card paragraph to a deck, creating the deck when it is missing
   * (`vocab.md` at the root, `words/arabic.md` in a folder). Resolves to the
   * card's block index.
   */
  addCard(deck: string, text: string, opts?: { sched?: CardSchedule }): Promise<number>;
  /** A frozen source from text in `folder` (`''` for the root); resolves to its path. */
  addSource(folder: string, spec: { title: string; text: string }): Promise<string>;
}

// ── the queue, the session, the lenses ───────────────────────────

export type ElementKind = 'card' | 'read' | 'write';

/** One element of the queue, as the app lists it. */
export interface QueueElement {
  kind: ElementKind;
  path: string;
  /** The card's block index, for a card. */
  block?: number;
  text?: string;
  /** When it is due, as an ISO instant. */
  due: string;
  pri: number;
}

export interface QueueApi {
  /** What is due today, in the order the session walks it. */
  today(): QueueElement[];
  on(event: 'change', fn: () => void): Dispose;
}

export type Grade = 1 | 2 | 3 | 4;

export interface GradeEvent { element: QueueElement; grade: Grade; card: Card | null }
export interface SessionApi {
  /** The element the session is on, or null outside a session. */
  current(): QueueElement | null;
  on(event: 'grade', fn: (ev: GradeEvent) => void): Dispose;
  on(event: 'read-on' | 'worked-on', fn: (ev: { element: QueueElement }) => void): Dispose;
}

export type LensKind = NodeType | 'folder' | 'queue' | 'session' | 'intake' | 'shelf';

export interface Lens {
  /** A vault path, or an id starting with `:` for the queue, the session, and the intake. */
  path: string;
  kind: LensKind;
}

/** Where on screen something is; a `DOMRect` fits. */
export interface Rect { top: number; left: number; bottom: number; right: number; width: number; height: number }

/** A selection in a lens: text, where it lives, where it sits, and the sentence or line around it. */
export interface Selection {
  text: string;
  /** The document's path. */
  path: string;
  /** The block index the selection ends in, when known. */
  block: number | null;
  rect: Rect;
  /** The sentence around the selection, else the line; the selection itself when nothing more is known. */
  context: string;
  /** The PDF page the selection is on, in the PDF lens. */
  page?: number;
}

export interface LensApi {
  active(): Lens | null;
  open(path: string): void;
  on(event: 'open', fn: (lens: Lens) => void): Dispose;
  on(event: 'selection', fn: (sel: Selection | null) => void): Dispose;
}

// ── what a plugin adds ───────────────────────────────────────────

export interface CommandSpec {
  /** Unique within the plugin. */
  id: string;
  /** As the palette lists it: lowercase, terse. */
  name: string;
  /** `h`, `shift+h`, `mod+shift+h`; a bare letter works when no field has focus. */
  key?: string;
  run(): void | Promise<void>;
}

export interface SelectionActionSpec {
  id: string;
  /** The verb on the cue, after `extract` and `card`. */
  name: string;
  /** A bare key, as `e` and `m` are. */
  key?: string;
  /** When given, the verb shows only where this says so. */
  when?(sel: Selection): boolean;
  run(sel: Selection): void | Promise<void>;
}

export interface BlockContext {
  path: string;
  /** The block's index among the document's blocks, when known. */
  block: number | null;
  /** The reader's surface, a deck's rows, or a session card's faces. */
  where: 'reader' | 'deck' | 'face';
}

export type BlockHook = (el: HTMLElement, ctx: BlockContext) => void;

export interface Popover {
  el: HTMLElement;
  close(): void;
}

/** The settings builder: each call adds a control under the plugin's row in tweaks, bound to a key of `data.json`. */
export interface Settings {
  text(key: string, label: string, opts?: { placeholder?: string }): void;
  toggle(key: string, label: string): void;
  choice(key: string, label: string, options: readonly string[]): void;
  /** One quiet line. */
  note(text: string): void;
  /**
   * `label`, and a button `verb` beside it that runs `run` (which may be async); the section is drawn again when
   * it has finished, so a label that says how things stand says how they stand now. Bound to no key. Since api 3.
   */
  action(label: string, verb: string, run: () => void | Promise<void>): void;
}

/** A file the user picked, read whole. */
export interface PickedFile {
  /** Its name, without the folders it was in. */
  name: string;
  bytes: Uint8Array;
}

export interface UiApi {
  /** One line in the queue's log, as the app's own notices. */
  notice(text: string): void;
  /** `el` under `rect`, styled as the palette; esc, a click outside, or `close()` ends it. One at a time. */
  popover(rect: Rect, el: HTMLElement): Popover;
  /** `el` centered over a dimmed canvas; esc, a click outside, or `close()` ends it. One at a time. */
  modal(el: HTMLElement): Popover;
  /** Controls under the plugin's row in tweaks; `build` runs each time the section draws. */
  settings(build: (s: Settings) => void): Dispose;
  /**
   * The system's file picker, for one file anywhere on the device; its bytes, or null when the user chose none.
   * `extensions` (`['bin', 'json']`, no dots) limits what can be chosen where the system can. Since api 3.
   */
  pickFile(opts?: { extensions?: readonly string[] }): Promise<PickedFile | null>;
  /**
   * A panel in the inspector's place, beside the pages: `name` is its tab at
   * the inspector's top, `mount(el)` fills `el` once, the first time the
   * panel is shown, and may return what undoes it. The element stays while
   * the plugin is on, hidden when another tab is chosen. Since api 4.
   */
  panel(spec: PanelSpec): Dispose;
  /** Show one of this plugin's panels by its id, opening the inspector where it is closed. Since api 4. */
  showPanel(id: string): void;
}

export interface PanelSpec {
  id: string;
  /** Its tab at the inspector's top: a word or two, lowercase as the app's chrome is. */
  name: string;
  mount(el: HTMLElement): void | Dispose;
}

export type StoreData = Record<string, unknown>;

export interface StoreApi {
  /** `data.json` in the plugin's folder; `{}` when there is none. */
  load(): Promise<StoreData>;
  /** Replaces the file. */
  save(data: StoreData): Promise<void>;
  /** The data as last loaded or saved, without waiting. */
  get<T = unknown>(key: string): T | undefined;
  /** When the data changes: a setting edited in tweaks, `save`, or the file on disk. */
  on(event: 'change', fn: (data: StoreData) => void): Dispose;
}

export interface NetApi {
  /** `fetch` through the app, so no page's CORS rules apply. */
  fetch(url: string, init?: RequestInit): Promise<Response>;
}

// ── a scheduler ──────────────────────────────────────────────────

/** One grade as the review log (`.ilmi/reviews/`, FORMAT.md §1) has it. */
export interface Review {
  /** When, a UTC instant to the second (`2026-10-30T08:15:02Z`). */
  at: string;
  /** The card's document when it was graded. */
  doc: string;
  /** The card's `^id`. */
  card: string;
  /** The line graded: `cN` a cloze group, `r` a both-ways card's reverse; absent, the bare line. */
  key?: string;
  /** again hard good easy. */
  g: Grade;
  /** The built in's state before the grade. */
  st: 'new' | 'learning' | 'review' | 'relearning';
  /** Whole days since the review before; 0 for a new card. */
  elapsed: number;
  /** The built in's interval before and after, in days. */
  ivl: number;
  next: number;
  /** The built in's stability and difficulty after. */
  s?: number;
  d?: number;
  /** Time on the card, in milliseconds, when known. */
  ms?: number;
  /** Where the line came from when not a session here (`anki`). */
  src?: string;
  /** On a grade given again in its session: the `at` of the line it replaced (which is not in the history). */
  over?: string;
  /**
   * What only the moment of the grade knows, each absent on a line written before it was kept (and on an imported one):
   * `tz` the device's offset from UTC then, in minutes east (60 in Paris in winter), so the local day and hour the
   * review fell in can be told; `time` the time on the card as measured, in milliseconds, only when `ms` was capped
   * below it; `form` the card's form then; `did` the document's own id then (the first twelve characters of its row's:
   * the same through a rename or a move, where `doc` is not); `n` which grade of its session it was, from 1; `ret`
   * the retention it was studied at, when not 0.9; `by` the scheduler in use, when not the built in; `step` the
   * learning step it stood on before, when it was in its steps.
   */
  tz?: number;
  time?: number;
  form?: 'cloze' | 'qa' | 'bidir';
  did?: string;
  n?: number;
  ret?: number;
  by?: string;
  step?: number;
  /** Keys of the line this app does not know, as they were. */
  extra?: Record<string, unknown>;
}

/** A card as a scheduler is handed it: one line of it, a cloze group or a direction being a line of its own. */
export interface SchedulerCard {
  /** Its document (its deck), collection-relative. */
  path: string;
  /** Its `^id`. */
  id: string;
  /** The line asked, as the review log names it (`Review.key`). `id` and `key` together name the line. */
  key?: string;
  /** Its block index in the document. */
  block: number;
  /** The retention it is studied at: `retention` where it is set over the card, 0.9 where nowhere. */
  retention: number;
  /** Its own reviews, oldest first. */
  history: readonly Review[];
  /** The built in's (FSRS) state, as the card's `sr` line holds it now. Absent where `next` is asked as of a past review. */
  fsrs?: CardSchedule;
}

export interface SchedulerContext {
  now: Date;
}

/** When a card comes back: a `Date`, an instant, or a day (`2026-12-01`). */
export interface SchedulerOutcome {
  due: Date | string;
}

/**
 * A scheduler: `recall` (the date-less kind) or `next` (the interval kind), and whatever else of the rest it has.
 * It is asked about cards that have a review and are out of their learning steps; new cards and steps are the
 * app's. The built in keeps writing its own state to every card's `sr` line under it, so a device without the
 * plugin, or a session where it threw or took over ten seconds, schedules from that with nothing lost. Every
 * function may be async; none is ever waited on by a grade.
 */
export interface SchedulerSpec {
  /** Lowercase letters, digits, and hyphens; what a collection remembers the choice by. */
  id: string;
  /** As the tweaks row lists it: lowercase, terse. */
  name: string;
  /**
   * Each card's chance of recall now, 0 to 1, in the order given; `null` for a card left to the built in. A card
   * is due when its recall is at or under `card.retention`, and the lowest recall against its target comes first.
   */
  recall?(cards: readonly SchedulerCard[], ctx: SchedulerContext): readonly (number | null)[] | Promise<readonly (number | null)[]>;
  /**
   * When a card comes back after `grade` given at `ctx.now`; `null` leaves it to the built in. Nothing of it is
   * stored: it is asked as of the card's last review (`card.history` the reviews before it, `card.fsrs` absent),
   * so every device works out the same date from the log. Not asked when `recall` is there.
   */
  next?(card: SchedulerCard, grade: Grade, ctx: SchedulerContext): SchedulerOutcome | null | Promise<SchedulerOutcome | null>;
  /** What each of the four grades would do now, for the buttons' `back in` words; without it they say nothing. */
  preview?(card: SchedulerCard, ctx: SchedulerContext): Record<Grade, SchedulerOutcome> | null | Promise<Record<Grade, SchedulerOutcome> | null>;
  /**
   * The card's chance of recall `days` from now, one for each, falling as the days go. With `recall`, what is
   * ahead (upcoming, the forecast, an exam's count) reads the day this reaches the target; without it, the built in's day.
   */
  curve?(card: SchedulerCard, days: readonly number[], ctx: SchedulerContext): readonly number[] | Promise<readonly number[]>;
  /**
   * The whole review log, oldest first (by instant, then card, line and grade: the same on every device): when
   * it is chosen or the collection opens, and when the log changes other than by a review added at its end (a sync).
   */
  prepare?(history: readonly Review[], ctx: SchedulerContext): void | Promise<void>;
  /** One review added at the log's end, after `prepare` has finished. */
  observe?(review: Review, ctx: SchedulerContext): void | Promise<void>;
}

export interface SchedulerApi {
  /** Add a scheduler to the tweaks row `scheduler`; it runs once the collection chooses it. One is in use at a time. */
  register(spec: SchedulerSpec): Dispose;
  /**
   * The whole review log as the app holds it now, in the order `prepare` is handed it, whichever scheduler is in
   * use: for a plugin that measures or shows something over the reviews without being the one that schedules.
   * Since api 3.
   */
  history(): readonly Review[];
}

/**
 * Bytes kept on this device for this collection, outside it: not synced, not exported. For what is costly to make
 * again and can be (a model's state over the log). 256 MB a plugin at most, over all its keys; a key is lowercase
 * letters, digits, `-`, `_` and `.`.
 */
export interface CacheApi extends CacheKeys {
  /**
   * The same, for the device and not for one collection: what every collection on it can share and none of them
   * made (a model's weights, loaded once). 256 MB a plugin of its own, beside each collection's. Since api 3.
   */
  device: CacheKeys;
}

export interface CacheKeys {
  /** What was kept under `key`; null when nothing was. */
  get(key: string): Promise<Uint8Array | null>;
  put(key: string, bytes: Uint8Array): Promise<void>;
  remove(key: string): Promise<void>;
}

/** The handle `activate` receives. */
export interface Ilmi {
  /** The app's version. */
  version: string;
  api: ApiVersion;
  /** The plugin's own manifest. */
  manifest: PluginManifest;
  commands: { add(spec: CommandSpec): Dispose };
  selection: { addAction(spec: SelectionActionSpec): Dispose };
  render: { onBlock(fn: BlockHook): Dispose };
  vault: VaultApi;
  queue: QueueApi;
  session: SessionApi;
  lens: LensApi;
  ui: UiApi;
  net: NetApi;
  store: StoreApi;
  /** Since api 2. */
  scheduler: SchedulerApi;
  /** Since api 2. */
  cache: CacheApi;
  /**
   * Bytes in the collection, in the plugin's own folder (`.ilmi/plugins/<id>/files/<key>`): synced to every
   * device with it, and exported with it. For what the plugin needs everywhere and the user brought once (a
   * model's weights). A key is a file name: letters, digits, `.`, `_`, `-`. Since api 4.
   */
  files: CacheKeys;
  format: Format;
  /** Runs when the plugin is turned off, the vault closes, or the plugin reloads. */
  onDeactivate(fn: () => void): Dispose;
}

/** What `main.js` exports: `module.exports.activate = (ilmi) => { … }`. */
export interface PluginModule {
  activate(ilmi: Ilmi): void | Dispose | Promise<void | Dispose>;
}
