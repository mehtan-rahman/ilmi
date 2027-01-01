// @vitest-environment jsdom
// What a reader offers of the words chosen under a finger goes into the
// system's menu: the device is told as the finger comes down on that
// reader's words, hears nothing of them elsewhere, and what is pressed there
// runs as it stands then. Where the menu cannot take them, the reader is told
// to keep its bar.

import { act, createElement, useRef, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useApp } from '../store.js';

const asked: { acts: { id: string; acts?: { id: string }[] }[]; typed: boolean }[] = [];
let held = true;
vi.mock('@tauri-apps/api/core', () => ({ invoke: async (cmd: string, a: never) => { if (cmd !== 'selection_menu') return null; asked.push(a); return { held }; } }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const ran: string[] = [];
let One: ((p: { name: string; word: string }) => ReactElement) | null = null;
async function mount(names: string[], word = '') {
  const { useSelectionMenu } = await import('../selectionMenu.js');
  One ??= ({ name, word: w }: { name: string; word: string }) => {
    const el = useRef<HTMLDivElement>(null);
    const inMenu = useSelectionMenu(el, [{ id: 'card', title: 'card', run: () => ran.push(name + w) }, { id: 'format', title: 'format', acts: [{ id: 'strong', title: 'bold', run: () => ran.push(`${name} bold`) }] }], name === 'note');
    return createElement('div', null, createElement('p', { ref: el, id: name }, 'words'), inMenu ? null : createElement('i', { className: 'bar' }));
  };
  await act(async () => { root.render(names.map((n) => createElement(One!, { key: n, name: n, word }))); });
}
const down = (sel: string) => host.querySelector(sel)!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
const press = (id: string) => (window as unknown as { __selact(id: string): void }).__selact(id);
const last = () => asked[asked.length - 1]!;

beforeEach(() => {
  vi.resetModules(); One = null; asked.length = 0; ran.length = 0; held = true;
  useApp.setState({ mobile: true });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });
const fresh = async () => { (await import('../store.js')).useApp.setState({ mobile: true }); };

describe('the menu over words chosen under a finger', () => {
  it('has what the reader under the finger offers, nothing elsewhere, and runs it as it is then', async () => {
    await fresh();
    await mount(['book', 'note']);
    expect(host.querySelectorAll('.bar')).toHaveLength(0);
    down('#book');
    expect(last()).toMatchObject({ acts: [{ id: 'card' }, { id: 'format', acts: [{ id: 'strong' }] }], typed: false });
    press('card');
    await mount(['book', 'note'], ' later');
    press('card');
    down('#note');
    expect(last().typed).toBe(true);
    press('strong');
    expect(ran).toEqual(['book', 'book later', 'note bold']);
    host.appendChild(document.createElement('input'));
    down('input');
    expect(last().acts).toEqual([]);
    press('card');
    expect(ran).toHaveLength(3);
  });

  it('a reader that goes takes its own with it', async () => {
    await fresh();
    await mount(['book', 'note']);
    down('#note');
    await mount(['book']);
    expect(last().acts).toEqual([]);
  });

  it('where the system’s menu cannot have them the bar stays', async () => {
    held = false;
    await fresh();
    await mount(['book']);
    expect(host.querySelectorAll('.bar')).toHaveLength(1);
  });
});
