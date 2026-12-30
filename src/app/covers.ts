// The covers of the books on the shelf (milestone 98): small pictures kept
// in the collection, `.ilmi/covers/<sha256>.jpg`, named by what they hold,
// so a device that has not fetched a book still shows it and the same cover
// made twice is one file. One is made from a PDF's first page, an EPUB's own
// cover, or a picture chosen by hand; and what its spine is drawn from
// (`spine.ts`) is read off it, once.

import { useEffect, useSyncExternalStore } from 'react';
import type { Vault } from '../vault/index.js';
import { acquirePdf } from './bookPdf.js';
import type { PDFDocumentProxy } from './pdfjs.js';
import { lookOf, type Look } from './spine.js';
import { useApp } from './store.js';
import { currentVault } from './vault.js';

export const COVERS_DIR = '.ilmi/covers';
export const coverPath = (hash: string): string => `${COVERS_DIR}/${hash}.jpg`;
/** How tall a cover is kept: enough for the largest it is shown, twice over. */
const KEPT_H = 640;
const LOOK = { width: 90, height: 135 };

// ── kept ─────────────────────────────────────────────────────────

const toHex = (b: ArrayBuffer): string => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

/** A drawn picture put away; its name. */
async function keep(vault: Vault, canvas: HTMLCanvasElement): Promise<string> {
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/jpeg', 0.86));
  if (!blob) throw new Error('no picture');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const hash = toHex(await crypto.subtle.digest('SHA-256', bytes));
  const abs = vault.abs(coverPath(hash));
  if (!(await vault.fs.stat(abs))) {
    await vault.fs.mkdir(vault.abs(COVERS_DIR));
    await vault.fs.writeBytes(abs, bytes);
  }
  return hash;
}

/** A picture's bytes made a cover, no taller than one is kept. Rejects for what is not a picture. */
export async function keepPicture(bytes: Uint8Array): Promise<string> {
  const vault = currentVault();
  if (!vault) throw new Error('no collection open');
  const img = await decode(new Blob([bytes as BlobPart]));
  const k = Math.min(1, KEPT_H / img.naturalHeight);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.naturalWidth * k));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * k));
  const cx = canvas.getContext('2d')!;
  // a picture with nothing behind it lies on paper
  cx.fillStyle = '#fff';
  cx.fillRect(0, 0, canvas.width, canvas.height);
  cx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return keep(vault, canvas);
}

async function decode(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } catch { throw new Error('not a picture'); } finally { URL.revokeObjectURL(url); }
}

/** Whether a page has nothing on it: every pixel near the first. */
export function blankPage({ data }: { data: ArrayLike<number> }): boolean {
  for (let i = 0; i < data.length; i += 4) for (let k = 0; k < 3; k++) if (Math.abs(data[i + k]! - data[k]!) > 24) return false;
  return true;
}

/** A flyleaf or two may come before the title. */
const LEAVES = 3;

/** A PDF's first page with something on it as its cover; null when none has, or it will not draw. */
export async function firstPage(pdf: PDFDocumentProxy): Promise<string | null> {
  const vault = currentVault();
  if (!vault) return null;
  try {
    for (let n = 1; n <= Math.min(LEAVES, pdf.numPages); n++) {
      const page = await pdf.getPage(n);
      const viewport = page.getViewport({ scale: KEPT_H / page.getViewport({ scale: 1 }).height });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      // the print intent draws without animation frames, which WebKit holds back in a covered window
      await page.render({ canvas, viewport, intent: 'print' }).promise;
      if (!blankPage(canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height))) return await keep(vault, canvas);
    }
    return null;
  } catch (e) { console.error('first page', e); return null; }
}

/** The cover of the PDF at vault-relative `rel`, and how many pages it has. */
export async function coverOf(rel: string): Promise<{ hash: string | null; pages: number }> {
  const held = acquirePdf(rel);
  try {
    const pdf = await held.promise;
    return { hash: await firstPage(pdf), pages: pdf.numPages };
  } finally { held.release(); }
}

// ── shown ────────────────────────────────────────────────────────

/** A cover as it is drawn: its address, and what its spine is made of. */
export interface Shown { url: string; look: Look }

let of: Vault | null = null;
const shown = new Map<string, Shown | null>();
const asked = new Set<string>();
const listeners = new Set<() => void>();
const subscribe = (fn: () => void): (() => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

/** Another collection's covers are let go. */
function settle(vault: Vault | null): void {
  if (vault === of) return;
  for (const s of shown.values()) if (s) URL.revokeObjectURL(s.url);
  shown.clear();
  asked.clear();
  of = vault;
}

async function read(vault: Vault, hash: string): Promise<Shown | null> {
  try {
    const blob = new Blob([await vault.fs.readBytes(vault.abs(coverPath(hash))) as BlobPart], { type: 'image/jpeg' });
    const img = await decode(blob);
    const canvas = document.createElement('canvas');
    canvas.width = LOOK.width;
    canvas.height = LOOK.height;
    const cx = canvas.getContext('2d', { willReadFrequently: true })!;
    cx.drawImage(img, 0, 0, LOOK.width, LOOK.height);
    const look = lookOf(cx.getImageData(0, 0, LOOK.width, LOOK.height));
    return { url: URL.createObjectURL(blob), look: { ...look, ratio: img.naturalWidth / img.naturalHeight } };
  } catch { return null; }
}

/** Covers asked for are read together and told of once, so a shelf of a hundred is drawn once and not a hundred times. */
let batch: string[] = [];
function ask(vault: Vault, hash: string): void {
  if (asked.has(hash)) return;
  asked.add(hash);
  batch.push(hash);
  if (batch.length > 1) return;
  queueMicrotask(() => {
    const now = batch;
    batch = [];
    void Promise.all(now.map(async (h) => [h, await read(vault, h)] as const)).then((all) => {
      if (of !== vault) { for (const [, s] of all) if (s) URL.revokeObjectURL(s.url); return; }
      for (const [h, s] of all) {
        shown.set(h, s);
        // not here yet (it comes with a sync): asked again the next time it is drawn
        if (!s) asked.delete(h);
      }
      version++;
      for (const fn of [...listeners]) fn();
    });
  });
}
let version = 0;

/** The covers named, those read so far; `ready` once every one has been looked for, so nothing is drawn one way and then another. */
export function useCovers(hashes: readonly string[]): { of(hash: string | undefined): Shown | null; ready: boolean } {
  const vault = currentVault();
  useSyncExternalStore(subscribe, () => version);
  const key = hashes.join();
  // one that was not here is asked for again when a sync has brought something
  const docs = useApp((s) => s.docs);
  useEffect(() => {
    settle(vault);
    if (vault) for (const h of key ? key.split(',') : []) ask(vault, h);
  }, [vault, key, docs]);
  return { of: (h) => (h && of === vault ? shown.get(h) ?? null : null), ready: !hashes.length || (of === vault && hashes.every((h) => shown.has(h))) };
}
