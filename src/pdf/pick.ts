// Which letter of a page a pointer means while words are selected: the line
// first, then the letter in it. The web view answers by what lies under the
// pointer, and in the white beside or between a page's lines nothing does
// (each run of text is a box of its own over the page), so there a drag
// jumped to the page's start. Pure over rectangles; the drag itself is
// `src/app/pageSelect.ts`.

export interface Rect { l: number; t: number; r: number; b: number }
/** Runs of text that read as one line, left to right: `of` says which they are, in the caller's list. */
export interface TextLine extends Rect { of: number[] }

/** Two runs of a line stand no further apart than this many of its heights: past it another column begins, or an equation's number. */
const APART = 1.1;
/** How many lines about one tell how wide its column is. */
const ABOUT = 6;

const across = (a: Rect, b: Rect): boolean => Math.min(a.r, b.r) > Math.max(a.l, b.l);
const beside = (l: Rect, x: number): number => (x < l.l ? l.l - x : x > l.r ? x - l.r : 0);
const off = (l: Rect, y: number): number => (y < l.t ? l.t - y : y > l.b ? y - l.b : 0);

/** A page's runs as its lines: those that share most of their height and stand near each other. */
export function linesFrom(runs: readonly Rect[]): TextLine[] {
  const at = runs.map((_, i) => i).filter((i) => runs[i]!.r > runs[i]!.l && runs[i]!.b > runs[i]!.t).sort((a, b) => runs[a]!.l - runs[b]!.l);
  const lines: TextLine[] = [];
  for (const i of at) {
    const r = runs[i]!;
    const h = r.b - r.t;
    let best: TextLine | null = null;
    for (const l of lines) {
      const tall = Math.max(l.b - l.t, h);
      if (r.l - l.r > APART * tall) continue;
      if (Math.min(l.b, r.b) - Math.max(l.t, r.t) <= 0.5 * Math.min(l.b - l.t, h)) continue;
      if (!best || l.r > best.r) best = l;
    }
    if (best) {
      best.r = Math.max(best.r, r.r);
      best.t = Math.min(best.t, r.t);
      best.b = Math.max(best.b, r.b);
      best.of.push(i);
    } else lines.push({ ...r, of: [i] });
  }
  return lines;
}

/** The column a line stands in: as wide as the lines nearest above and below that it shares its width with. */
function columnOf(lines: readonly TextLine[], from: TextLine): Rect {
  const near = lines.filter((l) => across(l, from)).sort((a, b) => off(from, (a.t + a.b) / 2) - off(from, (b.t + b.b) / 2)).slice(0, ABOUT);
  return near.reduce<Rect>((c, l) => ({ ...c, l: Math.min(c.l, l.l), r: Math.max(c.r, l.r) }), from);
}

/**
 * The line a pointer at `x`, `y` means, `from` being the one the drag began
 * in: the line under it; in the white beside lines, the one it stands after,
 * or the one that begins right of it where that is the drag's own column;
 * between lines the nearest, in the column the pointer is over, else the
 * drag's. Null for a page with none.
 */
export function lineAt(lines: readonly TextLine[], x: number, y: number, from: TextLine | null = null): TextLine | null {
  const level = lines.filter((l) => y >= l.t && y <= l.b);
  const nearest = (ls: readonly TextLine[]): TextLine | null => ls.reduce<TextLine | null>((a, l) => {
    if (!a) return l;
    const d = off(l, y) - off(a, y) || beside(l, x) - beside(a, x) || Math.abs(y - (l.t + l.b) / 2) - Math.abs(y - (a.t + a.b) / 2);
    return d < 0 ? l : a;
  }, null);
  const under = nearest(level.filter((l) => x >= l.l && x <= l.r));
  if (under) return under;
  const col = from ? columnOf(lines, from) : null;
  const before = level.filter((l) => l.r < x).reduce<TextLine | null>((a, l) => (!a || l.r > a.r ? l : a), null);
  const after = level.filter((l) => l.l > x).reduce<TextLine | null>((a, l) => (!a || l.l < a.l ? l : a), null);
  if (col) {
    const own = [before, after].filter((l): l is TextLine => l !== null && across(l, col));
    if (own.length) return own[0]!;
    // the drag's column has no line at this height (its end, a gap in it), and the pointer is still over it
    if (x >= col.l && x <= col.r) return nearest(lines.filter((l) => across(l, col)));
  }
  if (before ?? after) return before ?? after;
  const over = lines.filter((l) => x >= l.l && x <= l.r);
  return nearest(over.length ? over : col ? lines.filter((l) => across(l, col)) : lines);
}

const LETTER = /[\p{L}\p{N}\p{M}_]/u;
const INNER = /['’\-]/;

/**
 * The word at `offset` of run `run`: `runs` in the order they are read, a
 * line's last saying so (`eol`). A word set in several runs is one; between
 * words, the one character there.
 */
export function wordAt(runs: readonly { str: string; eol: boolean }[], run: number, offset: number): { from: [number, number]; to: [number, number] } {
  // the line's runs as one string
  let a = run;
  while (a > 0 && !runs[a - 1]!.eol) a--;
  let z = run;
  while (z < runs.length - 1 && !runs[z]!.eol) z++;
  const starts: number[] = [];
  let line = '';
  for (let i = a; i <= z; i++) { starts.push(line.length); line += runs[i]!.str; }
  const inWord = (i: number): boolean => {
    const c = line[i];
    if (c === undefined) return false;
    return LETTER.test(c) || (/[\uD800-\uDFFF]/.test(c)) || (INNER.test(c) && LETTER.test(line[i - 1] ?? '') && LETTER.test(line[i + 1] ?? ''));
  };
  const at = Math.min(starts[run - a]! + offset, line.length);
  let lo = at;
  let hi = at;
  while (lo > 0 && inWord(lo - 1)) lo--;
  while (inWord(hi)) hi++;
  if (lo === hi) { if (hi < line.length) hi++; else if (lo > 0) lo--; }
  const place = (n: number, end: boolean): [number, number] => {
    let k = starts.length - 1;
    while (k > 0 && (end ? starts[k]! >= n : starts[k]! > n)) k--;
    return [a + k, n - starts[k]!];
  };
  return { from: place(lo, false), to: place(hi, true) };
}
