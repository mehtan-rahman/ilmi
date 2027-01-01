// What can be done with words chosen under a finger goes into the system's own
// menu over them (copy, look up, translate), at its start (in words being typed
// after cut, copy and paste): one menu, and never
// a bar of the page's under it (`SelectionMenu.swift`). A reader says what it
// offers with `useSelectionMenu`; the device is told as a finger comes down on
// that reader's words, before there is a menu to build. Where the system's
// menu cannot take them (`held` false: a desktop, iOS 15) the reader shows its
// bar as before.

import { invoke } from '@tauri-apps/api/core';
import { useEffect, useRef, type RefObject } from 'react';
import { create } from 'zustand';
import { usePlugins } from '../plugins/index.js';
import type { Selection } from '../plugins/api.js';
import { useApp } from './store.js';

export interface SelAct { id: string; title: string; run?(): void; acts?: SelAct[] }
interface Offer { el(): HTMLElement | null; acts: SelAct[]; typed: boolean }

const offers = new Set<Offer>();
const useHeld = create<{ held: boolean }>(() => ({ held: false }));
let now: Offer | null = null;
let told = '';

const plain = (acts: readonly SelAct[]): unknown[] => acts.map((a) => ({ id: a.id, title: a.title, ...(a.acts ? { acts: plain(a.acts) } : {}) }));
const flat = (acts: readonly SelAct[]): SelAct[] => acts.flatMap((a) => (a.acts ? flat(a.acts) : [a]));

function tell(offer: Offer | null): void {
  now = offer;
  const ask = { acts: plain(offer?.acts ?? []), typed: offer?.typed ?? false };
  const said = JSON.stringify(ask);
  if (said === told) return;
  told = said;
  void invoke('selection_menu', ask).catch(() => {});
}
const offerAt = (n: Node | null): Offer | null => [...offers].find((o) => o.el()?.contains(n)) ?? null;

let begun = false;
function begin(): void {
  if (begun) return;
  begun = true;
  (window as unknown as { __selact?: (id: string) => void }).__selact = (id) => flat(now?.acts ?? []).find((a) => a.id === id)?.run?.();
  document.addEventListener('pointerdown', (e) => tell(offerAt(e.target as Node)), true);
  // (chosen with no finger on the words: select all, a handle carried)
  document.addEventListener('selectionchange', () => { const s = getSelection(); if (s && !s.isCollapsed) tell(offerAt(s.anchorNode)); });
  void invoke<{ held: boolean } | null>('selection_menu', { acts: [], typed: false }).then((r) => useHeld.setState({ held: r?.held === true }), () => {});
}

/** (the checks) What the system's menu has of the page's now. */
export const selectionActs = (): string[] => (useHeld.getState().held ? flat(now?.acts ?? []).map((a) => a.id) : []);

/** A plugin's actions on what is chosen, for the menu. */
export function usePluginActs(sel: Selection | null, done: () => void): SelAct[] {
  const host = usePlugins();
  return host && sel ? host.actionsFor(sel).map((a) => ({ id: `plugin:${a.id}`, title: a.name, run: () => { host.runAction(a.id, sel); done(); } })) : [];
}

/** What a reader whose words lie in `el` offers of what is chosen. Says whether the system's menu has it, and no bar is wanted. */
export function useSelectionMenu(el: RefObject<HTMLElement | null>, acts: SelAct[], typed = false): boolean {
  const mobile = useApp((s) => s.mobile);
  const held = useHeld((s) => s.held);
  const offer = useRef<Offer>({ el: () => el.current, acts, typed });
  useEffect(() => { Object.assign(offer.current, { acts, typed }); if (now === offer.current) tell(now); });
  useEffect(() => {
    if (!mobile) return;
    const o = offer.current;
    begin();
    offers.add(o);
    return () => { offers.delete(o); if (now === o) tell(null); };
  }, [mobile]);
  return mobile && held;
}
