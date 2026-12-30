// A book in EPUB in a collection (milestone 99): one document, the file
// whole and never written, its state in `reading.json`, a note attached by
// naming it. Over the store the app has, out to a folder and back.

import { promises as fsp } from 'node:fs';
import os from 'node:os';
import { join as at } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { meta, parsePlace, setField } from '../../format/index.js';
import { docItems, advanceRead } from '../../schedule/index.js';
import { memStore } from '../mem-store.js';
import { nodeFs } from '../node-fs.js';
import { exportFolder, importFolder, storeFs, Vault } from '../index.js';

const FILE = fileURLToPath(new URL('../../import/__tests__/epub/three-chapters.epub', import.meta.url));
const ROOT = '/c';
const NOW = new Date('2026-12-30T12:00:00');
const same = (a: Uint8Array, b: Uint8Array): boolean => Buffer.from(a).equals(Buffer.from(b));

let bytes: Uint8Array;
let vault: Vault;
beforeEach(async () => {
  bytes = new Uint8Array(await fsp.readFile(FILE));
  vault = await Vault.open(storeFs(memStore(), ROOT), ROOT);
});
afterEach(() => vault.close());

const add = async (title = 'The Small Book', dir = 'books'): Promise<string> => {
  if (!vault.tree.some((n) => n.name === 'books')) await vault.createFolder('', 'books');
  return vault.addAlone(dir, 'epub', { title, bytes, today: '2026-12-30' });
};

describe('a book in EPUB', () => {
  it('lands whole, one document, a source in the queue; nothing beside it takes its name', async () => {
    const path = await add();
    expect(path).toBe('books/The Small Book.epub');
    expect(vault.alone()).toEqual([path]);
    expect(vault.documents()).toEqual([]);
    expect(vault.tree[0]).toMatchObject({ kind: 'folder', children: [{ kind: 'doc', name: 'The Small Book', path, bare: true }] });
    expect(await vault.pagesOf(path)).toBeNull();
    const { doc } = await vault.read(path);
    expect(doc.blocks).toEqual([]);
    expect(meta(doc)).toMatchObject({ type: 'source', epub: 'The Small Book.epub', read: { due: '2026-12-30', reps: 0 } });
    expect(same(await vault.fs.readBytes(vault.abs(path)), bytes)).toBe(true);
    expect(await add()).toBe('books/The Small Book 2.epub');
  });

  it('keeps a title its file name cannot hold', async () => {
    const path = await add('Kalila: the ring-dove');
    expect(path).toBe('books/Kalila the ring-dove.epub');
    expect(meta((await vault.read(path)).doc).title).toBe('Kalila: the ring-dove');
    expect(vault.aloneState(path)).toMatchObject({ title: '"Kalila: the ring-dove"' });
  });

  it('its place is its own field, and survives a rename, a move and a delete undone; the file is never written', async () => {
    const path = await add();
    await vault.createDoc('', 'note', 'on it');
    await vault.update('on it.md', (d) => setField(d, 'pdf', 'books/The Small Book.epub'));
    await vault.update(path, (d) => setField(d, 'place', { at: parsePlace('3:2:40')!, pct: 34 }));
    expect(vault.aloneState(path)?.place).toBe('at=3:2:40 pct=34');
    const to = await vault.move(await vault.rename(path, 'small'), '');
    expect(to).toBe('small.epub');
    expect(meta((await vault.read(to)).doc).place).toEqual({ at: { chapter: 3, paragraph: 2, letter: 40 }, pct: 34 });
    expect(meta((await vault.read('on it.md')).doc).pdf).toBe('small.epub');
    const gone = await vault.remove(to);
    expect(vault.alone()).toEqual([]);
    await vault.restore(gone);
    expect(vault.aloneState(to)?.place).toBe('at=3:2:40 pct=34');
    expect(same(await vault.fs.readBytes(vault.abs(to)), bytes)).toBe(true);
  });

  it('goes out to a folder and comes back byte for byte, its state with it', async () => {
    const path = await add('Small: a book');
    await vault.update(path, (d) => { setField(d, 'place', { at: parsePlace('2:1:0')!, pct: 3 }); setField(d, 'shelf', { on: 'reading' }); });
    await vault.setOrder('books', ['Small a book.epub']);
    const dir = await fsp.mkdtemp(at(os.tmpdir(), 'ilmi-epub-'));
    try {
      await exportFolder(vault.fs, ROOT, nodeFs, dir);
      expect(same(new Uint8Array(await fsp.readFile(at(dir, path))), bytes)).toBe(true);
      const fs = storeFs(memStore(), ROOT);
      await importFolder(nodeFs, dir, fs, ROOT);
      const back = await Vault.open(fs, ROOT);
      expect(back.alone()).toEqual([path]);
      expect(back.aloneState(path)).toEqual(vault.aloneState(path));
      expect(back.order.books).toEqual(['Small a book.epub']);
      expect(same(await fs.readBytes(back.abs(path)), bytes)).toBe(true);
      await back.close();
    } finally { await fsp.rm(dir, { recursive: true, force: true }); }
  });

  it('is read in hundredths: on its cadence while some is left, and at its end', async () => {
    const path = await add();
    const { doc } = await vault.read(path);
    expect(docItems(path, doc, NOW)).toMatchObject([{ kind: 'read', pos: 0, total: 100 }]);
    setField(doc, 'place', { at: parsePlace('3:2:40')!, pct: 34 });
    expect(docItems(path, doc, NOW)).toMatchObject([{ kind: 'read', pos: 34, total: 100 }]);
    const ivl = meta(doc).read!.ivl;
    for (let i = 0; i < 3; i++) advanceRead(doc, 'on', NOW);
    expect(meta(doc).read).toMatchObject({ ivl, reps: 3 });
    expect(meta(doc).read!.pos).toBeUndefined();
    expect(meta(doc).place?.pct).toBe(34);
  });
});
