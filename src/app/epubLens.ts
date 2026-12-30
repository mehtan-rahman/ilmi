// The lens over a book in EPUB (`EpubReader.tsx`), as the rest of the app reaches
// it: sent to a place (a passage the session comes to, a row of the
// inspector), and told that the day's reading ends where it stands.

import type { PlaceRange } from '../format/index.js';
import { openNode } from './vault.js';

export interface TextLens {
  /** To some words, lit: a jump, with the way back. */
  go(r: PlaceRange): void;
  /** The place in view is the place read to, written. */
  readHere(): Promise<void>;
  /** Its contents opened, down the side. */
  contents(): void;
}

const lenses = new Map<string, TextLens[]>();
const wanted = new Map<string, PlaceRange>();

export function addTextLens(id: string, lens: TextLens): () => void {
  lenses.set(id, [...(lenses.get(id) ?? []), lens]);
  const r = wanted.get(id);
  if (r) { wanted.delete(id); lens.go(r); }
  return () => { lenses.set(id, (lenses.get(id) ?? []).filter((l) => l !== lens)); };
}
const lensOf = (id: string): TextLens | undefined => lenses.get(id)?.at(-1);

/** Go to some words of the book at `id`: where it is open, else once it is; `open` opens it. */
export function goInText(id: string, r: PlaceRange, open = true): void {
  const lens = lensOf(id);
  if (lens) { lens.go(r); return; }
  wanted.set(id, r);
  if (open) openNode(id);
}

/** The contents of the book at `id`, where it is open. */
export const showContents = (id: string): void => lensOf(id)?.contents();

export const readHere = (id: string): Promise<void> => lensOf(id)?.readHere() ?? Promise.resolve();
