// A page's text as paragraphs, from the items pdf.js extracts: the fallback
// body an imported PDF gets under `## text`, and what search looks through.
// Lines end where pdf.js says they do; a paragraph ends where the gap to
// the next line is wider than a line, or the type size changes. Pure over
// `TextBit`s; the lens maps pdf.js's `TextItem`s onto them.

export interface TextBit {
  str: string;
  /** pdf.js's `hasEOL`: a line ends after this item. */
  eol: boolean;
  /** Baseline, in PDF units from the page's bottom. */
  y: number;
  /** The type size, in PDF units; 0 for an empty item. */
  height: number;
}

interface Line {
  text: string;
  y: number;
  height: number;
}

const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();

/** The lines of a page, each with its baseline and the largest type size on it. */
export function linesOf(bits: TextBit[]): Line[] {
  const lines: Line[] = [];
  let cur: Line | null = null;
  for (const b of bits) {
    if (b.str) {
      if (!cur) cur = { text: '', y: b.y, height: b.height };
      cur.text += b.str;
      cur.height = Math.max(cur.height, b.height);
    }
    if (b.eol && cur) {
      lines.push({ ...cur, text: collapse(cur.text) });
      cur = null;
    }
  }
  if (cur) lines.push({ ...cur, text: collapse(cur.text) });
  return lines.filter((l) => l.text);
}

const WORDS = /\p{L}+(?:[-\u2010]\p{L}+)*/gu;

/**
 * The words of some lines, lower case, put into `into`: each by itself, and
 * two with a hyphen between them as they stand (`first-principles`). What a
 * line's end cut in two is neither.
 */
function wordsOf(lines: readonly { text: string }[], into: Set<string>): Set<string> {
  let cut = false;
  for (const { text } of lines) {
    const found = text.match(WORDS) ?? [];
    const cuts = /[-\u2010]$/.test(text);
    for (const w of found.slice(cut ? 1 : 0, cuts ? -1 : undefined)) {
      const parts = w.toLowerCase().split(/[-\u2010]/);
      parts.forEach((p, k) => { if (parts.length === 1) into.add(p); if (k) into.add(`${parts[k - 1]}-${p}`); });
    }
    cut = cuts;
  }
  return into;
}

/**
 * Join two lines of one paragraph. A hyphen at a line's end is a broken
 * word's, and goes, or the word's own, and stays: the text's own words tell.
 * Its own where the text writes the two with it elsewhere, or has each half
 * as a word and nowhere the two as one (short halves are words by chance).
 */
function joinLines(a: string, b: string, words: readonly ReadonlySet<string>[]): string {
  const end = /([\p{L}\p{N}]+)[-\u2010]$/u.exec(a);
  const next = end && /^[\p{L}\p{N}]+/u.exec(b);
  // (`pre- and post-`: the hyphen waits for the word after)
  if (!end || !next || /^(?:and|or)$/.test(next[0])) return `${a} ${b}`;
  if (!/\p{L}$/u.test(end[1]!) || !/^\p{Ll}/u.test(b)) return a + b;
  const first = end[1]!.toLowerCase();
  const second = next[0].toLowerCase();
  const has = (w: string): boolean => words.some((s) => s.has(w));
  // (no line is broken after a word's first letter: `p-value`)
  const own = has(`${first}-${second}`) || /^(?:self|non|.)$/u.test(first)
    || (!has(first + second) && first.length > 2 && second.length > 3 && first.length + second.length > 8 && has(first) && has(second));
  return (own ? a : a.slice(0, -1)) + b;
}

/** How a page is set: what a part of it is read by. */
export interface Setting {
  /** The words it is known to write (`wordsOf`), its own and any other pages'. */
  words: readonly ReadonlySet<string>[];
  /** The gap that ends a paragraph, in type sizes. */
  gap: number;
}

/** Two lines' type sizes that far apart are a heading and its text, or a formula's parts. */
const resized = (a: Line, b: Line): boolean => Math.abs(a.height - b.height) > 0.25 * Math.max(a.height, b.height, 1);

/** How the page of `bits` is set: a paragraph ends at a gap wider than 1.4 lines, or in a text set loosely than a fifth more than its lines have between them. Its words go into `words`, the document's where its pages are read one after another. */
export function settingOf(bits: TextBit[], words: Set<string> = new Set()): Setting {
  const lines = linesOf(bits);
  const leads: number[] = [];
  lines.forEach((l, i) => {
    const prev = lines[i - 1];
    if (!prev || resized(prev, l)) return;
    const lead = Math.abs(prev.y - l.y) / Math.max(prev.height, l.height, 1);
    // (closer is one line in two parts; further is no text's own spacing: a list's rows, a slide's)
    if (lead > 0.8 && lead < 2.2) leads.push(lead);
  });
  leads.sort((a, b) => a - b);
  const usual = leads[leads.length >> 1] ?? 0;
  return { words: [wordsOf(lines, words)], gap: Math.max(1.4, usual * 1.2) };
}

/**
 * The page's paragraphs, blank-line separated, as the format reads them:
 * a new paragraph starts after a gap wider than its lines have, or at a
 * change of type size by more than a quarter. `set`: how the whole page is
 * set, where `bits` are a part of it.
 */
export function pageText(bits: TextBit[], set: Setting = settingOf(bits)): string {
  const paras: string[] = [];
  let cur = '';
  let prev: Line | null = null;
  for (const l of linesOf(bits)) {
    if (prev && cur && (Math.abs(prev.y - l.y) > set.gap * Math.max(prev.height, l.height, 1) || resized(prev, l))) {
      paras.push(cur);
      cur = '';
    }
    cur = cur ? joinLines(cur, l.text, set.words) : l.text;
    prev = l;
  }
  if (cur) paras.push(cur);
  return paras.join('\n\n');
}

/** A whole document's text: the pages' paragraphs in order, nothing marking the page breaks. */
export function documentText(pages: string[]): string {
  return pages.filter((p) => p.trim()).join('\n\n');
}

/** How many words a text holds. */
export function wordCount(text: string): number {
  const t = text.trim();
  return t ? t.split(/\s+/).length : 0;
}

/**
 * pdf.js's text items as they would be on an upright page of the view's
 * size: each item's transform taken through the page's own (`viewport.transform`
 * at scale 1, which knows a turned page and a crop box that does not start
 * at 0) and back through an upright page's. On a plain page nothing moves.
 * What reads an item's place (`transform[4]`, `[5]`) then reads it where
 * the page shows it.
 */
export function uprightItems<T>(items: readonly T[], view: readonly number[] | undefined, height: number): T[] {
  if (!Array.isArray(view) || view.length < 6) return items as T[];
  const [a, b, c, d, e, f] = view as [number, number, number, number, number, number];
  if (a === 1 && b === 0 && c === 0 && d === -1 && e === 0 && f === height) return items as T[];
  return items.map((it) => {
    const tr = (it as { transform?: unknown }).transform;
    if (!Array.isArray(tr) || tr.length < 6) return it;
    const [p, q, r, s, x, y] = tr as number[] as [number, number, number, number, number, number];
    // the view's matrix times the item's, then an upright page's flip (y from the foot)
    const m = [a * p + c * q, b * p + d * q, a * r + c * s, b * r + d * s, a * x + c * y + e, b * x + d * y + f];
    return { ...it, transform: [m[0]!, -m[1]!, m[2]!, -m[3]!, m[4]!, height - m[5]!] };
  });
}
