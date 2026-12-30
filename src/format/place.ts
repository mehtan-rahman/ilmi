// A place in a book in EPUB (FORMAT.md §3, milestone 99): `3:12:40`, the
// chapter (a document of the book's spine) and the paragraph in it, each
// from 1, and the letter in that, from 0. It says nothing of pages, which
// change with the type, so it is the same place on every screen.

export interface Place {
  chapter: number;
  paragraph: number;
  letter: number;
}

export function parsePlace(v: string): Place | null {
  const m = /^([1-9]\d{0,5}):([1-9]\d{0,6}):(\d{1,8})$/.exec(v);
  return m ? { chapter: Number(m[1]), paragraph: Number(m[2]), letter: Number(m[3]) } : null;
}

export const formatPlace = (p: Place): string => `${p.chapter}:${p.paragraph}:${p.letter}`;

/** Which of two places comes first: below 0 when `a` does. */
export const comparePlaces = (a: Place, b: Place): number => a.chapter - b.chapter || a.paragraph - b.paragraph || a.letter - b.letter;

/** Words of a book: from a letter up to another, `3:12:40-3:13:5`. */
export interface PlaceRange { from: Place; to: Place }

export function parseRange(v: string): PlaceRange | null {
  const [a, b, more] = v.split('-');
  const from = parsePlace(a ?? '');
  const to = parsePlace(b ?? '');
  return from && to && more === undefined && comparePlaces(from, to) < 0 ? { from, to } : null;
}

export const formatRange = (r: PlaceRange): string => `${formatPlace(r.from)}-${formatPlace(r.to)}`;
