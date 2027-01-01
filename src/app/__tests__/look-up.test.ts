// @vitest-environment jsdom
// A word looked up over the page: the panel, and the card it makes in the vocab deck.

import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Doc } from '../../format/index.js';
import pages from '../../lookup/__tests__/pages.json' with { type: 'json' };

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const docs = vi.hoisted(() => new Map<string, unknown>());
const asked = vi.hoisted(() => ({ system: [] as string[] }));
vi.mock('@tauri-apps/api/core', async (orig) => ({ ...(await orig<typeof import('@tauri-apps/api/core')>()), invoke: async (cmd: string, a?: { text?: string }) => { if (cmd === 'look_up') asked.system.push(a!.text!); return null; } }));
vi.mock('../vault.js', async (orig) => ({
  ...(await orig<typeof import('../vault.js')>()),
  docsOf: (ps: readonly string[]) => ps.flatMap((p) => (docs.has(p) ? [[p, docs.get(p)]] : [])),
  currentVault: () => ({
    documents: () => [...docs.keys()],
    createDoc: async (dir: string, _type: string, name: string) => { const p = `${dir}${name}.md`; docs.set(p, { blocks: [] }); return p; },
    update: async (p: string, fn: (d: Doc) => void) => { fn(docs.get(p) as Doc); return { doc: docs.get(p) }; },
  }),
}));

const { LookUpPanel } = await import('../LookUpPanel.js');
const { closeLookUp, dictionary, lookUpRows, openLookUp, useLook } = await import('../lookup.js');
const { useApp } = await import('../store.js');

const P = pages as Record<string, string>;
let asks = 0;
const get = async (url: string): Promise<unknown> => {
  asks++;
  const q = new URL(url).searchParams;
  return q.get('action') === 'query' ? { query: { pages: q.get('titles')!.split('|').map((title) => ({ title, ...(P[title] ? {} : { missing: true }) })) } } : P[q.get('page')!] ? { parse: { text: P[q.get('page')!] } } : {};
};
const rect = { left: 40, right: 90, top: 100, bottom: 120 };
const settle = async () => { for (let i = 0; i < 12; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const q = (s: string) => document.querySelector<HTMLElement>(s);
const press = async (el: HTMLElement | null) => { await act(async () => { el!.click(); }); await settle(); };
const look = async (text: string, more: object = {}) => { await act(async () => { openLookUp({ text, path: 'a.epub', rect, ...more }); }); await settle(); };
const cards = () => ((docs.get('vocab.md') as Doc | undefined)?.blocks ?? []).flatMap((b) => (b.kind === 'card' ? [[b.text, b.sched?.tags?.join()]] : []));

let root: Root;
beforeEach(() => {
  docs.clear(); asks = 0; asked.system.length = 0;
  dictionary.get = get;
  useApp.setState({ vocabDeck: 'vocab.md', vocabAuto: false, mobile: false, phone: false });
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  act(() => root.render(createElement(LookUpPanel)));
});
afterEach(() => { act(() => { closeLookUp(); root.unmount(); }); document.body.replaceChildren(); });

describe('the panel', () => {
  it('has the word as a dictionary writes it, what form was chosen, and its senses', async () => {
    await look('يكتبون');
    expect(q('.lk-word')!.textContent).toBe('كَتَبَ');
    expect(q('.lk-read')!.textContent).toBe('kataba');
    expect(q('.lk-form')!.textContent).toBe('يكتبون third-person masculine plural non-past active indicative');
    expect(q('.lk-sense')!.getAttribute('aria-pressed')).toBe('true');
  });
  it('closes by esc and by a press beside it, not by one in it', async () => {
    await look('كتاب');
    act(() => { q('.lk-head')!.dispatchEvent(new Event('pointerdown', { bubbles: true })); });
    expect(q('.look')).not.toBeNull();
    act(() => { document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })); });
    expect(q('.look')).toBeNull();
    await look('كتاب');
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(q('.look')).toBeNull();
  });
  it('a passage is not looked up, and its menu offers the web', async () => {
    await look('We three here are gentlemen, and let everything be');
    expect(q('.look')).toBeNull();
    const rows = (text: string) => lookUpRows({ text, path: 'a', rect }).map((r) => r.label);
    expect(rows('We three here are gentlemen')).toEqual(['search the web', 'search scholar']);
    expect(rows('gentlemen')).toEqual(['look up', 'search the web', 'search scholar']);
    useApp.setState({ mobile: true });
    expect(rows('gentlemen')).toEqual(['look up', 'search scholar']);
  });
  it('an answer that comes after the panel is shut, or after another word, is not shown', async () => {
    let free: (v: unknown) => void = () => {};
    dictionary.get = () => new Promise((r) => { free = r; });
    await act(async () => openLookUp({ text: 'zzz', path: 'a', rect }));
    act(() => closeLookUp());
    free({ query: { pages: [] } });
    await settle();
    expect(useLook.getState().words).toBeNull();
  });
  it('with no connection says so, asks again, and on a device offers its own dictionary', async () => {
    useApp.setState({ mobile: true });
    dictionary.get = async () => { throw new Error('offline'); };
    await look('madrasa');
    expect(q('.lk-none')!.textContent).toBe('no connection to the dictionary');
    dictionary.get = get;
    await press(q('.lk-add'));
    expect(q('.lk-none')!.textContent).toBe('not in the dictionary');
    await press(q('[data-act="system"]'));
    expect(asked.system).toEqual(['madrasa']);
    expect(q('.look')).toBeNull();
  });
});

describe('its card', () => {
  it('goes into the vocab deck, made when there is none, tagged by its language; undo takes it back', async () => {
    await look('والكتاب', { context: 'قرأ الرسالة والكتاب في يوم.' });
    expect(cards()).toEqual([]);
    await press(q('.lk-add'));
    expect(cards()).toEqual([['كِتَاب :: book\nnoun, kitāb, masculine, plural كُتُب kutub\nقرأ الرسالة والكتاب في يوم.', 'arabic']]);
    expect(q('.lk-has')).not.toBeNull();
    await press(q('.lk-undo'));
    expect(cards()).toEqual([]);
    expect(q('.lk-add')!.textContent).toContain('add card');
  });
  it('is of the sense pressed, and is made again when another is', async () => {
    await look('كتاب');
    const at = (i: number) => document.querySelectorAll<HTMLElement>('.lk-sense')[i]!;
    await press(at(1));
    await press(q('.lk-add'));
    expect(cards()[0]![0]).toMatch(/^كِتَاب :: letter, note/);
    await press(at(0));
    expect(cards().map((c) => c[0]!.split('\n')[0])).toEqual(['كِتَاب :: book']);
  });
  it('is not made twice, and a word that has one says so', async () => {
    await look('كتاب');
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' })); window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' })); });
    await settle();
    expect(cards()).toHaveLength(1);
    act(() => closeLookUp());
    await look('وَالْكِتَابُ');
    expect(q('.lk-has')).not.toBeNull();
    expect(q('.lk-undo')).toBeNull();
  });
  it('is made by itself when every word is to have one', async () => {
    useApp.setState({ vocabAuto: true });
    await look('Hunde', { book: 'de' });
    expect(cards()).toEqual([['Hund :: dog, hound\nnoun, masculine, genitive Hundes, plural Hunde, diminutive Hündchen', 'german']]);
    act(() => closeLookUp());
    await look('Hund', { book: 'de' });
    expect(cards()).toHaveLength(1);
  });
});
