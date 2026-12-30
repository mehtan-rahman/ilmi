// How a book in EPUB is set (milestone 100): its pages turned or scrolled,
// one choice for every book, and its face, size, spacing and margins, a set
// for the books read left to right and one for those read right to left.
// Kept as the tweaks are, on the device.

export type Move = 'turn' | 'scroll';
export type Lead = 'tight' | 'normal' | 'loose';
export type Margin = 'narrow' | 'normal' | 'wide';
export interface TypeSet { face: string; size: number; lead: Lead; margin: Margin }
export interface BookType { move: Move; ltr: TypeSet; rtl: TypeSet }
export type Script = 'ltr' | 'rtl';

export const MOVES: Move[] = ['turn', 'scroll'];
export const LEADS: Record<Script, Record<Lead, number>> = {
  ltr: { tight: 1.38, normal: 1.55, loose: 1.75 },
  rtl: { tight: 1.6, normal: 1.8, loose: 2.05 },
};
/** How wide a column is at the script's own size, px: it widens with the type. */
export const MARGINS: Record<Margin, number> = { narrow: 640, normal: 560, wide: 470 };
export const SIZE_MIN = 13;
export const SIZE_MAX = 32;
const AR = '"Book Naskh"';
export const FACES: Record<Script, Record<string, string>> = {
  ltr: {
    'source serif': `"Source Serif 4 Variable", ${AR}, serif`,
    literata: `"Literata Variable", ${AR}, serif`,
    garamond: `"Book Garamond", "Book Garamond Ext", ${AR}, serif`,
    'plex sans': '"IBM Plex Sans", "Book Plex Arabic", sans-serif',
  },
  rtl: {
    naskh: `${AR}, "Source Serif 4 Variable", serif`,
    amiri: '"Book Amiri", "Source Serif 4 Variable", serif',
    'plex arabic': '"Book Plex Arabic", "IBM Plex Sans", sans-serif',
  },
};
export const DEFAULT_BOOK_TYPE: BookType = {
  move: 'turn',
  ltr: { face: 'source serif', size: 18, lead: 'normal', margin: 'normal' },
  rtl: { face: 'naskh', size: 21, lead: 'normal', margin: 'normal' },
};

/** What was stored, each value that is not one of today's its default. */
export function cleanBookType(v: unknown): BookType {
  const o = (typeof v === 'object' && v !== null ? v : {}) as Partial<Record<keyof BookType, unknown>>;
  const set = (s: Script): TypeSet => {
    const t = (typeof o[s] === 'object' && o[s] !== null ? o[s] : {}) as Partial<TypeSet>;
    const d = DEFAULT_BOOK_TYPE[s];
    return {
      face: typeof t.face === 'string' && Object.hasOwn(FACES[s], t.face) ? t.face : d.face,
      size: typeof t.size === 'number' && t.size >= SIZE_MIN && t.size <= SIZE_MAX ? Math.round(t.size) : d.size,
      lead: t.lead !== undefined && Object.hasOwn(LEADS[s], t.lead) ? t.lead : d.lead,
      margin: t.margin !== undefined && Object.hasOwn(MARGINS, t.margin) ? t.margin : d.margin,
    };
  };
  return { move: o.move === 'scroll' ? 'scroll' : 'turn', ltr: set('ltr'), rtl: set('rtl') };
}

/** A script's type, sized up or down a step, or (0) back to its own size. */
export function sized(t: BookType, s: Script, step: number): BookType {
  const size = step === 0 ? DEFAULT_BOOK_TYPE[s].size : Math.max(SIZE_MIN, Math.min(SIZE_MAX, t[s].size + step));
  return { ...t, [s]: { ...t[s], size } };
}
