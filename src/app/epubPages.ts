// A book in EPUB on the page (milestone 100): its paragraphs drawn, its
// pages turned (the type in columns as high as the view, one part of the
// book at a time) or scrolled (a part with the ones around it, more laid
// down as they are neared), and where in the text any of that stands. A
// place is a chapter, a paragraph and a letter whatever the type is and
// however the pages move, so everything here goes from places to what is
// drawn and back. Plain DOM: `EpubReader.tsx` has the words round it.

import { comparePlaces, type Place, type PlaceRange } from '../format/index.js';
import { texOfMath } from '../import/mathml.js';
import { lettersIn, partOf, startOf, type OpenEpub, type Paragraph, type Span } from './epub.js';
import { still } from './motion.js';

// ── a paragraph drawn ────────────────────────────────────────────

const INLINE: Partial<Record<Span[2], string>> = { i: 'em', b: 'strong', u: 'sup', d: 'sub', m: 'code' };

/** The words of a paragraph with what is said of them: every text node together is its letters, so a place is counted in them. */
export function words(p: Paragraph): DocumentFragment {
  const out = document.createDocumentFragment();
  const text = p.t ?? '';
  const spans = p.s ?? [];
  const cuts = [...new Set([0, text.length, ...spans.flatMap((s) => [s[0], s[1]])])].sort((a, b) => a - b);
  const stand = (at: number) => {
    for (const [from, to, kind, where = '', label = ''] of spans) {
      if (from !== at || to !== at) continue;
      if (kind === 'n') {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'eb-fn';
        b.dataset.to = where;
        b.dataset.n = label;
        b.setAttribute('aria-label', `note ${label}`);
        out.append(b);
      } else if (kind === 'g') out.append(picture(where, ...(label.split('x').map(Number) as [number, number]), 'eb-in'));
    }
  };
  for (let i = 0; i < cuts.length; i++) {
    const a = cuts[i]!;
    stand(a);
    const b = cuts[i + 1];
    if (b === undefined) break;
    const f = spans.find((s) => s[2] === 'f' && s[0] === a && s[1] === b);
    let node: Node = (f && formula(f, text.slice(a, b))) ?? document.createTextNode(text.slice(a, b));
    for (const s of spans) {
      if (s[0] > a || s[1] < b || s[0] === s[1] || s[2] === 'f') continue;
      const el = document.createElement(s[2] === 'a' ? 'a' : INLINE[s[2]] ?? 'span');
      if (s[2] === 'a') el.dataset.to = s[3] ?? '';
      if (s[2] === 'c') el.className = 'eb-sc';
      el.append(node);
      node = el;
    }
    out.append(node);
  }
  return out;
}

/** A formula as WebKit draws it, its letters the paragraph's own; none when they are not, and the letters stand for it. */
function formula(s: Span, letters: string): Element | null {
  const t = document.createElement('template');
  t.innerHTML = s[3] ?? '';
  const math = t.content.firstElementChild;
  // (white space at a paragraph's end is dropped from its letters)
  return math?.textContent?.trimEnd() === letters.trimEnd() ? math : null;
}

/** Some of a paragraph's text as it is kept and carded: a formula, or any part of one, as its TeX. */
export function saidOf(p: Paragraph, from = 0, to = Infinity): string {
  const text = p.t ?? '';
  let out = '';
  let at = from;
  for (const s of (p.s ?? []).filter((x) => x[2] === 'f').sort((a, b) => a[0] - b[0])) {
    if (s[1] <= at || s[0] >= to) continue;
    const math = formula(s, text.slice(s[0], s[1]));
    const tex = s[4] || (math ? texOfMath(math) : '');
    if (!tex) continue;
    out += `${text.slice(at, Math.max(at, s[0]))}$${tex}$`;
    at = s[1];
  }
  return out + text.slice(at, Math.max(at, Math.min(to, text.length)));
}

function picture(name: string, w: number, h: number, cls: string, words = ''): HTMLImageElement {
  const img = document.createElement('img');
  img.className = cls;
  img.alt = words;
  img.dataset.src = name;
  if (w > 0 && h > 0) { img.width = w; img.height = h; }
  return img;
}

const ARABIC = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/;
/** Whether a text's first letter with a direction goes right to left. */
const isRtl = (t: string): boolean => {
  const m = /[\p{L}]/u.exec(t);
  return !!m && ARABIC.test(m[0]);
};
/** Verse kept whole on a page when it is short. */
const WHOLE = 10;

/** One paragraph as its element. */
function draw(p: Paragraph, rtl: boolean): HTMLElement {
  if (p.k === 'hr') return document.createElement('hr');
  if (p.k === 'img') {
    const f = document.createElement('figure');
    f.append(picture(p.src ?? '', p.w ?? 0, p.h ?? 0, 'eb-pic', p.m ?? ''));
    return f;
  }
  const el = document.createElement(p.k === 'h' ? `h${Math.min(6, Math.max(1, p.n ?? 1))}` : p.k === 'td' ? (p.c?.[5] ? 'th' : 'td') : p.k === 'pre' ? 'pre' : 'p');
  if (p.k === 'li') {
    el.classList.add('eb-li');
    if (p.m) el.dataset.m = p.m;
    el.style.setProperty('--d', String(p.n ?? 1));
  }
  if (p.k === 'cap' || p.k === 'dt' || p.k === 'dd') el.classList.add(`eb-${p.k}`);
  if (p.a) el.classList.add(p.a === 'c' ? 'eb-c' : 'eb-r');
  if (p.g) el.classList.add('eb-g');
  if (p.q) { el.classList.add('eb-q'); el.style.setProperty('--q', String(p.q)); }
  const t = p.t ?? '';
  if (p.k === 'p' && t.includes('\n')) {
    el.classList.add('eb-v');
    if (t.split('\n').length < WHOLE) el.classList.add('eb-whole');
  }
  // an equation on its own, whatever stands after it
  if (p.k === 'p' && p.s?.some((s) => s[2] === 'f' && s[0] === 0 && s[1] >= t.trimEnd().length - 1)) el.classList.add('eb-eq');
  if (t && isRtl(t) !== rtl) el.dir = 'auto';
  el.append(words(p));
  return el;
}

/** Some paragraphs drawn into `into`, cells gathered into their tables; the element of each, null for a footnote, which is shown where its number is. */
export function drawAll(ps: readonly Paragraph[], rtl: boolean, into: HTMLElement, notes = false): (HTMLElement | null)[] {
  let table: { n: number; body: HTMLElement; row: number; tr: HTMLElement } | null = null;
  // a part that is nothing but notes (a chapter of them at the back) shows them
  const all = notes || ps.every((p) => p.x);
  return ps.map((p) => {
    if (p.x && !all) return null;
    const el = draw(p, rtl);
    if (p.k !== 'td' || !p.c) { table = null; into.append(el); return el; }
    const [n, row, , cols, rows] = p.c;
    if (!table || table.n !== n) {
      const t = document.createElement('table');
      const body = document.createElement('tbody');
      t.append(body);
      into.append(t);
      table = { n, body, row: -1, tr: body };
    }
    if (table.row !== row) {
      table.tr = document.createElement('tr');
      table.body.append(table.tr);
      table.row = row;
    }
    if (cols > 1) (el as HTMLTableCellElement).colSpan = cols;
    if (rows > 1) (el as HTMLTableCellElement).rowSpan = rows;
    table.tr.append(el);
    return el;
  });
}

// ── the pages ────────────────────────────────────────────────────

/** What the type and the room are, for a laying down. */
export interface Look {
  move: 'turn' | 'scroll';
  family: string;
  size: number;
  /** Line height, as a factor of the size. */
  lead: number;
  /** How wide a column is at the script's own size, px. */
  measure: number;
  /** The script's own size, px. */
  own: number;
  phone: boolean;
}

/** A part laid down. */
interface Held {
  el: HTMLElement;
  ps: readonly Paragraph[];
  els: (HTMLElement | null)[];
  urls: string[];
  /** Its formulas, and the type they were fitted to the column for. */
  math: HTMLElement[];
  fit: string;
}

/** What is selected on the page: its words, where they are, and the boxes of their first and last lines. */
export interface Picked { range: PlaceRange; text: string; first: DOMRect; last: DOMRect; paragraph: string }

/** How small a formula too wide for its line is made. */
const SMALLEST = 0.6;

const SKIP = /[\u064B-\u0655\u0670\n]/;

const TOUCHES = ['touchstart', 'touchend', 'touchcancel'] as const;

export class EpubPages {
  /** The place in view: the first letter of the page, or of the first line seen. */
  at: Place;
  page = 0;
  count = 1;
  /** The end of the book is in view. */
  end = false;
  private step = 1;
  private line = 28;
  private top = 0;
  private readonly held = new Map<number, Held>();
  private readonly texts = new Map<number, readonly Paragraph[]>();
  private seq = 0;
  private css = '';
  private raf = 0;
  private gone = false;

  constructor(
    private readonly box: HTMLElement,
    private readonly clip: HTMLElement,
    private readonly flow: HTMLElement,
    private readonly book: OpenEpub,
    at: Place,
    private readonly look: () => Look,
    /** The page, the place or what is laid down changed; `read` when it was read on to, a page turned or scrolled. */
    private readonly moved: (read: boolean) => void,
  ) {
    this.at = this.within(at);
    clip.addEventListener('scroll', this.onScroll, { passive: true });
    clip.addEventListener('wheel', this.onWheel, { passive: true });
    for (const e of TOUCHES) clip.addEventListener(e, this.onTouch, { passive: true });
  }

  get rtl(): boolean { return this.book.outline.rtl; }
  /** Which way the pages go: on to the right, or in a book read right to left to the left. */
  get ahead(): 1 | -1 { return this.rtl ? -1 : 1; }
  get part(): number { return partOf(this.book.outline, this.at); }
  private get parts() { return this.book.outline.parts; }
  private get scrolls(): boolean { return this.look().move === 'scroll'; }

  dispose(): void {
    this.gone = true;
    this.seq++;
    cancelAnimationFrame(this.raf);
    this.clip.removeEventListener('scroll', this.onScroll);
    clearTimeout(this.resting);
    this.clip.removeEventListener('wheel', this.onWheel);
    for (const e of TOUCHES) this.clip.removeEventListener(e, this.onTouch);
    for (const n of [...this.held.keys()]) this.drop(n);
  }

  /** A place no further than the book goes. */
  private within(p: Place): Place {
    const last = this.parts[this.parts.length - 1];
    return last && p.chapter > last.chapter ? startOf(this.book.outline, this.parts.length - 1) : p;
  }

  /** The paragraphs of a part, once they are read. */
  textOf(n: number): readonly Paragraph[] | null { return this.texts.get(n) ?? null; }

  private async load(...ns: number[]): Promise<void> {
    await Promise.all(ns.filter((n) => n >= 0 && n < this.parts.length && !this.texts.has(n)).map(async (n) => { this.texts.set(n, await this.book.part(n)); }));
  }

  // ── what is laid down ──

  private build(n: number): Held {
    const ps = this.texts.get(n) ?? [];
    const el = document.createElement('section');
    el.dataset.part = String(n);
    const els = drawAll(ps, this.rtl, el);
    const first = this.parts[n]!.paragraph;
    els.forEach((x, i) => { if (x) x.dataset.p = String(first + i); });
    // where the part ends, for its pages to be counted: WebKit counts no column a transform has moved
    const end = document.createElement('span');
    end.className = 'eb-end';
    el.append(end);
    const h: Held = { el, ps, els, urls: [], math: [...el.querySelectorAll<HTMLElement>('math')], fit: '' };
    this.held.set(n, h);
    void this.pictures(h);
    return h;
  }

  /** A part's pictures, one after the other; one whose size the file does not say moves what is under it as it comes, so the pages are counted again. */
  private async pictures(h: Held): Promise<void> {
    for (const img of h.el.querySelectorAll<HTMLImageElement>('img[data-src]')) {
      // one that is not there or does not draw is what the book says of it, or nothing
      const none = () => { const said = document.createElement('span'); said.className = 'eb-nopic'; said.textContent = img.alt; this.came(() => img.replaceWith(said)); };
      img.onerror = none;
      const name = img.dataset.src!;
      try {
        const url = URL.createObjectURL(new Blob([(await this.book.picture(name)) as BlobPart], { type: /\.svg$/i.test(name) ? 'image/svg+xml' : '' }));
        h.urls.push(url);
        if (this.gone || !this.held.has(Number(h.el.dataset.part))) { URL.revokeObjectURL(url); return; }
        if (img.hasAttribute('width')) { img.src = url; continue; }
        // its size is known before it is put in, so that the room it takes comes at once
        const seen = new Image();
        seen.src = url;
        await seen.decode().catch(() => {});
        while (this.moving && !this.gone && img.getBoundingClientRect().top < this.clip.getBoundingClientRect().top) await new Promise((r) => { setTimeout(r, 100); });
        if (this.gone) return;
        if (seen.naturalWidth) { img.width = seen.naturalWidth; img.height = seen.naturalHeight; this.came(() => { img.src = url; }); } else { img.src = url; await img.decode().catch(() => {}); this.came(() => {}); }
      } catch { none(); }
    }
  }

  /** What was waited for (a picture, a face of the type) is put in by `f`: the pages are counted again, or scrolled, what is read stays where it is. */
  came(f: () => void): void {
    if (this.gone) return;
    if (!this.scrolls) { f(); this.layout(); return; }
    this.same(() => { f(); this.fit(); });
    this.ended();
  }

  private drop(n: number): void {
    const h = this.held.get(n);
    if (!h) return;
    for (const u of h.urls) URL.revokeObjectURL(u);
    h.el.remove();
    this.held.delete(n);
  }

  /** The parts laid down made to be these, the ones already there kept. */
  private hold(ns: number[]): void {
    for (const n of [...this.held.keys()]) if (!ns.includes(n)) this.drop(n);
    const els = ns.map((n) => (this.held.get(n) ?? this.build(n)).el);
    if (els.length !== this.flow.childElementCount || els.some((el, i) => this.flow.children[i] !== el)) this.flow.replaceChildren(...els);
  }

  /** A formula wider than its line is made smaller, and one still wider then is scrolled by hand. */
  private fit(): void {
    for (const h of this.held.values()) {
      if (!h.math.length || h.fit === this.flow.style.cssText) continue;
      h.fit = this.flow.style.cssText;
      for (const m of h.math) { m.style.fontSize = ''; m.closest('[data-p]')!.classList.remove('eb-wide'); }
      // all measured, then all set: a chapter has hundreds
      const over = (ms: HTMLElement[]) => ms.flatMap((m) => {
        const r = document.createRange();
        r.selectNodeContents(m);
        const share = m.closest<HTMLElement>('[data-p]')!.clientWidth / Math.max(1, r.getBoundingClientRect().width, m.getBoundingClientRect().width);
        return share > 0 && share < 0.998 ? [[m, share] as const] : [];
      });
      const wide = over(h.math);
      for (const [m, share] of wide) m.style.fontSize = `${Math.max(SMALLEST, Math.floor(share * 97) / 100)}em`;
      for (const [m] of over(wide.map(([m]) => m))) m.closest('[data-p]')!.classList.add('eb-wide');
    }
  }

  /** The parts around the place, as this way of reading has them. */
  private around(): number[] {
    const n = this.part;
    return (this.scrolls ? [n - 1, n, n + 1] : [n]).filter((x) => x >= 0 && x < this.parts.length);
  }

  /** Everything laid down again for the room and the type there are, the place kept; `down` how far down the view it stands, scrolled. */
  async open(down = 0): Promise<void> {
    const seq = ++this.seq;
    await this.load(...this.around());
    if (seq !== this.seq || this.gone) return;
    this.layout(down);
    void this.load(this.part - 1, this.part + 1).catch(() => {});
  }

  /** The room is another size. Scrolled, and as wide as it was, every line stays where it is on the glass. */
  resized(): void {
    if (this.scrolls && this.wide > 0 && this.wide === this.box.clientWidth) this.stay(); else this.layout();
  }
  /** How wide the room was and where its top stood when the words were last laid down or held still. */
  private wide = 0;
  private edge = 0;
  private stay(top = this.clip.scrollTop): void {
    const edge = this.clip.getBoundingClientRect().top;
    const { anchor } = this;
    if (anchor?.el.isConnected) this.clip.scrollTop = top + this.down(anchor.el) - anchor.y + edge - this.edge;
    this.edge = edge;
    this.mark();
    this.scrolled();
  }
  /** How much of the top of the view the device's clock and camera lie over: words scroll there, none are put there to be read. */
  private get under(): number { return parseFloat(getComputedStyle(this.clip).scrollPaddingTop) || 0; }

  layout(down = 0): void {
    if (this.gone || !this.around().every((n) => this.texts.has(n))) return;
    const { size, lead, family, measure, own, phone } = this.look();
    const { width, height } = this.box.getBoundingClientRect();
    if (width < 80 || height < 80) return;
    const side = phone ? 28 : 56;
    const lh = Math.round(size * lead);
    this.line = lh;
    const room = width - side * 2;
    const most = measure * Math.sqrt(size / own);
    const per = !this.scrolls && !phone && room >= 2 * 380 + 64 ? 2 : 1;
    // (less than the margin, always: the page before then reaches into the pane, unseen, and a paragraph begun on it is
    // not out of sight to WebKit, which draws nothing chosen in one that is: `epub.css`)
    const gap = per === 1 ? 20 : room >= 2 * most + 96 ? 64 : 48;
    const col = Math.floor(Math.min(most, (room - gap * (per - 1)) / per));
    const wide = col * per + gap * (per - 1);
    // (the foot under the pages keeps to the same edges)
    this.box.parentElement!.style.setProperty('--eb-side', `${Math.max(side, Math.round((width - wide) / 2))}px`);
    const type = `font-family:${family};font-size:${size}px;line-height:${lh}px;text-align:${col < size * 24 ? 'start' : 'justify'};`;
    this.wide = this.scrolls ? this.box.clientWidth : 0;
    this.edge = this.clip.getBoundingClientRect().top;
    if (this.scrolls) {
      this.clip.style.cssText = '';
      this.flow.classList.remove('slide');
      this.css = '';
      const over = this.flow.style.getPropertyValue('--eb-over') || '0px';
      this.flow.style.cssText = `${type}width:${col}px;--eb-over:${over};--eb-h:${Math.floor(this.clip.clientHeight * 0.9)}px;`;
      this.stand(down);
      return;
    }
    const h = Math.max(4, Math.floor(this.clip.parentElement!.clientHeight / lh)) * lh;
    this.clip.style.cssText = `width:${wide}px;height:${h}px;`;
    this.clip.scrollTop = 0;
    this.step = (col + gap) * per;
    const css = `${type}column-width:${col}px;column-gap:${gap}px;--eb-h:${h}px;`;
    if (this.css !== css) { this.css = css; this.flow.style.cssText = css; }
    this.hold(this.around());
    this.fit();
    this.count = this.pageAt(this.held.get(this.part)!.el.lastElementChild!.getBoundingClientRect()) + 1;
    this.page = Math.min(this.begins(this.at) ? 0 : this.pageOf(this.at), this.count - 1);
    this.show(false, false);
  }

  // ── where things are ──

  private begins(p: Place): boolean {
    const s = this.parts[partOf(this.book.outline, p)];
    return !!s && p.paragraph === s.paragraph && p.letter === 0;
  }

  /** A place's element and the letter in it: a paragraph that is not shown (a footnote) stands where the one before it does. */
  private elOf(p: Place): { el: HTMLElement; letter: number; text: string } | null {
    const n = partOf(this.book.outline, p);
    const h = this.held.get(n);
    if (!h) return null;
    let i = Math.max(0, Math.min(p.paragraph - this.parts[n]!.paragraph, h.els.length - 1));
    const asked = h.els[i] ? p.letter : 0;
    while (i > 0 && !h.els[i]) i--;
    while (i < h.els.length - 1 && !h.els[i]) i++;
    const el = h.els[i];
    return el ? { el, letter: asked, text: h.ps[i]!.t ?? '' } : null;
  }

  /** The text node and the letter in it, `letter` letters into a paragraph. */
  private static spot(el: HTMLElement, letter: number): [Node, number] {
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let last: Text | null = null;
    for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) {
      if (letter <= n.length) return [n, letter];
      letter -= n.length;
      last = n;
    }
    return last ? [last, last.length] : [el, 0];
  }

  /** A range of the book as a range of the page, where it is laid down: what of it is. */
  rangeOf(r: PlaceRange): Range | null {
    const shown = [...this.held.keys()].sort((a, b) => a - b);
    const a = partOf(this.book.outline, r.from);
    const b = partOf(this.book.outline, r.to);
    if (!shown.length || a > shown[shown.length - 1]! || b < shown[0]!) return null;
    const from = this.held.has(a) ? this.elOf(r.from) : this.elOf(startOf(this.book.outline, shown[0]!));
    const last = shown[shown.length - 1]!;
    const lastPs = this.held.get(last)!.ps;
    const to = this.held.has(b) ? this.elOf(r.to) : this.elOf({ chapter: this.parts[last]!.chapter, paragraph: this.parts[last]!.paragraph + lastPs.length - 1, letter: lastPs[lastPs.length - 1]?.t?.length ?? 0 });
    if (!from || !to) return null;
    const out = document.createRange();
    out.setStart(...EpubPages.spot(from.el, from.letter));
    out.setEnd(...EpubPages.spot(to.el, to.letter));
    return out;
  }

  /** The formulas each kind of mark is over, said on them: WebKit draws a formula's letters itself, and no `::highlight` with them. */
  over(kind: string, list: readonly Range[]): void {
    for (const h of this.held.values()) for (const m of h.math) m.classList.toggle(`on-${kind}`, list.some((r) => r.intersectsNode(m)));
  }

  /** The box of the letter at a place, else its paragraph's. */
  private rectOf(p: Place): DOMRect | null {
    const at = this.elOf(p);
    if (!at) return null;
    if (at.text) {
      let o = Math.min(at.letter, at.text.length - 1);
      while (o > 0 && SKIP.test(at.text[o]!)) o--;
      const r = document.createRange();
      r.setStart(...EpubPages.spot(at.el, o));
      r.setEnd(...EpubPages.spot(at.el, o + 1));
      // a word broken over two lines gives its hyphen's box too, on the line before: the letter's own is the last
      const boxes = r.getClientRects();
      if (boxes.length) return boxes[boxes.length - 1]!;
    }
    return at.el.getClientRects()[0] ?? null;
  }

  private pageAt(r: DOMRect): number {
    const f = this.flow.getBoundingClientRect();
    return Math.max(0, Math.floor((this.rtl ? f.right - r.right + 1 : r.left - f.left + 1) / this.step));
  }
  private pageOf(p: Place): number {
    const r = this.rectOf(p);
    return r ? this.pageAt(r) : 0;
  }

  /** The first place of a part that is not before the view, `before` saying of a place whether it is. */
  private firstNot(n: number, before: (p: Place) => boolean): Place {
    const h = this.held.get(n)!;
    const start = this.parts[n]!;
    const shown = h.els.flatMap((el, i) => (el ? [i] : []));
    const place = (i: number, letter = 0): Place => ({ chapter: start.chapter, paragraph: start.paragraph + shown[i]!, letter });
    if (!shown.length) return startOf(this.book.outline, n);
    let lo = 0;
    let hi = shown.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (before(place(m))) lo = m; else hi = m - 1; }
    if (!before(place(lo))) return place(lo);
    const len = h.ps[shown[lo]!]!.t?.length ?? 0;
    let a = 0;
    let b = len;
    while (a < b) { const m = (a + b) >> 1; if (before(place(lo, m))) a = m + 1; else b = m; }
    return a >= len - 1 && lo < shown.length - 1 ? place(lo + 1) : place(lo, Math.max(0, Math.min(a, len - 1)));
  }

  /** The first letter in view: after a jump the place gone to may stand further down the page. */
  get first(): Place {
    if (!this.held.has(this.part)) return this.at;
    if (this.scrolls) return this.firstSeen();
    return this.page === 0 ? startOf(this.book.outline, this.part) : this.firstNot(this.part, (p) => this.pageOf(p) < this.page);
  }

  /** Whether some words are in view. */
  seen(p: Place): boolean {
    if (!this.held.has(partOf(this.book.outline, p))) return false;
    const r = this.rectOf(p);
    if (!r) return false;
    if (!this.scrolls) return this.pageAt(r) === this.page;
    const c = this.clip.getBoundingClientRect();
    return r.bottom > c.top && r.top < c.bottom;
  }

  // ── pages turned ──

  private show(slide: boolean, read: boolean): void {
    this.flow.classList.toggle('slide', slide);
    this.flow.style.transform = `translateX(${-this.page * this.step * this.ahead}px)`;
    this.end = this.part === this.parts.length - 1 && this.page >= this.count - 1;
    this.moved(read);
  }

  /** The page as a finger drags it, `dx` px; let go, `drag(null)`. */
  drag(dx: number | null): void {
    if (dx === null) { this.show(true, false); return; }
    // at the book's two ends the page holds back
    const back = dx * this.ahead > 0;
    const stop = back ? this.page === 0 && this.part === 0 : this.end;
    this.flow.classList.remove('slide');
    this.flow.style.transform = `translateX(${-this.page * this.step * this.ahead + dx * (stop ? 0.35 : 1)}px)`;
  }

  /** On (1) or back (−1) a page; scrolled, most of a view. */
  async turn(d: 1 | -1): Promise<void> {
    if (this.scrolls) {
      this.clip.scrollBy({ top: d * (Math.floor(this.clip.clientHeight / this.line) - 2) * this.line, behavior: still() ? 'auto' : 'smooth' });
      return;
    }
    const to = this.page + d;
    if (to >= 0 && to < this.count) {
      this.page = to;
      this.at = this.first;
      this.show(true, true);
      return;
    }
    const n = this.part + d;
    if (n < 0 || n >= this.parts.length) { this.show(true, true); return; }
    const seq = ++this.seq;
    await this.load(n);
    if (seq !== this.seq || this.gone) return;
    this.at = startOf(this.book.outline, n);
    if (d < 0) this.at.paragraph += Math.max(0, this.texts.get(n)!.length - 1);
    if (d < 0) this.at.letter = Math.max(0, (this.texts.get(n)!.at(-1)?.t?.length ?? 1) - 1);
    this.layout();
    if (d < 0) { this.page = this.count - 1; this.at = this.first; }
    if (!still()) this.clip.animate([{ transform: `translateX(${d * this.ahead * 36}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 220, easing: 'cubic-bezier(.3,.7,.2,1)' });
    this.show(false, true);
    void this.load(n + d).catch(() => {});
  }

  /** A line or a few, scrolled; a page, turned. */
  nudge(d: 1 | -1): void {
    if (this.scrolls) this.clip.scrollBy({ top: d * this.line * 3 }); else void this.turn(d);
  }

  /** To a place: at the top of the view when it begins a part, else a little down it. */
  async go(p: Place): Promise<void> {
    this.at = this.within(p);
    await this.open(this.begins(this.at) ? 0 : 0.28);
  }

  // ── scrolled ──

  /** What stands round the words goes or comes, by `change`, in one drawing. */
  still(change: () => void): void {
    if (!this.scrolls) { change(); return; }
    this.edge = this.clip.getBoundingClientRect().top;
    this.mark();
    const top = this.clip.scrollTop;
    change();
    // (what the view gained over its words it has as white at the book's start, so that a page at its top stays too)
    const over = Math.max(0, this.edge - this.clip.getBoundingClientRect().top);
    this.flow.style.setProperty('--eb-over', `${over}px`);
    if (this.wide === this.box.clientWidth) this.stay(top); else this.layout();
  }

  /** The view set so that the place stands `down` of the way down it. */
  private stand(down: number): void {
    this.hold(this.around());
    this.fit();
    const n = this.part;
    const r = this.rectOf(this.at);
    const y = this.begins(this.at) || !r
      ? (n ? this.held.get(n)!.el : this.flow).getBoundingClientRect().top + (n ? 0 : this.under)
      : r.top - (this.line - r.height) / 2;
    this.clip.scrollTop += y - this.clip.getBoundingClientRect().top - this.under - Math.round((this.clip.clientHeight * down) / this.line) * this.line;
    this.top = this.clip.scrollTop;
    this.ended();
    this.mark();
    clearTimeout(this.resting);
    this.resting = window.setTimeout(this.rest, 140);
    this.moved(false);
  }
  private ended(): void {
    this.end = this.held.has(this.parts.length - 1) && this.clip.scrollHeight - this.clip.scrollTop - this.clip.clientHeight < 4;
  }
  /** The first line seen. */
  private firstSeen(): Place {
    const y = this.clip.getBoundingClientRect().top + this.under + this.line * 0.5;
    for (const n of [...this.held.keys()].sort((a, b) => a - b)) {
      const r = this.held.get(n)!.el.getBoundingClientRect();
      if (r.bottom <= y) continue;
      return r.top >= y ? startOf(this.book.outline, n) : this.firstNot(n, (p) => (this.rectOf(p)?.bottom ?? 0) <= y);
    }
    return this.at;
  }
  private readonly onScroll = (): void => { if (!this.raf && this.scrolls) this.raf = requestAnimationFrame(this.scrolled); };
  private readonly scrolled = (): void => {
    this.raf = 0;
    if (this.gone || !this.scrolls || !this.held.size) return;
    // our own setting of it is no reading
    if (Math.abs(this.clip.scrollTop - this.top) < 1) return;
    this.moving = true;
    clearTimeout(this.resting);
    this.resting = window.setTimeout(this.rest, 140);
    // under what is seen a part is put in or taken out at any time
    const h = this.clip.clientHeight;
    const last = Math.max(...this.held.keys());
    if (this.clip.scrollHeight - this.clip.scrollTop - h < h * 2 && last < this.parts.length - 1) {
      if (this.texts.has(last + 1)) { this.flow.append(this.build(last + 1).el); this.fit(); }
      else void this.load(last + 1).then(() => this.onScroll2()).catch(() => {});
    } else if (this.held.size > 3 && this.held.get(last)!.el.getBoundingClientRect().top > h * 6) this.drop(last);
    this.top = this.clip.scrollTop;
    this.at = this.firstSeen();
    this.ended();
    this.mark();
    if (!this.coasts) this.settle();
    this.moved(true);
    void this.load(this.part - 1, this.part + 1).catch(() => {});
  };
  /** Over what is seen, under a finger, only once nothing moves: a scroller that still coasts takes no correction, and
      what is read would jump by as much as came or went. So there is always room to go back into, a cover and a title's
      few lines too. (A wheel's scroll takes it at any time.) */
  private moving = false;
  private touched = false;
  private coasts = false;
  private resting = 0;
  private readonly rest = (): void => {
    if (this.gone || !this.scrolls || !this.held.size) { this.moving = false; return; }
    if (!this.touched) this.settle();
  };
  private settle(): void {
    this.moving = false;
    const h = this.clip.clientHeight;
    this.same(() => {
      let room = this.clip.scrollTop;
      for (let n = Math.min(...this.held.keys()) - 1; n >= 0 && room < h * 3; n--) {
        if (!this.texts.has(n)) { void this.load(n).then(() => { if (!this.moving || !this.coasts) this.rest(); }).catch(() => {}); break; }
        const { el } = this.build(n);
        this.flow.prepend(el);
        this.fit();
        room += el.offsetHeight;
      }
      const gone: number[] = [];
      for (const n of [...this.held.keys()].sort((a, b) => a - b)) {
        room -= this.held.get(n)!.el.offsetHeight;
        if (room < h * 5 || this.held.size - gone.length <= 3) break;
        gone.push(n);
      }
      for (const n of gone) this.drop(n);
    });
  }
  private readonly onTouch = (e: TouchEvent): void => {
    this.touched = e.touches.length > 0;
    this.coasts = true;
    clearTimeout(this.resting);
    if (!this.touched) this.resting = window.setTimeout(this.rest, 140);
  };
  private readonly onWheel = (): void => { this.coasts = false; };
  /** A part came that the scroll was waiting for. */
  private onScroll2(): void { this.top = -1; this.onScroll(); }
  /** The paragraph at the top of the view, and where in the scroll it begins. */
  private anchor: { el: Element; y: number } | null = null;
  private mark(): void {
    const el = this.held.get(this.part)?.els[this.at.paragraph - this.parts[this.part]!.paragraph];
    this.anchor = el ? { el, y: this.down(el) } : null;
  }
  private down(el: Element): number { return el.getBoundingClientRect().top - this.clip.getBoundingClientRect().top + this.clip.scrollTop; }
  /** Something put in or taken out by `f`, or changed since (a face of the type came), what is read staying where it is. */
  private same(f: () => void): void {
    const top = this.clip.scrollTop;
    f();
    if (this.moving || !this.anchor?.el.isConnected) return;
    const to = top + this.down(this.anchor.el) - this.anchor.y;
    if (Math.abs(this.clip.scrollTop - to) >= 0.5) this.clip.scrollTop = to;
    this.top = this.clip.scrollTop;
    this.mark();
  }

  // ── what is selected, and what is under a press ──

  /** A point of the page's text as a place. */
  private placeOf(node: Node, offset: number): Place | null {
    const el = (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>('[data-p]');
    const n = Number(el?.closest<HTMLElement>('[data-part]')?.dataset.part);
    if (!el || !this.flow.contains(el) || !this.parts[n]) return null;
    const r = document.createRange();
    r.setStart(el, 0);
    r.setEnd(node, offset);
    return { chapter: this.parts[n]!.chapter, paragraph: Number(el.dataset.p), letter: r.toString().length };
  }

  picked(): Picked | null {
    const s = getSelection();
    if (!s?.rangeCount || s.isCollapsed) return null;
    const r = s.getRangeAt(0);
    if (!this.flow.contains(r.commonAncestorContainer)) return null;
    const from = this.placeOf(r.startContainer, r.startOffset);
    if (!r.toString().trim() || !from) return null;
    let to = this.placeOf(r.endContainer, r.endOffset);
    // a press three times over selects up to the start of the next paragraph: the end is this one's
    if (!to || (to.letter === 0 && (to.paragraph !== from.paragraph || to.chapter !== from.chapter))) {
      const n = to ? partOf(this.book.outline, to) : partOf(this.book.outline, from);
      const h = this.held.get(n)!;
      let i = to ? to.paragraph - this.parts[n]!.paragraph - 1 : h.els.length - 1;
      while (i > 0 && !h.ps[i]?.t) i--;
      to = { chapter: this.parts[n]!.chapter, paragraph: this.parts[n]!.paragraph + Math.max(0, i), letter: h.ps[Math.max(0, i)]?.t?.length ?? 0 };
    }
    const text = this.said({ from, to });
    if (!text) return null;
    const rects = [...r.getClientRects()].filter((x) => x.width > 2);
    const whole = r.getBoundingClientRect();
    return { range: { from, to }, text, first: rects[0] ?? whole, last: rects[rects.length - 1] ?? whole, paragraph: this.paragraphAt(from) };
  }

  /** The words of a stretch as they are kept: a line for each paragraph, footnotes left out, formulas as TeX. */
  private said({ from, to }: PlaceRange): string {
    const out: string[] = [];
    const [a, b] = [partOf(this.book.outline, from), partOf(this.book.outline, to)];
    for (let n = a; n <= b; n++) {
      const start = this.parts[n]!;
      this.texts.get(n)?.forEach((p, i) => {
        const at = { chapter: start.chapter, paragraph: start.paragraph + i, letter: 0 };
        const first = at.chapter === from.chapter && at.paragraph === from.paragraph;
        const last = at.chapter === to.chapter && at.paragraph === to.paragraph;
        if ((!first && comparePlaces(at, from) < 0) || (!last && comparePlaces(at, to) > 0) || (p.x && !this.held.get(n)?.els[i])) return;
        out.push(saidOf(p, first ? from.letter : 0, last ? to.letter : Infinity).trim());
      });
    }
    return out.filter(Boolean).join('\n');
  }
  private paragraphAt(p: Place): string {
    const n = partOf(this.book.outline, p);
    const x = this.texts.get(n)?.[p.paragraph - this.parts[n]!.paragraph];
    return x ? saidOf(x) : '';
  }

  /** How many letters the book has, for how far through it is. */
  get letters(): number { return lettersIn(this.book.outline); }
}
