// Words looked up over what is being read: the panel (`LookUpPanel.tsx`), and the
// card made of a word. Every reader offers it the same way, with
// `useLookUp`: in the system's menu under a finger, in its bar on a desktop,
// `d` while words are chosen. The dictionary is Wiktionary (`../lookup/`),
// asked from the web view itself, as a browser would: nothing of whose ilmi it
// is goes with the word.

import { useEffect, useMemo, useRef } from 'react';
import { create } from 'zustand';
import type { Selection } from '../plugins/api.js';
import { meta, type Doc } from '../format/index.js';
import { cardOf, isLookable, languageTag, lookUp, vocabCard, type Entry, type Found, type Get, type Sense } from '../lookup/index.js';
import { lookupUrl } from '../pdf/index.js';
import { openWeb } from './book.js';
import { failed } from './land.js';
import { titleOf } from './names.js';
import type { PopItem } from './popMenu.js';
import { decksNow } from './quick.js';
import type { SelAct } from './selectionMenu.js';
import { useApp } from './store.js';
import { currentVault, docsOf } from './vault.js';

/** Words to look up: where they are, the sentence around them, and the language their book says it is in. */
export interface Words { text: string; path: string; context?: string | undefined; book?: string | undefined; rect: { left: number; right: number; top: number; bottom: number } }
export type Status = 'asking' | 'found' | 'none' | 'offline' | 'busy';
interface Look {
  words: Words | null;
  status: Status;
  found: Found | null;
  /** The sense a card is made of: its entry, and which of its senses. */
  pick: [entry: number, sense: number];
  /** The word has a card in the vocab deck. */
  has: boolean;
  /** Takes the card made here back. */
  undo: (() => Promise<void>) | null;
}
const SHUT: Look = { words: null, status: 'asking', found: null, pick: [0, 0], has: false, undo: null };
export const useLook = create<Look>(() => SHUT);

const DECK = 'vocab.md';
/** The deck words go to: the one picked last, while it is there. */
export const vocabDeck = (): string => { const d = useApp.getState().vocabDeck; return decksNow().includes(d) ? d : DECK; };
export const deckTitle = (path: string): string => { const s = useApp.getState(); return s.docs[path] ? titleOf(path, s.docs, s.vault) : path.replace(/\.md$/, ''); };

// ── the dictionary asked ──
class Busy extends Error {}
/** (the checks) What answers in the dictionary's place. */
export const dictionary: { get: Get | null } = { get: null };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** One question, asked again once when the dictionary says to wait a little. */
const ask: Get = async (url) => {
  if (dictionary.get) return dictionary.get(url);
  for (let go = 0; ; go++) {
    const r = await fetch(`${url}&origin=*`, { signal: AbortSignal.timeout(12000), referrerPolicy: 'no-referrer', credentials: 'omit' });
    if (r.ok) return r.json();
    const after = Number(r.headers.get('retry-after')) || 5;
    if (r.status !== 429 && r.status !== 503) throw new Error(`the dictionary answered ${r.status}`);
    if (go || after > 10) throw new Busy();
    await wait(after * 1000);
  }
};

/** A language chosen over the guess, for as long as the app runs: a French article's next word is French too. */
const chosen = new Map<string, string>();
let seq = 0;

export function openLookUp(words: Words, language?: string): void {
  if (!isLookable(words.text)) return;
  const mine = ++seq;
  if (language !== undefined) chosen.set(words.path, language);
  const said = language ?? chosen.get(words.path);
  useLook.setState({ ...SHUT, words });
  const again = (l: string | undefined) => lookUp(words.text, ask, { book: words.book, context: words.context, language: l });
  void (async () => {
    // (the language picked for a page is a guess for its next word: not there, and it is asked as any word is)
    const found = (await again(said)) ?? (said !== undefined && language === undefined ? await again(undefined) : null);
    if (mine !== seq) return;
    useLook.setState(found?.entries.length ? { status: 'found', found, has: inDeck(found.entries[0]!) } : { status: 'none' });
    if (found?.entries.length && useApp.getState().vocabAuto && !useLook.getState().has) addWord();
  })().catch((e: unknown) => {
    console.error(e);
    if (mine === seq) useLook.setState({ status: e instanceof Busy ? 'busy' : 'offline' });
  });
}
export function closeLookUp(): void { seq++; if (useLook.getState().words) useLook.setState(SHUT); }

// ── the card ──
const inDeck = (e: Entry): boolean => { const d = docsOf([vocabDeck()])[0]?.[1]; return !!d && cardOf(d.blocks, e.word) >= 0; };
const picked = (): { entry: Entry; sense: Sense } | null => {
  const { found, pick: [e, s] } = useLook.getState();
  const entry = found?.entries[e], sense = entry?.senses[s];
  return entry && sense ? { entry, sense } : null;
};
const bothWays = (d: Doc): boolean => meta(d).defaultCard === 'bidir';

/** The card of the sense picked, put at the end of the vocab deck, which is made when there is none. */
export function addWord(): void {
  const vault = currentVault();
  const at = picked();
  const { words, found, has } = useLook.getState();
  if (!vault || !at || !words || !found || has) return;
  useLook.setState({ has: true });
  void (async () => {
    let deck = vocabDeck();
    if (!vault.documents().includes(deck)) deck = await vault.createDoc('', 'deck', deck.replace(/\.md$/, ''));
    let text = '';
    await vault.update(deck, (doc) => {
      if (cardOf(doc.blocks, at.entry.word) >= 0) return;
      text = vocabCard(at.entry, at.sense, words.context, words.text, bothWays(doc));
      doc.blocks.push({ kind: 'card', text, sched: { tags: [languageTag(found.language)] } });
    });
    if (useLook.getState().words !== words) return;
    useLook.setState({ undo: async () => {
      await vault.update(deck, (doc) => { const i = doc.blocks.map((b) => b.kind === 'card' && b.text === text).lastIndexOf(true); if (i >= 0) doc.blocks.splice(i, 1); });
      if (useLook.getState().words === words) useLook.setState({ has: false, undo: null });
    } });
  })().catch((e: unknown) => { useLook.setState({ has: false }); failed('add the card')(e); });
}

/** Another sense: a card made here is made again of it. */
export function pickSense(entry: number, sense: number): void {
  const { found, undo, words } = useLook.getState();
  const e = found?.entries[entry];
  if (!e) return;
  useLook.setState({ pick: [entry, sense] });
  if (!undo) { useLook.setState({ has: inDeck(e) }); return; }
  void undo().then(() => { if (useLook.getState().words !== words) return; useLook.setState({ has: inDeck(e) }); addWord(); }).catch(failed('change the card'));
}
export function pickDeck(path: string): void {
  useApp.getState().setVocabDeck(path);
  const at = picked();
  if (at) useLook.setState({ has: inDeck(at.entry) });
}

// ── what the readers offer ──
/** The rows of a right-click's menu, and of a highlight's. */
export const lookUpRows = (words: Words): PopItem[] => [
  ...(isLookable(words.text) ? [{ label: 'look up', act: 'lookup', run: () => openLookUp(words) }] : []),
  // (a phone's menu is short: what the dictionary has is not searched for as well)
  ...(isLookable(words.text) && useApp.getState().mobile ? [] : [{ label: 'search the web', act: 'web', run: () => openWeb(lookupUrl('web', words.text)) }]),
  { label: 'search scholar', act: 'scholar', run: () => openWeb(lookupUrl('scholar', words.text)) },
];
let live: (() => void) | null = null;
function onKey(e: KeyboardEvent): void {
  if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.key !== 'd' || !live) return;
  const el = e.target as HTMLElement | null;
  if (el?.isContentEditable || /^(input|textarea|select)$/i.test(el?.tagName ?? '')) return;
  // (ahead of a session's `d`, which dismisses: with words in hand it is about them)
  e.preventDefault();
  e.stopPropagation();
  live();
}
if (typeof window !== 'undefined') window.addEventListener('keydown', onKey, true);

/**
 * `look up` for the words chosen in a reader; null when they are too many for a dictionary. With nothing chosen yet it
 * is offered too: a finger's menu is told what there is before there are words.
 */
export function useLookUp(sel: Selection | null, done: () => void, book?: string): SelAct | null {
  const now = useRef({ sel, done, book });
  now.current = { sel, done, book };
  const can = !sel || isLookable(sel.text);
  const act = useMemo(() => ({ id: 'lookup', title: 'look up', run: () => {
    const { sel: s, done: end, book: b } = now.current;
    if (!s) return;
    end();
    openLookUp({ text: s.text, path: s.path, context: s.context, rect: s.rect, book: b });
  } }), []);
  useEffect(() => {
    if (!sel || !can) return;
    live = act.run;
    return () => { if (live === act.run) live = null; };
  }, [sel, can, act]);
  return can ? act : null;
}
