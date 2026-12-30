// Front-matter: known fields are typed, everything else is a verbatim line.
// FORMAT.md §3.

import {
  parseAttrs, formatAttrs, formatNumber, parseDay, parseWhen, parseBool, parseInt_, parseNumber, readAttrs, writeAttrs,
  specWhen, specInt, specIntMin, specIntRange, specNumMin, specBool, specEnum, type AttrSpec, type Warn,
} from './attrs.js';
import {
  FIELD_KEYS, MARGIN_LINES, PAPERS, PAPER_INSET_RANGE, PAPER_MARGIN_RANGE, PAPER_RULE_RANGE, PAPER_TOP_RANGE, isField, type CardForm, type Diagnostic, type Doc, type Field, type FieldKey, type FmEntry,
  type Exam, type Frontmatter, type LeechAction, type MarginLine, type NodeType, type PageRange, type PaperKind, type PlaceLine, type Plank, type ReadSchedule, type SectionSchedule, type ShelfLine, type SpineType,
  type WriteSchedule,
} from './model.js';
import { parseTags } from './parse.js';
import { frac3, normalizeBoxes } from './boxes.js';
import { formatPlace, parsePlace, type Place } from './place.js';

const NODE_TYPES: readonly NodeType[] = ['note', 'source', 'deck', 'draft', 'extract'];
const CARD_FORMS: readonly CardForm[] = ['cloze', 'qa', 'bidir'];
const LEECH_ACTIONS: readonly LeechAction[] = ['suspend', 'tag'];

/** Study options (§3): the range each takes. Retention is FSRS's request retention. */
export const RETENTION_MIN = 0.7;
export const RETENTION_MAX = 0.99;

/** `retention` as a number in range, or null. */
export function parseRetention(v: string): number | null {
  const n = parseNumber(v);
  return n !== null && n >= RETENTION_MIN && n <= RETENTION_MAX ? n : null;
}

/** A count option (`new-per-day` ≥ 0, `reviews-per-day` and `leech` ≥ 1), or null. */
export function parseCount(v: string, min: number): number | null {
  const n = parseInt_(v);
  return n !== null && n >= min && n <= 9999 ? n : null;
}

/** Priority: 0–100, lower first. The `pri` field, the fallback on a `read` / `write` line, and a card's override. */
export const PRI_MIN = 0;
export const PRI_MAX = 100;
export const PRI_DEFAULT = 50;

/** Growth: the factor an interval grows by on each pass. Written only when it is not the loop's default. */
export const AF_MIN = 1.1;
export const READ_AF = 1.6;
export const WRITE_AF = 1.5;

export const READ_SPECS: AttrSpec<ReadSchedule>[] = [
  specWhen('due', 'due'), specInt('ivl', 'ivl'), specInt('reps', 'reps'), specInt('pos', 'pos'), { key: 'y', prop: 'y', parse: (v) => { const n = parseNumber(v); return n !== null && n >= 0 && n <= 1 ? n : null; }, format: (x) => frac3(x as number) }, specIntMin('page', 'page', 1), specNumMin('af', 'af', AF_MIN), specIntRange('pri', 'pri', PRI_MIN, PRI_MAX),
];
/**
 * The heading's `<!-- read … -->` line (FORMAT.md §6.5): `made`, then the
 * reading line's own, then `boxes`, the passage's rectangles on the pages
 * (`page:x:y:w:h`, `,` between; written to three decimals, kept as written
 * when not in that grammar, with a diagnostic from the parser).
 */
export const SECTION_SPECS: AttrSpec<SectionSchedule>[] = [
  { key: 'made', prop: 'made', parse: parseDay, format: (x) => String(x) },
  specWhen('due', 'due'), specInt('ivl', 'ivl'), specInt('reps', 'reps'), specNumMin('af', 'af', AF_MIN), specIntRange('pri', 'pri', PRI_MIN, PRI_MAX),
  { key: 'boxes', prop: 'boxes', parse: normalizeBoxes, format: (x) => String(x) },
];
export const WRITE_SPECS: AttrSpec<WriteSchedule>[] = [
  specWhen('due', 'due'), specInt('ivl', 'ivl'), specInt('reps', 'reps'), specNumMin('af', 'af', AF_MIN), specIntRange('pri', 'pri', PRI_MIN, PRI_MAX), specBool('done', 'done'),
];

export const PLACE_SPECS: AttrSpec<PlaceLine>[] = [
  { key: 'at', prop: 'at', parse: parsePlace, format: (x) => formatPlace(x as Place) }, specIntRange('pct', 'pct', 0, 100),
];

/** The shelf's planks, in the order they stand (milestone 98). */
export const PLANKS: readonly Plank[] = ['reading', 'unread', 'finished', 'reference'];
export const SPINE_TYPES: readonly SpineType[] = ['serif', 'didone', 'sans', 'mono'];
const matching = (re: RegExp) => (v: string): string | null => (re.test(v) ? v : null);
const specText = (key: keyof ShelfLine & string, re: RegExp): AttrSpec<ShelfLine> => ({ key, prop: key, parse: matching(re), format: (x) => String(x) });
export const SHELF_SPECS: AttrSpec<ShelfLine>[] = [
  specEnum('on', 'on', PLANKS),
  { key: 'since', prop: 'since', parse: parseDay, format: (x) => String(x) },
  { key: 'tags', prop: 'tags', parse: (v) => { const t = parseTags(v); return t.length ? t : null; }, format: (x) => (x as string[]).join(',') },
  specIntRange('pages', 'pages', 1, 99_999),
  specText('cover', /^[0-9a-f]{64}$/), specText('spine', /^[0-9a-f]{64}$/), specText('cloth', /^#[0-9a-f]{6}$/), specText('ink', /^#[0-9a-f]{6}$/),
  specEnum('type', 'type', SPINE_TYPES),
];

/** `pri` as a number in range, or null. */
export function parsePri(v: string): number | null {
  const n = parseInt_(v);
  return n !== null && n >= PRI_MIN && n <= PRI_MAX ? n : null;
}

/** `af` as a number at or above `AF_MIN`, or null. */
export function parseAf(v: string): number | null {
  const n = parseNumber(v);
  return n !== null && n >= AF_MIN ? n : null;
}

/** The schedule without an `af` that only says the default. In place when `into` is given, else a copy. */
function withoutDefaultAf<T extends ReadSchedule | WriteSchedule>(s: T, def: number): T {
  if (s.af !== def) return s;
  const { af: _, ...rest } = s;
  return rest as T;
}

const FIELD_LINE = /^([A-Za-z0-9_-]+):(?:[ \t]+(.*))?$/;

/** Strip a trailing YAML comment (` # …`) from a scalar. */
function stripComment(v: string): string {
  const m = /\s#/.exec(v);
  return (m ? v.slice(0, m.index) : v).trim();
}

// ── title quoting ────────────────────────────────────────────────

function parseTitle(v: string, warn: Warn): string | null {
  if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) {
    try { const s: unknown = JSON.parse(v); if (typeof s === 'string') return s; } catch { /* fall through */ }
    warn('bad quoted title');
    return null;
  }
  if (v.length >= 2 && v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1).replace(/''/g, "'");
  return stripComment(v);
}

const PLAIN_UNSAFE_START = /^[\s"'\[\]{}&*!|>%@#`,?:-]/;

export function formatTitle(s: string): string {
  const plain = s.length > 0
    && !PLAIN_UNSAFE_START.test(s)
    && s.trim() === s
    && !s.includes(': ') && !s.includes(' #') && !s.includes('\n')
    && !(s.endsWith(':'));
  return plain ? s : JSON.stringify(s);
}

// ── parse ────────────────────────────────────────────────────────

function parseValue(key: FieldKey, raw: string, warn: Warn): Field | null {
  switch (key) {
    case 'type': {
      const v = stripComment(raw) as NodeType;
      return NODE_TYPES.includes(v) ? { key, value: v } : null;
    }
    case 'default-card': {
      const v = stripComment(raw) as CardForm;
      return CARD_FORMS.includes(v) ? { key, value: v } : null;
    }
    case 'title': {
      const v = parseTitle(raw.trim(), warn);
      return v === null ? null : { key, value: v };
    }
    case 'frozen':
    case 'tabs':
    case 'same-day': {
      const v = parseBool(stripComment(raw));
      return v === null ? null : { key, value: v };
    }
    case 'imported':
    case 'started': {
      const v = parseDay(stripComment(raw));
      return v === null ? null : { key, value: v };
    }
    case 'read':
      return { key, value: withoutDefaultAf(readTyped(raw, READ_SPECS, warn), READ_AF) };
    case 'write':
      return { key, value: withoutDefaultAf(readTyped(raw, WRITE_SPECS, warn), WRITE_AF) };
    case 'pri': {
      const v = parsePri(stripComment(raw));
      return v === null ? null : { key, value: v };
    }
    case 'pdf': case 'epub':
    case 'url':
    case 'author': {
      // a file name relative to the document, a page's address, a name: quoted like a title when it must be
      const v = parseTitle(raw.trim(), warn);
      return v === null || !v.trim() ? null : { key, value: v };
    }
    case 'published': {
      const v = parseWhen(stripComment(raw));
      return v === null ? null : { key, value: v };
    }
    case 'new-per-day':
    case 'reviews-per-day':
    case 'leech': {
      const v = parseCount(stripComment(raw), key === 'new-per-day' ? 0 : 1);
      return v === null ? null : { key, value: v };
    }
    case 'retention': {
      const v = parseRetention(stripComment(raw));
      return v === null ? null : { key, value: v };
    }
    case 'leech-action': {
      const v = stripComment(raw) as LeechAction;
      return LEECH_ACTIONS.includes(v) ? { key, value: v } : null;
    }
    case 'pages': {
      const v = parsePages(stripComment(raw));
      return v === null ? null : { key, value: v };
    }
    case 'exam': {
      // one line, quoted like a title when it must be, entries split at commas
      const t = parseTitle(raw.trim(), warn);
      const v = t === null ? null : parseExams(t);
      return v === null ? null : { key, value: v };
    }
    case 'finish': {
      // a day, plain or quoted like a title; a day holds no `#`, so a comment goes first
      const t = parseTitle(stripComment(raw), warn);
      const v = t === null ? null : parseDay(t.trim());
      return v === null ? null : { key, value: v };
    }
    case 'written': {
      const v = stripComment(raw);
      return isWrittenId(v) ? { key, value: v } : null;
    }
    case 'paper': {
      const v = stripComment(raw) as PaperKind;
      return PAPERS.includes(v) ? { key, value: v } : null;
    }
    case 'sheets': {
      const v = parseSheets(stripComment(raw));
      return v === null ? null : { key, value: v };
    }
    case 'paper-rule': case 'paper-margin': case 'paper-margin-right': case 'paper-top': case 'paper-bottom': case 'paper-left': case 'paper-right': {
      const v = parsePoints(stripComment(raw), key === 'paper-rule' ? PAPER_RULE_RANGE : key === 'paper-margin' || key === 'paper-margin-right' ? PAPER_MARGIN_RANGE : key === 'paper-left' || key === 'paper-right' ? PAPER_INSET_RANGE : PAPER_TOP_RANGE);
      return v === null ? null : { key, value: v };
    }
    case 'paper-size': return stripComment(raw) === 'a4' ? { key, value: 'a4' } : null;
    case 'paper-turn': return stripComment(raw) === 'landscape' ? { key, value: 'landscape' } : null;
    case 'pageless': return stripComment(raw) === 'true' ? { key, value: true } : null;
    case 'notes': return stripComment(raw) === 'none' ? { key, value: 'none' } : null;
    case 'place': {
      const v = readTyped<Partial<PlaceLine>>(raw, PLACE_SPECS as AttrSpec<Partial<PlaceLine>>[], warn);
      return v.at === undefined ? null : { key, value: v as PlaceLine };
    }
    case 'shelf': {
      const v = readTyped<Partial<ShelfLine>>(raw, SHELF_SPECS as AttrSpec<Partial<ShelfLine>>[], warn);
      return v.on === undefined ? null : { key, value: v as ShelfLine };
    }
    case 'paper-margin-line': {
      const v = stripComment(raw) as MarginLine;
      return MARGIN_LINES.includes(v) ? { key, value: v } : null;
    }
    case 'paper-color': case 'paper-line': case 'paper-margin-color': {
      // (a colour begins with `#`: nothing after it on the line is a comment)
      const v = stripComment(raw.trim()).toLowerCase();
      return /^#[0-9a-f]{6}$/.test(v) ? { key, value: v } : null;
    }
  }
}

const POINTS = /^\d{1,3}(\.\d{1,2})?$/;

/** A length of a notebook's page setup: points, to a hundredth at the finest, within `range`; anything else is unread (null). */
export function parsePoints(v: string, range: readonly [number, number]): number | null {
  if (!POINTS.test(v)) return null;
  const n = Number.parseFloat(v);
  return n >= range[0] && n <= range[1] ? n : null;
}

/** A length as the file writes it: to a hundredth of a point, with no zeros it does not need. */
export const formatPoints = (n: number): string => String(Math.round(n * 100) / 100);

const WRITTEN_ID = /^[0-9a-f]{32}$/;

/** `written`: a notebook's id, 32 lowercase hex. */
export const isWrittenId = (v: string): boolean => WRITTEN_ID.test(v);

const SHEET = /^[1-9]\d{0,5}$/;

/** `sheets`: whole numbers from 1 with spaces between (`1 2 5`), none twice; anything else is unread (null). */
export function parseSheets(v: string): number[] | null {
  const parts = v.trim().split(/[ \t]+/);
  const out: number[] = [];
  for (const p of parts) {
    if (!SHEET.test(p)) return null;
    const n = Number.parseInt(p, 10);
    if (out.includes(n)) return null;
    out.push(n);
  }
  return out.length ? out : null;
}

/** A notebook's sheets as the file writes them: one space between. */
export const formatSheets = (sheets: readonly number[]): string => sheets.join(' ');

const EXAM = /^(\d{4}-\d{2}-\d{2})(?:[ \t]+(\S.*))?$/;

/**
 * `exam`: one or more `day label` entries, a comma between (`2026-11-18
 * midterm 2, 2026-12-14 final`); the label is optional and holds no comma.
 * Any entry that is not one makes the whole value unread (null).
 */
export function parseExams(v: string): Exam[] | null {
  const out: Exam[] = [];
  for (const part of v.split(',')) {
    const m = EXAM.exec(part.trim());
    const day = m ? parseDay(m[1]!) : null;
    if (!m || day === null) return null;
    const label = m[2]?.trim().replace(/[ \t]+/g, ' ');
    out.push(label ? { day, label } : { day });
  }
  return out.length ? out : null;
}

/** The exams as the line writes them: `day label` entries, `, ` between, quoted as a title is when YAML needs it. */
export const formatExams = (exams: readonly Exam[]): string =>
  formatTitle(exams.map((e) => (e.label ? `${e.day} ${e.label}` : e.day)).join(', '));

const PAGES = /^(\d{1,6})(?:[ \t]*[-–][ \t]*(\d{1,6}))?$/;

/** `pages`: `12-40` (an en dash read too), or one page `12`; both ends from 1, the first not after the last. */
export function parsePages(v: string): PageRange | null {
  const m = PAGES.exec(v.trim());
  if (!m) return null;
  const first = Number.parseInt(m[1]!, 10);
  const last = m[2] === undefined ? first : Number.parseInt(m[2], 10);
  return first >= 1 && last >= first ? { first, last } : null;
}

/** A page range as the file writes it: `12-40`, or `12` for one page. */
export const formatPages = (r: PageRange): string => (r.first === r.last ? String(r.first) : `${r.first}-${r.last}`);

function readTyped<T extends { extra?: [string, string][] }>(raw: string, specs: AttrSpec<T>[], warn: Warn): T {
  const attrs = parseAttrs(stripComment(raw), warn);
  for (const b of attrs.bare) warn(`unexpected token "${b}"`);
  return readAttrs(attrs.pairs, specs, warn);
}

/** `lines` are the lines between the `---` fences; `firstLine` is the 1-based line number of the first. */
export function parseFrontmatter(lines: string[], firstLine: number, diags: Diagnostic[]): Frontmatter {
  const entries: FmEntry[] = [];
  const lineOf: number[] = [];
  const push = (e: FmEntry, lineNo: number) => { entries.push(e); lineOf.push(lineNo); };
  lines.forEach((line, i) => {
    const lineNo = firstLine + i;
    const warn: Warn = (message) => diags.push({ line: lineNo, message });
    const m = FIELD_LINE.exec(line);
    const key = m?.[1] as FieldKey | undefined;
    if (!m || !key || !isKnown(key)) { push({ raw: line }, lineNo); return; }
    const raw = m[2] ?? '';
    let field: Field | null;
    if (!raw.trim()) {
      // `read:` / `write:` alone means enrolled, nothing recorded yet
      if (key !== 'read' && key !== 'write') {
        warn(`"${key}" needs a value`);
        push({ raw: line }, lineNo);
        return;
      }
      field = { key, value: {} };
    } else {
      field = parseValue(key, raw, warn);
    }
    if (!field) {
      warn(`bad value for "${key}"`);
      push({ raw: line }, lineNo);
      return;
    }
    const prior = entries.findIndex((e) => isField(e) && e.key === key);
    if (prior >= 0) {
      warn(`"${key}" given twice; later wins`);
      entries[prior] = field;
      return;
    }
    push(field, lineNo);
  });
  // a read/write field followed by an indented line looks like YAML nesting,
  // which is not read. Judged on the final entry list, so the same file
  // written back reports the same thing.
  entries.forEach((e, i) => {
    const next = entries[i + 1];
    if (isField(e) && (e.key === 'read' || e.key === 'write') && next && !isField(next) && /^[ \t]+\S/.test(next.raw)) {
      diags.push({ line: lineOf[i]!, message: `nested values under "${e.key}" are ignored; use inline attributes` });
    }
  });
  // the `pri` field supersedes a `pri=` on the read / write lines, which only
  // stands in while there is no field (§8: dropped on the first write)
  if (hasPriField(entries)) for (const e of entries) if (isField(e)) withoutLinePri(e, entries);
  return { entries };
}

const hasPriField = (entries: FmEntry[]) => entries.some((e) => isField(e) && e.key === 'pri');

/** The field without a `pri` on a read / write line; in place when `into` is given, else a copy. */
function withoutLinePri(f: Field, into?: FmEntry[]): Field {
  if ((f.key !== 'read' && f.key !== 'write') || f.value.pri === undefined) return f;
  const { pri: _, ...rest } = f.value;
  const out = { key: f.key, value: rest } as Field;
  if (into) into[into.indexOf(f)] = out;
  return out;
}

const KNOWN = new Set<string>(FIELD_KEYS);
function isKnown(k: string): k is FieldKey { return KNOWN.has(k); }

// ── serialize ────────────────────────────────────────────────────

export function formatField(f: Field): string {
  switch (f.key) {
    case 'type': case 'default-card': return `${f.key}: ${f.value}`;
    case 'title': return `title: ${formatTitle(f.value)}`;
    case 'frozen': return `frozen: ${f.value ? 'true' : 'false'}`;
    case 'imported': case 'started': return `${f.key}: ${f.value}`;
    case 'read': return attrLine('read', formatAttrs(writeAttrs(withoutDefaultAf(f.value, READ_AF), READ_SPECS)));
    case 'write': return attrLine('write', formatAttrs(writeAttrs(withoutDefaultAf(f.value, WRITE_AF), WRITE_SPECS)));
    case 'pri': return `pri: ${f.value}`;
    case 'pdf': case 'epub': case 'url': case 'author': return `${f.key}: ${formatTitle(f.value)}`;
    case 'published': return `published: ${f.value}`;
    case 'tabs': case 'same-day': return `${f.key}: ${f.value ? 'true' : 'false'}`;
    case 'new-per-day': case 'reviews-per-day': case 'leech': case 'leech-action': return `${f.key}: ${f.value}`;
    case 'retention': return `retention: ${formatNumber(f.value)}`;
    case 'pages': return `pages: ${formatPages(f.value)}`;
    case 'exam': return `exam: ${formatExams(f.value)}`;
    case 'finish': return `finish: ${f.value}`;
    case 'written': case 'paper': return `${f.key}: ${f.value}`;
    case 'sheets': return `sheets: ${formatSheets(f.value)}`;
    case 'paper-rule': case 'paper-margin': case 'paper-margin-right': case 'paper-top': case 'paper-bottom': case 'paper-left': case 'paper-right': return `${f.key}: ${formatPoints(f.value)}`;
    case 'paper-size': case 'paper-turn': case 'paper-margin-line': return `${f.key}: ${f.value}`;
    case 'pageless': return 'pageless: true';
    case 'notes': return 'notes: none';
    case 'place': return attrLine('place', formatAttrs(writeAttrs(f.value, PLACE_SPECS)));
    case 'shelf': return attrLine('shelf', formatAttrs(writeAttrs(f.value, SHELF_SPECS)));
    case 'paper-color': case 'paper-line': case 'paper-margin-color': return `${f.key}: ${f.value.toLowerCase()}`;
  }
}

const attrLine = (key: string, attrs: string) => (attrs ? `${key}: ${attrs}` : `${key}:`);

export function formatFrontmatter(fm: Frontmatter): string {
  // a document that gained the field in memory writes its lines without the fallback
  const drop = hasPriField(fm.entries);
  const lines = fm.entries.map((e) => (isField(e) ? formatField(drop ? withoutLinePri(e) : e) : e.raw));
  return ['---', ...lines, '---'].join('\n');
}

// ── typed access ─────────────────────────────────────────────────

export interface Meta {
  type: NodeType;
  title?: string;
  frozen: boolean;
  imported?: string;
  started?: string;
  read?: ReadSchedule;
  write?: WriteSchedule;
  defaultCard?: CardForm;
  /** The `pri` field; absent means `PRI_DEFAULT`, unless a `read` / `write` line carries a fallback. */
  pri?: number;
  /** The `pdf` field: the document's pages, a file relative to the document. */
  pdf?: string;
  /** A clipped page's address, who wrote it, and when it was published (a day or a UTC instant). */
  url?: string;
  author?: string;
  published?: string;
  /** `tabs: true`: the document's children are tabs in a rail beside its page. */
  tabs?: boolean;
  /** `notes: none`: its pages have no notes and want none (the app offers no `create notes` on them). */
  noNotes?: true;
  /** `epub`: the document is a book in EPUB, that file (what one on its own reads as; milestone 99). */
  epub?: string;
  /** `place`: how far it is read. */
  place?: PlaceLine;
  /** `shelf`: it is a book on the shelf, and where (milestone 98). */
  shelf?: ShelfLine;
  /** Study options set on this document (§3, *options*); what applies after inheritance is `schedule/options.ts`. */
  newPerDay?: number;
  reviewsPerDay?: number;
  retention?: number;
  leech?: number;
  leechAction?: LeechAction;
  sameDay?: boolean;
  /** The `pages` field: which pages of its PDF the document is. */
  pages?: PageRange;
  /** The `exam` field: the exams set here, as written; what applies after inheritance is `schedule/exams.ts`. */
  exams?: Exam[];
  /** The `finish` field: the day a source's reading is paced to finish by, as written; `finishOf` in `schedule/read.ts` says when it counts. */
  finish?: string;
  /** A written notebook (§3, *Written notes*): its id, its paper (`blank` when the file names none) and its sheets in order (`1` when it names none). Absent without a `written` field, whatever `paper` and `sheets` say. */
  written?: WrittenMeta;
}

/**
 * A written notebook as its front-matter says it. Its page setup (milestone
 * 85) is there only where the file says it: `rule` how far apart the rules,
 * lines or dots are, `margin` where a margin rule stands (none without it),
 * `top` how far down the first rule is, `size` and `turn` its sheets' size
 * and whether they lie on their side (Letter, upright, without them), and
 * `pageless` that its sheets run on as one. `color` is its paper's colour
 * and `line` its ruling's (milestone 87), each `#rrggbb`; without them the
 * paper follows the theme.
 */
export interface WrittenMeta {
  id: string;
  paper: PaperKind;
  sheets: number[];
  rule?: number;
  /** 85's margin rule, a line that far from the left edge with the ruling run on under it, and its counterpart from the right: read, no longer written. */
  margin?: number;
  marginRight?: number;
  /** The margins (milestone 88): how far in from the left and the right edge the ruling begins and ends. */
  left?: number;
  right?: number;
  /** At which margins a line is drawn, and its colour. */
  marginLine?: MarginLine;
  marginColor?: string;
  top?: number;
  /** The room under a ruled sheet's last rule, or at a grid's foot (milestone 88). */
  bottom?: number;
  size?: 'a4';
  turn?: 'landscape';
  pageless?: true;
  color?: string;
  line?: string;
}

/**
 * The document's front-matter as a plain object, defaults applied. A file
 * with no `type` is a note, unless it carries `imported`: the importers
 * wrote no `type` before notes existed, so such a file is still a source.
 */
export function meta(doc: Doc): Meta {
  const out: Meta = { type: 'note', frozen: false };
  let typed = false;
  let id: string | undefined;
  let paper: PaperKind | undefined;
  let sheets: number[] | undefined;
  const setup: Omit<WrittenMeta, 'id' | 'paper' | 'sheets'> = {};
  for (const e of doc.frontmatter?.entries ?? []) {
    if (!isField(e)) continue;
    switch (e.key) {
      case 'type': out.type = e.value; typed = true; break;
      case 'title': out.title = e.value; break;
      case 'frozen': out.frozen = e.value; break;
      case 'imported': out.imported = e.value; break;
      case 'started': out.started = e.value; break;
      case 'read': out.read = e.value; break;
      case 'write': out.write = e.value; break;
      case 'default-card': out.defaultCard = e.value; break;
      case 'pri': out.pri = e.value; break;
      case 'pdf': out.pdf = e.value; break;
      case 'url': out.url = e.value; break;
      case 'author': out.author = e.value; break;
      case 'published': out.published = e.value; break;
      case 'tabs': out.tabs = e.value; break;
      case 'notes': out.noNotes = true; break;
      case 'shelf': out.shelf = e.value; break;
      case 'epub': out.epub = e.value; break;
      case 'place': out.place = e.value; break;
      case 'new-per-day': out.newPerDay = e.value; break;
      case 'reviews-per-day': out.reviewsPerDay = e.value; break;
      case 'retention': out.retention = e.value; break;
      case 'leech': out.leech = e.value; break;
      case 'leech-action': out.leechAction = e.value; break;
      case 'same-day': out.sameDay = e.value; break;
      case 'pages': out.pages = e.value; break;
      case 'exam': out.exams = e.value; break;
      case 'finish': out.finish = e.value; break;
      case 'written': id = e.value; break;
      case 'paper': paper = e.value; break;
      case 'sheets': sheets = e.value; break;
      case 'paper-rule': setup.rule = e.value; break;
      case 'paper-margin': setup.margin = e.value; break;
      case 'paper-margin-right': setup.marginRight = e.value; break;
      case 'paper-left': setup.left = e.value; break;
      case 'paper-right': setup.right = e.value; break;
      case 'paper-margin-line': setup.marginLine = e.value; break;
      case 'paper-margin-color': setup.marginColor = e.value; break;
      case 'paper-top': setup.top = e.value; break;
      case 'paper-bottom': setup.bottom = e.value; break;
      case 'paper-size': setup.size = e.value; break;
      case 'paper-turn': setup.turn = e.value; break;
      case 'pageless': setup.pageless = e.value; break;
      case 'paper-color': setup.color = e.value; break;
      case 'paper-line': setup.line = e.value; break;
    }
  }
  if (id !== undefined) out.written = { id, paper: paper ?? 'blank', sheets: sheets ?? [1], ...setup };
  if (!typed && out.imported !== undefined) out.type = 'source';
  return out;
}

/** The priority that applies to a document's reading, writing, and cards: the field, else `PRI_DEFAULT`. */
export function docPri(m: Meta): number {
  return m.pri ?? PRI_DEFAULT;
}

type ValueOf<K extends FieldKey> = Extract<Field, { key: K }>['value'];

/**
 * Set or clear one front-matter field in place. An existing line keeps its
 * position; a new one is appended; `null` removes it. Creates the front-matter
 * block if the document has none.
 */
export function setField<K extends FieldKey>(doc: Doc, key: K, value: ValueOf<K> | null): void {
  const fm = doc.frontmatter ?? { entries: [] };
  const at = fm.entries.findIndex((e) => isField(e) && e.key === key);
  if (value === null) {
    if (at >= 0) fm.entries.splice(at, 1);
  } else {
    const field = (key === 'read' ? { key, value: withoutDefaultAf(value as ReadSchedule, READ_AF) }
      : key === 'write' ? { key, value: withoutDefaultAf(value as WriteSchedule, WRITE_AF) }
      : { key, value }) as Field;
    if (at >= 0) fm.entries[at] = field; else fm.entries.push(field);
    // the field supersedes a `pri=` on the read / write lines, for good
    if (key === 'pri') for (const e of fm.entries) if (isField(e)) withoutLinePri(e, fm.entries);
  }
  if (fm.entries.length) doc.frontmatter = fm;
  else delete doc.frontmatter;
}
