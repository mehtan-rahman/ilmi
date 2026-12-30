// @vitest-environment jsdom
// What is written on a sheet reaches the store whole: before the store's own
// ink had come to the sheet, just before its book was left, and when the
// store would not take it at first. The canvas and the store are stand-ins.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InkStroke } from '../../vault/index.js';

/** What the native side holds of a sheet: its strokes' names, and whether the page has them. */
const native = new Map<string, { strokes: string[]; dirty: boolean }>();
const stroke = (n: string): InkStroke => ({ stroke: n, at: n.charCodeAt(0), data: n });

vi.mock('@tauri-apps/api/core', () => ({
  invoke: async (cmd: string, a: { sheet: string; names: string[]; drawing: string }) => {
    if (cmd === 'ink_split') return a.drawing.split(' ').filter(Boolean).map(stroke);
    const s = native.get(a.sheet);
    if (cmd === 'ink_take') {
      if (!s?.dirty) return { strokes: s?.strokes.length ?? 0, drawing: null };
      s.dirty = false;
      return { strokes: s.strokes.length, drawing: `${s.strokes.join(' ')} ` };
    }
    if (cmd === 'ink_fill') { native.set(a.sheet, { strokes: [...a.names], dirty: false }); return { took: true }; }
    return null;
  },
}));
const { addSurface, fillSheet, keep, settled } = await import('../ink.js');

const { useApp } = await import('../store.js');

const SHEET = 'p.abc.1';
let store: InkStroke[] = [];
let refuse = 0;
const paper = {
  name: 'p. 1',
  read: async () => [...store],
  write: async (now: InkStroke[]) => { if (refuse > 0) { refuse--; throw new Error('busy'); } store = now; return { added: 1, removed: 0 }; },
};
const surface = { host: () => null, paper: (s: string) => (s === SHEET ? paper : null), kept: async () => {} };
const write = (...names: string[]) => { native.set(SHEET, { strokes: [...(native.get(SHEET)?.strokes ?? []), ...names], dirty: true }); };
const names = () => store.map((s) => s.stroke).join('');
const bytes = async () => new Uint8Array();

let off: () => void = () => {};
beforeEach(async () => { useApp.setState({ mobile: true }); native.clear(); store = []; refuse = 0; off = addSurface(surface); await fillSheet(SHEET, paper, bytes, true, true); });
afterEach(() => { off(); vi.useRealTimers(); });

describe('what is written on a sheet', () => {
  it('takes nothing of the store\'s with it when it was written before the store\'s ink came', async () => {
    store = [stroke('a'), stroke('b')];
    write('c');
    await keep(SHEET);
    expect(names()).toBe('abc');
    write('d');
    await keep(SHEET);
    expect(names()).toBe('abcd');
  });

  it('is filled with what it lacks after such a keep, and an erasure is one from then on', async () => {
    store = [stroke('a')];
    write('c');
    await keep(SHEET);
    await fillSheet(SHEET, paper, bytes, true);
    expect(native.get(SHEET)!.strokes).toEqual(['a', 'c']);
    native.set(SHEET, { strokes: ['c'], dirty: true });
    await keep(SHEET);
    expect(names()).toBe('c');
  });

  it('is kept when its book was left before it was asked for', async () => {
    write('c');
    off();
    await keep(SHEET);
    expect(names()).toBe('c');
  });

  it('is not overwritten by a fill that began while it was being kept', async () => {
    write('c');
    void keep(SHEET);
    void fillSheet(SHEET, paper, bytes, true);
    await settled();
    expect(names()).toBe('c');
    expect(native.get(SHEET)!.strokes).toEqual(['c']);
  });

  it('is tried again when the store did not take it', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    refuse = 1;
    write('c');
    await keep(SHEET);
    expect(names()).toBe('');
    await vi.advanceTimersByTimeAsync(1100);
    expect(names()).toBe('c');
  });

  it('is on its page when that is filled anew before the store took it', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    refuse = 1;
    write('c');
    await keep(SHEET);
    native.clear();
    await fillSheet(SHEET, paper, bytes, true, true);
    expect(names()).toBe('c');
    expect(native.get(SHEET)!.strokes).toEqual(['c']);
  });
});
