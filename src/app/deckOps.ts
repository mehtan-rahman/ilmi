// What the deck browser writes and opens: a bulk action with its notice and
// undo, a card edited or made in place, and a session over one deck. The
// model is deck.ts, cardEdit.ts, and study.ts; the view is DeckBrowser.tsx.

import { PRI_DEFAULT, meta } from '../format/index.js';
import { applyEdit, insertCard } from './cardEdit.js';
import { applyBulk, bulkLine, docsUnder, restore, restoreCards, type BulkAction, type CardRef } from './deck.js';
import { notify } from './land.js';
import { SESSION, itemsLabel, titleOf } from './names.js';
import type { OpenOpts } from './panes.js';
import { useApp } from './store.js';
import { itemKey, studyItems, type StudyOptions } from './study.js';
import { allDocs, currentVault, docsOf, examsAtPath, note, openNode, reviewLog } from './vault.js';
import { laySlot } from '../plugins/index.js';
import { appNow } from './clock.js';
import { cardsById } from '../schedule/index.js';

function need() {
  const v = currentVault();
  if (!v) throw new Error('no vault open');
  return v;
}

/** A bulk action over the cards `refs` name, one write per file; its notice holds the undo (every file put back). */
export async function bulkCards(refs: readonly CardRef[], action: BulkAction): Promise<void> {
  if (!refs.length) return;
  const vault = need();
  // the inspector's card may be one that went: let go before the write, so a cursor the deck puts on the
  // row that took a card's place (when the files are read again) is not taken away after
  const sel = useApp.getState().selectedCard;
  if ((action.kind === 'delete' || action.kind === 'move') && sel && refs.some((r) => r.path === sel.path)) useApp.setState({ selectedCard: null });
  const snaps = await applyBulk(vault, refs, action);
  const s = useApp.getState();
  const to = action.kind === 'move' ? titleOf(action.to, s.docs, s.vault) : undefined;
  const n = action.kind === 'move' ? refs.filter((r) => r.path !== action.to).length : refs.length;
  // taken back: a card's lines as they were, alone; cards deleted or moved, their files as they were
  notify(bulkLine(action, n, to), null, () => (action.kind === 'delete' || action.kind === 'move' ? restore(vault, snaps) : restoreCards(vault, snaps, refs)));
}

/** The document's priority, the default when it has none. */
async function docPriOf(path: string): Promise<number> {
  return meta((await need().read(path)).doc).pri ?? PRI_DEFAULT;
}

/** Save an edit made in place: the card's lines, its id and bare line kept (cardEdit.ts). One write. */
export async function saveCardEdit(ref: CardRef, text: string, pri: number | null): Promise<void> {
  const docPri = await docPriOf(ref.path);
  await need().update(ref.path, (doc) => { applyEdit(doc, ref, text, pri, docPri); });
  note('card edited');
}

/** A new card in `path`, after the card `after` names, or at the end. Resolves to its block index. */
export async function newCardAt(path: string, after: CardRef | null, text: string, pri: number | null, said: (line: string) => void = note): Promise<number> {
  const docPri = await docPriOf(path);
  let at = -1;
  await need().update(path, (doc) => { at = insertCard(doc, after, text, pri === null || pri === docPri ? undefined : pri); });
  said(said === note ? 'card added' : `card added to ${titleOf(path, useApp.getState().docs, useApp.getState().vault)}`);
  return at;
}

/**
 * Study the lens `id` (a deck, a folder, a document with children, `''` the
 * root): a session over its cards as `opts` says, the header naming it and
 * the end returning to it. Resolves to how many cards; with none, a notice
 * says so and nothing opens.
 */
export function studyDeck(id: string, opts: StudyOptions = {}, openOpts: OpenOpts = {}): number {
  return studyNodes([id], id, opts, openOpts);
}

/**
 * Study several lenses as one (the tree's selection, none under another): a session over the cards under all of
 * them, in their order, named `3 items`; its end goes back to `back`, the row it was asked on.
 */
export function studyNodes(ids: readonly string[], back: string, opts: StudyOptions = {}, openOpts: OpenOpts = {}): number {
  const s = useApp.getState();
  const id = back;
  // what the day's allowance holds back in the queue is held back here too, unless the cards were picked by hand
  const held = new Set(s.queue.filter((i) => i.kind === 'card' && i.held).map((i) => itemKey(i as import('../schedule/index.js').CardItem)));
  const paths = [...new Set(ids.flatMap((one) => docsUnder(s.tree, one, s.order, s.files)))];
  const items = studyItems(docsOf(paths), appNow(), { exams: examsAtPath, linked: cardsById(allDocs()), lay: (cards, now) => { laySlot(cards, reviewLog(), now, false); }, ...(opts.only ? opts : { held: (i: import('../schedule/index.js').CardItem) => held.has(itemKey(i)), ...opts }) });
  const title = ids.length === 1 ? titleOf(id, s.docs, s.vault) : itemsLabel(ids.length);
  if (!items.length) {
    notify(`${opts.cram || opts.practice ? 'no cards' : 'nothing due'} in ${title}`);
    return 0;
  }
  useApp.setState({ session: { seq: (s.session?.seq ?? 0) + 1, items, deck: { id, title }, ...(opts.cram ? { cram: true } : {}), ...(opts.practice ? { practice: true } : {}) } });
  openNode(SESSION, openOpts);
  return items.length;
}

/** Whether there is anything under `id` to study at all: a card, due or not. */
export function hasCards(id: string): boolean {
  const s = useApp.getState();
  return docsUnder(s.tree, id, s.order, s.files).some((p) => (s.docs[p]?.cards ?? 0) > 0);
}
