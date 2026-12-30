// A book's spine drawn from its own cover (milestone 98): the colours down
// the cover's left edge, in bands, an ink of the cover's that reads on each,
// a thickness from its pages, and its title set as large as fits, in one
// line or two. Pure: pixels in, boxes out; `covers.ts` reads the pictures
// and `Shelf.tsx` draws. A book with no cover has cloth of its own colour.

import type { ShelfLine, SpineType } from '../format/index.js';

export type Rgb = readonly [number, number, number];
/** A run of one colour down the spine, `from` and `to` 0–1 from its head. */
export interface Band { from: number; to: number; color: string; ink: string }
/** What is taken from a cover: width over height, its main colours (most of it first), and its left edge in bands. */
export interface Look { ratio: number; palette: string[]; bands: Band[] }

const PALE: Rgb = [250, 247, 238];
const DARK: Rgb = [24, 24, 24];

export const hex = (c: Rgb): string => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
export const rgb = (h: string): Rgb => { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };

function luminance(c: Rgb): number {
  const [r, g, b] = c.map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** WCAG contrast, 1–21. */
export function contrast(a: Rgb, b: Rgb): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
const dist = (a: Rgb, b: Rgb): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const median = (xs: number[]): number => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };
const medianOf = (cs: readonly Rgb[]): Rgb => [median(cs.map((c) => c[0])), median(cs.map((c) => c[1])), median(cs.map((c) => c[2]))];
const meanOf = (cs: readonly Rgb[]): Rgb => { const s = cs.reduce<[number, number, number]>((m, c) => [m[0] + c[0], m[1] + c[1], m[2] + c[2]], [0, 0, 0]); return [s[0] / cs.length, s[1] / cs.length, s[2] / cs.length]; };

/** Colours a hand can tell apart: one too near an earlier one is left out. */
export const distinct = (cs: readonly string[]): string[] => cs.reduce<string[]>((out, c) => (out.some((o) => dist(rgb(o), rgb(c)) < 24) ? out : [...out, c]), []);

/** Pixels as a canvas gives them. */
export interface Pixels { width: number; height: number; data: ArrayLike<number> }
const at = (p: Pixels, x: number, y: number): Rgb => { const i = (y * p.width + x) * 4; return [p.data[i]!, p.data[i + 1]!, p.data[i + 2]!]; };

/** The main colours of columns `x0`–`x1`, each with its share, most of it first: a histogram's fullest boxes, near ones taken together. */
export function mainColors(p: Pixels, x0 = 0, x1 = p.width, n = 6): { color: Rgb; share: number }[] {
  const bins = new Map<number, [number, number, number, number]>();
  let total = 0;
  for (let y = 0; y < p.height; y++) for (let x = x0; x < x1; x++) {
    const c = at(p, x, y);
    const k = ((c[0] >> 4) << 8) | ((c[1] >> 4) << 4) | (c[2] >> 4);
    const b = bins.get(k) ?? [0, 0, 0, 0];
    b[0] += c[0]; b[1] += c[1]; b[2] += c[2]; b[3]++;
    bins.set(k, b);
    total++;
  }
  const groups: { sum: [number, number, number]; n: number }[] = [];
  for (const b of [...bins.values()].sort((a, c) => c[3] - a[3])) {
    const c: Rgb = [b[0] / b[3], b[1] / b[3], b[2] / b[3]];
    const g = groups.find((h) => dist([h.sum[0] / h.n, h.sum[1] / h.n, h.sum[2] / h.n], c) < 42);
    if (g) { g.sum[0] += b[0]; g.sum[1] += b[1]; g.sum[2] += b[2]; g.n += b[3]; } else groups.push({ sum: [b[0], b[1], b[2]], n: b[3] });
  }
  return groups.sort((a, b) => b.n - a.n).slice(0, n).map((g) => ({ color: [g.sum[0] / g.n, g.sum[1] / g.n, g.sum[2] / g.n] as Rgb, share: g.n / total }));
}

/** The lettering for `ground`: the cover's most coloured one that reads on it, else pale or dark. */
export function inkOn(ground: Rgb, colors: readonly { color: Rgb; share: number }[] = []): Rgb {
  let best: Rgb | null = null;
  let score = -1;
  for (const { color, share } of colors) {
    const c = contrast(ground, color);
    if (c < 5.5) continue;
    const s = Math.max(...color) - Math.min(...color) + (40 * Math.min(c, 9)) / 9 + 60 * share;
    if (s > score) { score = s; best = color; }
  }
  return best ?? (contrast(ground, PALE) > contrast(ground, DARK) ? PALE : DARK);
}

const ROWS = 50;
/** White paper is not the page's white: a spine of it still stands out on the page. */
const offWhite = (c: Rgb): Rgb => [Math.min(c[0], 238), Math.min(c[1], 235), Math.min(c[2], 227)];

/** What a cover says of its book. */
export function lookOf(p: Pixels): Look {
  const colors = mainColors(p);
  const x0 = Math.floor(p.width * 0.025);
  const x1 = Math.max(Math.floor(p.width * 0.07), x0 + 1);
  const top = p.height * 0.015;
  const tall = p.height * 0.97;
  const rows: Rgb[] = [];
  for (let r = 0; r < ROWS; r++) {
    const cs: Rgb[] = [];
    const y0 = Math.floor(top + (tall * r) / ROWS);
    for (let y = y0; y < Math.max(y0 + 1, Math.floor(top + (tall * (r + 1)) / ROWS)); y++) for (let x = x0; x < x1; x++) cs.push(at(p, x, Math.min(y, p.height - 1)));
    rows.push(medianOf(cs));
  }
  const runs: { from: number; to: number; cs: Rgb[] }[] = [];
  rows.forEach((c, r) => {
    const last = runs[runs.length - 1];
    if (last && dist(meanOf(last.cs), c) < 60) { last.to = r + 1; last.cs.push(c); } else runs.push({ from: r, to: r + 1, cs: [c] });
  });
  const big = runs.filter((s) => s.to - s.from >= ROWS * 0.1);
  const kept = big.reduce((n, s) => n + s.to - s.from, 0);
  const apart = big.every((s, i) => i === 0 || dist(medianOf(big[i - 1]!.cs), medianOf(s.cs)) > 100);
  let bands: [number, number, Rgb][];
  if (big.length && big.length <= 3 && kept >= ROWS * 0.8 && Math.max(...big.map((s) => s.to - s.from)) >= ROWS * 0.6 && apart) {
    const cuts = [0, ...big.slice(1).map((s, i) => (big[i]!.to + s.from) / 2 / ROWS), 1];
    bands = big.map((s, i) => [cuts[i]!, cuts[i + 1]!, medianOf(s.cs)]);
  } else {
    // a picture runs over the edge: the main colour of that side, whole
    bands = [[0, 1, mainColors(p, 0, Math.max(1, Math.floor(p.width / 3)), 1)[0]!.color]];
  }
  return {
    ratio: p.width / p.height,
    palette: colors.map((c) => hex(c.color)),
    bands: bands.map(([from, to, c]) => { const g = offWhite(c); return { from, to, color: hex(g), ink: hex(inkOn(g, colors)) }; }),
  };
}

/** Cloth for a book with no cover: one of these by its name, the same on every device. */
const CLOTHS = ['#35506b', '#7c3a2d', '#e6dfcd', '#3d5f4a', '#5b4636', '#8c7a3f', '#4a4458', '#20262c'];
const hashOf = (s: string): number => { let h = 7; for (const ch of s) h = (h * 31 + ch.codePointAt(0)!) >>> 0; return h; };
export const clothFor = (title: string): string => CLOTHS[hashOf(title) % CLOTHS.length]!;
/** The face of a title with none chosen: one of three by its name, as books on a shelf are not all set alike. */
const TYPES: readonly SpineType[] = ['serif', 'sans', 'serif', 'didone'];
export const typeFor = (title: string): SpineType => (/[\u0600-\u06FF]/.test(title) ? 'serif' : TYPES[(hashOf(title) >>> 3) % TYPES.length]!);

/** The look a book has now: its cover's, or its own cloth; a cloth, an ink or a face chosen by hand over either. */
export function dress(title: string, line: ShelfLine, look: Look | null): { bands: Band[]; main: Band; type: SpineType } {
  let bands = look?.bands ?? [];
  if (line.cloth || !bands.length) {
    const cloth = line.cloth ?? clothFor(title);
    bands = [{ from: 0, to: 1, color: cloth, ink: hex(inkOn(rgb(cloth))) }];
  }
  const widest = bands.reduce((m, b) => (b.to - b.from > m.to - m.from ? b : m));
  const main = line.ink ? { ...widest, ink: line.ink } : widest;
  return { bands: bands.map((b) => (b === widest ? main : b)), main, type: line.type ?? typeFor(title) };
}

// ── how it stands ────────────────────────────────────────────────

/** A title as a spine has it: without its subtitle, an edition in brackets, or a leading `the` only when that is all there is room for. */
export const spineTitle = (title: string): string => title.replace(/\s*[([][^)\]]*[)\]]\s*$/, '').replace(/^(.{4,}?)(?::\s|\s[–—]\s).+$/, '$1').trim() || title;

/** Who wrote it, as a spine says it: surnames. `Fyodor Dostoevsky` → `Dostoevsky`; `Kernighan, Brian` → `Kernighan`; two of several. */
export function spineAuthor(author: string | undefined): string {
  if (!author) return '';
  const people = author.split(/\s*(?:;|&|\band\b)\s*/i).flatMap((p) => {
    const parts = p.split(/\s*,\s*/).filter(Boolean);
    // `Last, First` is one person; `A B, C D` are several
    return parts.length === 2 && !/\s/.test(parts[0]!) ? [parts[0]!] : parts;
  }).filter(Boolean);
  const last = (p: string): string => (/[\u0600-\u06FF]/.test(p) ? p : p.split(/\s+/).filter((w) => !/^(jr|sr|ii|iii|phd)\.?$/i.test(w)).pop() ?? p);
  return people.slice(0, 2).map(last).join(', ');
}

export const H_MIN = 142;
/** How a spine stands: thicker the longer the book, a little taller or shorter by its name. */
export function sizeOf(title: string, pages: number | undefined): { w: number; h: number } {
  return { h: H_MIN + (hashOf(title) % 23), w: Math.round(Math.max(18, Math.min(54, 11 + (pages ?? 280) / 21))) };
}

/** A title in two lines, as even as its words allow. */
export function halves(title: string): string[] {
  const words = title.split(/\s+/);
  let best = [title];
  let least = Infinity;
  for (let i = 1; i < words.length; i++) {
    const two = [words.slice(0, i).join(' '), words.slice(i).join(' ')];
    const m = Math.max(two[0]!.length, two[1]!.length);
    if (m < least) { least = m; best = two; }
  }
  return best;
}

/** The width of a text at 1px of type. */
export type Measure = (text: string, type: SpineType | 'author') => number;

export interface SpineText {
  /** The title's lines, their size, and the box they stand in, from the head. */
  lines: string[]; px: number; top: number; height: number;
  /** The author's line: its size, how far from the foot, its length, its ink; null when there is none, or no room. */
  author: { px: number; bottom: number; height: number; ink: string } | null;
}

/** The title and the author in a spine `w` by `h`: the title on the widest band as large as fits, one line or two; the author on the foot's own band when it has one, else under the title. */
export function setSpine(title: string, author: string, d: { bands: Band[]; main: Band; type: SpineType }, w: number, h: number, measure: Measure): SpineText {
  const { main, bands } = d;
  const foot = bands[bands.length - 1]!;
  const aPx = Math.max(7.5, Math.min(9.5, w * 0.32));
  const aLen = author ? measure(author, 'author') * aPx : 0;
  const own = foot !== main && (foot.to - foot.from) * h >= aLen + 10;
  const top = main.from * h + 8;
  const end = main.to * h - 7;
  const fit = (lines: string[], room: number): number => Math.min(w * (lines.length > 1 ? 0.37 : 0.56), 21, room / Math.max(...lines.map((l) => measure(l, d.type)), 0.01));
  const solve = (room: number): [number, string[]] => {
    const one = fit([title], room);
    const two = /\s/.test(title) ? halves(title) : null;
    const px = two ? fit(two, room) : 0;
    return px > one ? [px, two!] : [one, [title]];
  };
  let has = aLen > 0;
  let room = end - top - (own || !has ? 0 : aLen + 10);
  let [px, lines] = solve(room);
  // a name that would make the title too small to read is left off
  if (px < 8.5 && !own && has) { has = false; room = end - top; [px, lines] = solve(room); }
  const bottom = own ? (1 - foot.to) * h + ((foot.to - foot.from) * h - aLen) / 2 : h - end;
  return { lines, px, top, height: room, author: has ? { px: aPx, bottom: bottom - 1, height: aLen + 2, ink: own ? foot.ink : main.ink } : null };
}
