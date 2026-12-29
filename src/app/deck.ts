// The deck browser's pure side: the rows a deck (or a folder, or a document
// with children) lists, the search, the filter chips, the sorts, the
// selection, and the bulk actions, each one write per file. The view is
// `DeckLens` in Lenses.tsx; the session over a deck is `study.ts`.

import { PRI_DEFAULT, cardFields, cardForm, faceText, fold, meta, type Card, type CardForm, type CardSchedule, type Doc } from '../format/index.js';
import { cardGroups, cardId, isSuspended, newId, whenToDate, type GroupKey } from '../schedule/index.js';
import { childDirOf, directories, ordered, type Order, type TreeNode } from '../vault/index.js';
import { byName, tagWithin, type TagNode, type TagSort } from './tagTree.js';

// ── the rows ─────────────────────────────────────────────────────

/** What a row's state chip tests: `learning` holds relearning too; `due` and the three states leave suspended cards out. */
export type StateChip = 'new' | 'learning' | 'review' | 'due' | 'suspended';
export const STATE_CHIPS: readonly StateChip[] = ['new', 'learning', 'review', 'due', 'suspended'];
/** The three forms in the one order every surface lists them in: the switches, ⌘1 ⌘2 ⌘3, the deck's chips. */
export const CARD_FORMS: readonly [CardForm, string][] = [['qa', 'q&a'], ['bidir', 'bidir'], ['cloze', 'cloze']];
export const FORM_CHIPS: readonly [CardForm, string][] = CARD_FORMS;

export type DeckSort = 'order' | 'name' | 'created' | 'last' | 'due' | 'interval' | 'stability' | 'difficulty' | 'lapses' | 'reviews' | 'priority';
export const SORTS: readonly [DeckSort, string][] = [
  ['order', 'deck order'], ['name', 'a–z'], ['created', 'created'], ['last', 'last reviewed'], ['due', 'due'],
  ['interval', 'interval'], ['stability', 'stability'], ['difficulty', 'difficulty'], ['lapses', 'lapses'],
  ['reviews', 'reviews'], ['priority', 'priority'],
];

/** A card where it was seen: the file, the block, and its id and text to find it again if the index has gone stale. */
export interface CardRef {
  path: string;
  block: number;
  id?: string;
  text: string;
}

export interface DeckRow extends CardRef {
  /** `path#block`: unique while the files are as they were read. */
  key: string;
  form: CardForm;
  /** Place among every row of the lens, in deck order (file by file, block by block). */
  pos: number;
  /** The schedule the row shows: the card's, or for a cloze of several blanks the soonest unsuspended blank's. */
  sched?: CardSchedule;
  state: 'new' | 'learning' | 'review';
  dueAt: Date;
  /** The whole card: its bare line, or every blank. */
  suspended: boolean;
  isDue: boolean;
  /** The card's own priority, else its document's. */
  pri: number;
  /** The card's tags, as written (`tag=`). */
  tags: string[];
  /** Front and back, folded, and each tag as `#tag`, for the search. */
  hay: string;
  /**
   * A both-ways card's back-to-front direction, beside the row's own
   * (`sched` and `dueAt` are then the forward's, `isDue` either's): its
   * `sr r` line, when it is due, and whether it alone is suspended.
   */
  reverse?: { sched?: CardSchedule; dueAt: Date; isDue: boolean; suspended: boolean };
}

export { fold, faceText };

const groupSched = (card: Card, g: GroupKey): CardSchedule | undefined =>
  ('n' in g ? card.blanks?.[g.n] : undefined) ?? card.sched;

const dueOf = (s: CardSchedule | undefined, now: Date): Date => (s?.due ? whenToDate(s.due) : now);

/** The rows of one document's cards. `pos` counts on from `from`. */
export function docRows(path: string, doc: Doc, now: Date, from = 0): DeckRow[] {
  const docPri = meta(doc).pri ?? PRI_DEFAULT;
  const out: DeckRow[] = [];
  doc.blocks.forEach((b, block) => {
    if (b.kind !== 'card') return;
    const f = cardFields(b.text);
    if (!f) return;
    const groups = f.form === 'cloze' ? cardGroups(b.text) : [];
    const live = groups.filter((g) => !isSuspended(b, g));
    const suspended = groups.length ? live.length === 0 : isSuspended(b);
    // the soonest of the blanks still in the queue, else the soonest of all
    const pick = (gs: GroupKey[]) => gs.map((g) => groupSched(b, g)).sort((x, y) => dueOf(x, now).getTime() - dueOf(y, now).getTime())[0];
    const sched = groups.length ? pick(live.length ? live : groups) : b.sched;
    const st = sched?.state ?? 'new';
    const dueAt = dueOf(sched, now);
    const row: DeckRow = {
      key: `${path}#${block}`, path, block, text: b.text, form: f.form, pos: from + out.length,
      state: st === 'relearning' ? 'learning' : st, dueAt, suspended, isDue: !suspended && dueAt <= now,
      pri: b.sched?.pri ?? docPri, tags: b.sched?.tags ?? [], hay: fold([faceText(b.text), ...(b.sched?.tags ?? []).map((t) => `#${t}`)].join(' ')),
    };
    if (b.id !== undefined) row.id = b.id;
    if (sched) row.sched = sched;
    if (f.form === 'bidir') {
      const rs = isSuspended(b, undefined, 'r');
      const rDue = dueOf(b.reverse, now);
      row.reverse = { dueAt: rDue, isDue: !rs && rDue <= now, suspended: rs };
      if (b.reverse) row.reverse.sched = b.reverse;
      // the row is due when either direction is
      row.isDue = row.isDue || row.reverse.isDue;
    }
    out.push(row);
  });
  return out;
}

/** Every row over a list of documents, in that order. */
export function deckRows(docs: Iterable<[string, Doc]>, now: Date): DeckRow[] {
  const out: DeckRow[] = [];
  for (const [path, doc] of docs) out.push(...docRows(path, doc, now, out.length));
  return out;
}

/**
 * The documents a lens over `id` holds, in the tree's order: a document and
 * everything under it (its children directory, all the way down); a folder,
 * or a document's children directory, everything under it, the document
 * itself first.
 */
export function docsUnder(tree: TreeNode[], id: string, order: Order, files: readonly string[]): string[] {
  const out: string[] = [];
  const dirs = directories(tree);
  const visit = (dir: string) => {
    for (const n of ordered(dirs.get(dir) ?? [], order[dir])) {
      if (n.kind !== 'doc') { visit(n.path); continue; }
      // a PDF on its own holds no cards
      if (!n.bare) out.push(n.path);
      visit(childDirOf(n.path));
    }
  };
  if (id.endsWith('.md')) out.push(id);
  else if (id !== '' && files.includes(`${id}.md`)) out.push(`${id}.md`);
  visit(childDirOf(id));
  return out;
}

/** Every document a card can move to, depth first in the tree's order, with how deep it sits (30's nested list, documents only). */
export function docTargets(tree: TreeNode[], order: Order): { path: string; depth: number }[] {
  const out: { path: string; depth: number }[] = [];
  const dirs = directories(tree);
  const visit = (dir: string, depth: number) => {
    for (const n of ordered(dirs.get(dir) ?? [], order[dir])) {
      // a PDF on its own holds no cards: no target
      if (n.kind === 'doc' && !n.bare) out.push({ path: n.path, depth });
      visit(childDirOf(n.path), depth + 1);
    }
  };
  visit('', 0);
  return out;
}

// ── search, filter, sort ─────────────────────────────────────────

/** What the bar holds and what is remembered per deck (the search is not). */
export interface DeckView {
  forms: CardForm[];
  states: StateChip[];
  /** Tag chips: a row with any of them, or a subtag of one (folded, so a chip holds however a tag is cased or voweled). */
  tags: string[];
  sort: DeckSort;
  /** The sort the other way round. */
  flip: boolean;
  /** How the tag chips are listed. */
  tagSort: TagSort;
}

export const DEFAULT_VIEW: DeckView = { forms: [], states: [], tags: [], sort: 'order', flip: false, tagSort: 'name' };

/** A remembered view as read from `.ilmi/state.json`: anything unknown dropped. */
export function cleanView(raw: unknown): DeckView {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const list = <T extends string>(v: unknown, ok: readonly T[]): T[] => (Array.isArray(v) ? v.filter((x): x is T => ok.includes(x as T)) : []);
  const sort = SORTS.some(([s]) => s === o.sort) ? (o.sort as DeckSort) : 'order';
  const tags = Array.isArray(o.tags) ? o.tags.filter((t): t is string => typeof t === 'string' && t !== '') : [];
  return { forms: list(o.forms, FORM_CHIPS.map(([f]) => f)), states: list(o.states, STATE_CHIPS), tags, sort, flip: o.flip === true, tagSort: o.tagSort === 'count' ? 'count' : 'name' };
}

export function cleanViews(raw: unknown): Record<string, DeckView> {
  const out: Record<string, DeckView> = {};
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) for (const [k, v] of Object.entries(raw)) out[k] = cleanView(v);
  return out;
}

const stateMatch = (r: DeckRow, s: StateChip): boolean =>
  s === 'suspended' ? r.suspended : !r.suspended && (s === 'due' ? r.isDue : r.state === s);

/** The rows the search and the chips let through: every word of the search in either face or a tag (`#tag`); any chip of a kind. */
export function filterRows(rows: DeckRow[], q: string, view: DeckView): DeckRow[] {
  const words = fold(q).split(/\s+/).filter(Boolean);
  return rows.filter((r) =>
    words.every((w) => r.hay.includes(w))
    && (!view.forms.length || view.forms.includes(r.form))
    && (!view.states.length || view.states.some((s) => stateMatch(r, s)))
    && (!view.tags.length || r.tags.some((t) => view.tags.some((on) => tagWithin(t, on)))));
}

/** How many tag chips a deck shows before `+ n more`. */
export const TAGS_SHOWN = 10;

/**
 * The top tags' chips in view, in the tree's order: all of them when open;
 * else the `limit` most used and any that is on, itself or by a subtag, so a
 * chip on never hides. `hidden` is how many `+ n more` would bring.
 */
export function shownTags(tags: readonly TagNode[], on: readonly string[], open: boolean, limit = TAGS_SHOWN): { list: TagNode[]; hidden: number } {
  if (open || tags.length <= limit) return { list: [...tags], hidden: 0 };
  const most = new Set([...tags].sort((a, b) => b.n - a.n).slice(0, limit));
  const list = tags.filter((t) => most.has(t) || on.some((o) => tagWithin(o, t.tag)));
  return { list, hidden: tags.length - list.length };
}

/**
 * Sorted, a copy. Each sort its usual way round: deck order; a–z by the
 * front; created, newest first (the format keeps no date on a card, and a new
 * card is written at the end of its file, so this is deck order backwards);
 * most recently reviewed first; soonest due; shortest interval (new first);
 * least stable first; hardest first; most lapses, most reviews first; most
 * pressing priority first. `flip` turns it round. A card with nothing to sort
 * by (never reviewed) is last either way; ties keep deck order.
 */
export function sortRows(rows: DeckRow[], sort: DeckSort, flip = false): DeckRow[] {
  const key = (r: DeckRow): number | string | null => {
    const s = r.sched;
    switch (sort) {
      case 'order': return r.pos;
      case 'name': return fold(faceText(r.text)).trim();
      case 'created': return -r.pos;
      case 'last': return s?.last ? -whenToDate(s.last).getTime() : null;
      // a both-ways row by the sooner of its two directions
      case 'due': return r.reverse && !r.reverse.suspended ? Math.min(r.dueAt.getTime(), r.reverse.dueAt.getTime()) : r.dueAt.getTime();
      case 'interval': return s?.ivl ?? 0;
      case 'stability': return s?.stability ?? null;
      case 'difficulty': return s?.difficulty !== undefined ? -s.difficulty : null;
      case 'lapses': return -(s?.lapses ?? 0);
      case 'reviews': return -(s?.reps ?? 0);
      case 'priority': return r.pri;
    }
  };
  const way = flip ? -1 : 1;
  return rows
    .map((r) => ({ r, k: key(r) }))
    .sort((a, b) => {
      if (a.k === null || b.k === null) return (a.k === null ? 1 : 0) - (b.k === null ? 1 : 0) || a.r.pos - b.r.pos;
      return way * (typeof a.k === 'string' ? byName(a.k, b.k as string) : a.k - (b.k as number)) || a.r.pos - b.r.pos;
    })
    .map((x) => x.r);
}

/** `12 of 340`, or the one number when nothing is held back. */
export const countLabel = (shown: number, total: number): string => (shown === total ? `${total}` : `${shown} of ${total}`);

// ── selection ────────────────────────────────────────────────────

export interface Selection {
  keys: string[];
  /** Where a ⇧-click's range starts: the last plain or ⌘ click. */
  anchor: string | null;
}

export const NO_SELECTION: Selection = { keys: [], anchor: null };

/** A click on the row `key` with `shown` the rows in view, in view order: alone, a range (⇧), or toggled (⌘). */
export function clickSelect(sel: Selection, key: string, mods: { shift?: boolean; meta?: boolean }, shown: readonly string[]): Selection {
  if (mods.shift && sel.anchor !== null && shown.includes(sel.anchor)) {
    const a = shown.indexOf(sel.anchor);
    const b = shown.indexOf(key);
    const [lo, hi] = a < b ? [a, b] : [b, a];
    return { keys: shown.slice(lo, hi + 1), anchor: sel.anchor };
  }
  if (mods.meta) {
    const keys = sel.keys.includes(key) ? sel.keys.filter((k) => k !== key) : [...sel.keys, key];
    return { keys, anchor: key };
  }
  return { keys: [key], anchor: key };
}

/** ⌘A: every row shown. */
export const selectAll = (shown: readonly string[]): Selection => ({ keys: [...shown], anchor: shown[0] ?? null });

/** The selection kept to rows still shown, in view order. */
export function selectedRows(sel: Selection, shown: readonly DeckRow[]): DeckRow[] {
  const keys = new Set(sel.keys);
  return shown.filter((r) => keys.has(r.key));
}

// ── finding a card again ─────────────────────────────────────────

/**
 * Finds a card's row again among rows read anew: at its block when it is
 * still the same card there, else by id, else by text (the nearest block of
 * its file). `path#block` names another card once a card above has gone.
 */
export function rowFinder(rows: readonly DeckRow[]): (ref: CardRef) => DeckRow | undefined {
  let byKey: Map<string, DeckRow> | null = null;
  let byId: Map<string, DeckRow> | null = null;
  let byText: Map<string, DeckRow[]> | null = null;
  return (ref) => {
    if (!byKey) {
      byKey = new Map();
      byId = new Map();
      byText = new Map();
      for (const r of rows) {
        byKey.set(r.key, r);
        if (r.id !== undefined) byId.set(`${r.path}\n${r.id}`, r);
        const k = `${r.path}\n${r.text}`;
        const list = byText.get(k);
        if (list) list.push(r); else byText.set(k, [r]);
      }
    }
    const at = byKey.get(`${ref.path}#${ref.block}`);
    if (at && (ref.id !== undefined ? at.id === ref.id : at.text === ref.text)) return at;
    if (ref.id !== undefined) return byId!.get(`${ref.path}\n${ref.id}`);
    let best: DeckRow | undefined;
    for (const r of byText!.get(`${ref.path}\n${ref.text}`) ?? []) if (!best || Math.abs(r.block - ref.block) < Math.abs(best.block - ref.block)) best = r;
    return best;
  };
}

const refOfRow = (r: DeckRow): CardRef => (r.id === undefined ? { path: r.path, block: r.block, text: r.text } : { path: r.path, block: r.block, id: r.id, text: r.text });

/** The selection over `was` carried to `now`, the files read again: each key follows its card; a card gone drops out. */
export function followSelection(sel: Selection, was: readonly DeckRow[], now: readonly DeckRow[]): Selection {
  if (!sel.keys.length && sel.anchor === null) return sel;
  const old = new Map(was.map((r) => [r.key, r]));
  const find = rowFinder(now);
  const to = (key: string): string | null => {
    const r = old.get(key);
    return (r && find(refOfRow(r))?.key) ?? null;
  };
  const keys = sel.keys.map(to).filter((k): k is string => k !== null);
  const anchor = sel.anchor === null ? null : to(sel.anchor);
  return keys.length === sel.keys.length && keys.every((k, i) => k === sel.keys[i]) && anchor === sel.anchor ? sel : { keys, anchor };
}

/** The card at `block` of `path`, as an action names it. */
export const cardRef = (path: string, block: number, card: Card): CardRef =>
  (card.id === undefined ? { path, block, text: card.text } : { path, block, id: card.id, text: card.text });

/**
 * Whether the card is out of the queue: its bare line suspended, or every
 * blank of a cloze (the deck row's `suspended`), or the one line asked
 * (`group`, `dir`) when one is.
 */
export function cardSuspended(card: Card, group?: GroupKey, dir?: 'f' | 'r'): boolean {
  if (isSuspended(card, group, dir)) return true;
  const groups = cardForm(card.text) === 'cloze' ? cardGroups(card.text) : [];
  return groups.length > 0 && groups.every((g) => isSuspended(card, g));
}

/** The card `ref` names in `doc`: at its block when it is still the same card there, else by id, else by text. */
export function findCard(doc: Doc, ref: CardRef): Card | null {
  const at = doc.blocks[ref.block];
  if (at?.kind === 'card' && (ref.id !== undefined ? at.id === ref.id : at.text === ref.text)) return at;
  if (ref.id !== undefined) return doc.blocks.find((b): b is Card => b.kind === 'card' && b.id === ref.id) ?? null;
  return doc.blocks.find((b): b is Card => b.kind === 'card' && b.text === ref.text) ?? null;
}

// ── bulk actions ─────────────────────────────────────────────────

export type BulkAction =
  | { kind: 'delete' }
  | { kind: 'suspend' }
  | { kind: 'unsuspend' }
  | { kind: 'reset' }
  /** A card's own priority; null goes back to the document's. */
  | { kind: 'pri'; pri: number | null }
  /** A card's own time to answer in, seconds; null takes it off. */
  | { kind: 'time'; time: number | null }
  /** Tags put on and taken off (folded alike: `Nasara` takes off `nasara`); a card left with none loses the attribute. */
  | { kind: 'tag'; add: string[]; remove: string[] }
  | { kind: 'move'; to: string };

/** What a bulk action needs of a vault: the cache's read and the one write. */
export interface CardStore {
  read(path: string, fresh?: boolean): Promise<{ doc: Doc }>;
  update(path: string, mutate: (doc: Doc) => void): Promise<unknown>;
}

/** A file as it was before an action, for its undo. */
export interface Snapshot {
  path: string;
  doc: Doc;
}

function tidy(card: Card): void {
  if (card.sched && !Object.keys(card.sched).length) delete card.sched;
  if (card.reverse && !Object.keys(card.reverse).length) delete card.reverse;
  if (card.blanks && !Object.keys(card.blanks).length) delete card.blanks;
}

/** One card changed in place by `action` (not delete, not move). */
export function changeCard(card: Card, action: BulkAction): void {
  switch (action.kind) {
    case 'suspend':
      card.sched = { ...card.sched, suspended: true };
      break;
    case 'unsuspend':
      if (card.sched) delete card.sched.suspended;
      if (card.reverse) delete card.reverse.suspended;
      for (const s of Object.values(card.blanks ?? {})) delete s.suspended;
      break;
    case 'reset': {
      // the schedule goes, both directions'; what is the card's and not the scheduler's (priority, suspension, link, tags) stays
      const keep = (s: CardSchedule | undefined): CardSchedule | undefined =>
        s?.pri !== undefined || s?.suspended || s?.link !== undefined || s?.tags?.length || s?.time !== undefined
          ? { ...(s.pri !== undefined ? { pri: s.pri } : {}), ...(s.suspended ? { suspended: true as const } : {}), ...(s.link !== undefined ? { link: s.link } : {}), ...(s.tags?.length ? { tags: s.tags } : {}), ...(s.time !== undefined ? { time: s.time } : {}) }
          : undefined;
      const bare = keep(card.sched);
      const rev = keep(card.reverse);
      delete card.sched;
      delete card.reverse;
      delete card.blanks;
      if (bare) card.sched = bare;
      if (rev) card.reverse = rev;
      break;
    }
    case 'pri':
      if (action.pri === null) { if (card.sched) delete card.sched.pri; }
      else card.sched = { ...card.sched, pri: action.pri };
      break;
    case 'time':
      if (action.time === null) { if (card.sched) delete card.sched.time; }
      else card.sched = { ...card.sched, time: action.time };
      break;
    case 'tag': {
      const off = new Set([...action.remove, ...action.add].map(fold));
      const kept = (card.sched?.tags ?? []).filter((t) => !off.has(fold(t)));
      const tags = [...kept, ...action.add];
      if (tags.length) card.sched = { ...card.sched, tags };
      else if (card.sched) delete card.sched.tags;
      break;
    }
    default:
      break;
  }
  tidy(card);
}

const byPath = (refs: readonly CardRef[]): Map<string, CardRef[]> => {
  const out = new Map<string, CardRef[]>();
  for (const r of refs) out.set(r.path, [...(out.get(r.path) ?? []), r]);
  return out;
};

const usedIds = (doc: Doc): Set<string> => {
  const ids = new Set<string>();
  for (const b of doc.blocks) if ((b.kind === 'card' || b.kind === 'paragraph') && b.id) ids.add(b.id);
  return ids;
};

/**
 * Apply `action` to the cards `refs` name: one `update` per file (a move
 * writes the destination once, first, then each source once, so a failure
 * between leaves a duplicate rather than a loss). Resolves to each file as
 * it was before, in the order written, for the undo.
 */
export async function applyBulk(store: CardStore, refs: readonly CardRef[], action: BulkAction): Promise<Snapshot[]> {
  const groups = byPath(refs);
  const snaps: Snapshot[] = [];
  const snap = async (path: string) => { snaps.push({ path, doc: structuredClone((await store.read(path, true)).doc) }); };
  if (action.kind === 'move') {
    groups.delete(action.to);
    if (!groups.size) return [];
    // the cards as they are on disk now, extract backrefs left behind as on delete
    const moving: Card[] = [];
    for (const [path, list] of groups) {
      const doc = (await store.read(path, true)).doc;
      for (const r of list) {
        const c = findCard(doc, r);
        if (!c) continue;
        const copy = structuredClone(c);
        delete copy.extracts;
        moving.push(copy);
      }
    }
    await snap(action.to);
    await store.update(action.to, (doc) => {
      const taken = usedIds(doc);
      for (const c of moving) {
        const card = structuredClone(c);
        // a list item lands as a card of its own at the end (FORMAT.md §5.2)
        delete card.item;
        delete card.joined;
        if (card.id !== undefined && taken.has(card.id)) { do card.id = newId(); while (taken.has(card.id)); }
        if (card.id !== undefined) taken.add(card.id);
        doc.blocks.push(card);
      }
    });
  }
  for (const [path, list] of groups) {
    await snap(path);
    await store.update(path, (doc) => {
      const cards = list.map((r) => findCard(doc, r)).filter((c): c is Card => c !== null);
      if (action.kind === 'delete' || action.kind === 'move') {
        const gone = new Set<Card>(cards);
        doc.blocks = doc.blocks.filter((b) => !(b.kind === 'card' && gone.has(b)));
      } else {
        for (const c of cards) {
          changeCard(c, action);
          // a card given a schedule line here (suspended, a priority of its own) has an id from then, as one graded has
          // (FORMAT.md §6.1): a collection that syncs finds the line by it, and one with none never left this device
          if (c.id === undefined && (c.sched || c.reverse || c.blanks)) c.id = cardId(path, doc, c);
        }
      }
    });
  }
  return snaps;
}

/** Put every file back as it was: one write per file. */
export async function restore(store: CardStore, snaps: readonly Snapshot[]): Promise<void> {
  for (const s of snaps) {
    await store.update(s.path, (doc) => {
      doc.blocks = structuredClone(s.doc.blocks);
      if (s.doc.frontmatter) doc.frontmatter = structuredClone(s.doc.frontmatter);
      else delete doc.frontmatter;
    });
  }
}

/**
 * A change to cards taken back (suspended, brought back, reset, a priority): each card's schedule lines as they were
 * in `snaps`, and nothing else of its file, so what was written to the file since (the next card graded, a card
 * learnt) stays. A card the action gave an id keeps it.
 */
export async function restoreCards(store: CardStore, snaps: readonly Snapshot[], refs: readonly CardRef[]): Promise<void> {
  for (const s of snaps) {
    const mine = refs.filter((r) => r.path === s.path);
    await store.update(s.path, (doc) => {
      for (const r of mine) {
        const was = findCard(s.doc, r);
        const now = was && (findCard(doc, r) ?? doc.blocks.find((b): b is Card => b.kind === 'card' && b.text === was.text) ?? null);
        if (!was || !now) continue;
        for (const k of ['sched', 'reverse', 'blanks'] as const) {
          if (was[k] === undefined) delete now[k];
          else (now as unknown as Record<string, unknown>)[k] = structuredClone(was[k]);
        }
      }
    });
  }
}

const VERB: Record<BulkAction['kind'], string> = {
  delete: 'deleted', suspend: 'suspended', unsuspend: 'unsuspended', reset: 'reset', pri: 'priority', time: 'time', tag: 'tagged', move: 'moved',
};

/** The notice's line: `suspended · 3 cards`, `priority 20 · 2 cards`, `moved · 1 card to german · A1`. */
export function bulkLine(action: BulkAction, n: number, toTitle?: string): string {
  const what = `${n} card${n === 1 ? '' : 's'}`;
  if (action.kind === 'pri') return action.pri === null ? `the document's priority on ${what}` : `priority ${action.pri} on ${what}`;
  if (action.kind === 'time') return `${action.time === null ? 'no time limit' : `time limit ${action.time} s`} on ${what}`;
  if (action.kind === 'move') return `moved ${what} to ${toTitle ?? action.to}`;
  if (action.kind === 'tag') return [...action.add.map((t) => `#${t}`), ...action.remove.map((t) => `−#${t}`)].join(' ') + ` on ${what}`;
  return `${what} ${VERB[action.kind]}`;
}
