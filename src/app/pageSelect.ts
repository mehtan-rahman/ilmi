// Words selected on a PDF's page: a drag that goes by the page's lines
// (`pdf/pick.ts`), and what the words selected say, their lines joined and
// their broken words mended (`pdf/text.ts`). The selection made is the web
// view's own, so what it draws and all that reads it are as they were.

import { documentText, lineAt, linesFrom, pageText, settingOf, wordAt, type Rect, type Setting, type TextBit, type TextLine } from '../pdf/index.js';

/** A page's text as measured: its text nodes in order, each one's box from the page's top left, whether it ends its line. */
interface Measured { w: number; h: number; count: number; nodes: Text[]; runs: Rect[]; ends: boolean[]; lines: TextLine[]; set: Setting }

const measured = new WeakMap<Element, Measured>();

/** A page's text layer measured, once for the size it is drawn at. */
function measure(layer: Element): Measured {
  const page = (layer.parentElement ?? layer).getBoundingClientRect();
  const was = measured.get(layer);
  if (was && was.w === page.width && was.h === page.height && was.count === layer.childElementCount) return was;
  const nodes: Text[] = [];
  const runs: Rect[] = [];
  const ends: boolean[] = [];
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n instanceof Element) { if (n.tagName === 'BR' && ends.length) ends[ends.length - 1] = true; continue; }
    const r = n.parentElement!.getBoundingClientRect();
    nodes.push(n as Text);
    runs.push({ l: r.left - page.left, t: r.top - page.top, r: r.right - page.left, b: r.bottom - page.top });
    ends.push(false);
  }
  // a space between two runs is no text to aim at
  const lines = linesFrom(runs.map((r, i) => (nodes[i]!.data.trim() ? r : { ...r, r: r.l })));
  const m = { w: page.width, h: page.height, count: layer.childElementCount, nodes, runs, ends, lines };
  const all = { ...m, set: settingOf(nodes.map((n, i) => bitOf(m, i, n.data))) };
  measured.set(layer, all);
  return all;
}

/** Run `i` as the pages' reading takes it, `str` of it. */
const bitOf = (m: Pick<Measured, 'h' | 'runs' | 'ends'>, i: number, str: string): TextBit => ({ str, eol: m.ends[i]!, y: m.h - m.runs[i]!.b, height: m.runs[i]!.b - m.runs[i]!.t });

interface Spot { layer: Element; run: number; offset: number; line: TextLine }

/** The letter of `layer` a pointer means. */
function spotAt(layer: Element, clientX: number, clientY: number, from: TextLine | null): Spot | null {
  const m = measure(layer);
  const page = (layer.parentElement ?? layer).getBoundingClientRect();
  const x = clientX - page.left;
  const line = lineAt(m.lines, x, clientY - page.top, from);
  if (!line) return null;
  const gap = (i: number) => Math.max(m.runs[i]!.l - x, x - m.runs[i]!.r, 0);
  const run = line.of.reduce((a, i) => (gap(i) < gap(a) ? i : a));
  // the letter whose middle is nearest, and the side of it: the right side is its start where it reads right to left
  const node = m.nodes[run]!;
  const range = document.createRange();
  let best = Infinity;
  let offset = 0;
  for (let i = 0; i < node.length; i++) {
    range.setStart(node, i);
    range.setEnd(node, i + 1);
    const r = range.getBoundingClientRect();
    if (r.width <= 0) continue;
    const mid = r.left + r.width / 2;
    const d = Math.abs(clientX - mid);
    if (d >= best) continue;
    best = d;
    offset = (clientX > mid) !== /[\u0590-\u08FF\uFB1D-\uFEFC]/.test(node.data[i]!) ? i + 1 : i;
  }
  return { layer, run, offset, line };
}

const place = (s: { layer: Element; run: number; offset: number }): [Node, number] => [measure(s.layer).nodes[s.run]!, s.offset];
const later = (a: [Node, number], b: [Node, number]): boolean => {
  if (a[0] === b[0]) return a[1] > b[1];
  return !!(a[0].compareDocumentPosition(b[0]) & Node.DOCUMENT_POSITION_PRECEDING);
};

/** How near the view's top or foot a drag scrolls it, px, and the most it goes in a frame. */
const EDGE = 36;
const STEP = 22;

/**
 * A press at `down` that selects words: letter by letter, or with `words`
 * (a double click) the word there and whole words after. The pages it goes
 * over are asked for as it moves (`layers`), and the view scrolls under a
 * pointer held at its top or foot. False where the page has no text there.
 */
export function selectFrom(down: { clientX: number; clientY: number; pointerId: number }, words: boolean, layers: () => Element[], sc: HTMLElement | null): boolean {
  /** The layer of the page at a height: the one there, else the nearest. */
  const layerAt = (y: number): Element | null => {
    let best: Element | null = null;
    let near = Infinity;
    for (const l of layers()) {
      const r = (l.parentElement ?? l).getBoundingClientRect();
      const d = Math.max(r.top - y, y - r.bottom, 0);
      if (d < near) { near = d; best = l; }
    }
    return best;
  };
  const first = layerAt(down.clientY);
  const start = first && spotAt(first, down.clientX, down.clientY, null);
  if (!start) return false;
  const wordOf = (s: Spot): { from: [Node, number]; to: [Node, number] } => {
    const m = measure(s.layer);
    const w = wordAt(m.nodes.map((n, i) => ({ str: n.data, eol: m.ends[i]! })), s.run, s.offset);
    return { from: [m.nodes[w.from[0]]!, w.from[1]], to: [m.nodes[w.to[0]]!, w.to[1]] };
  };
  const set = (a: [Node, number], b: [Node, number]) => window.getSelection()?.setBaseAndExtent(a[0], a[1], b[0], b[1]);
  const begun = place(start);
  const word = words ? wordOf(start) : null;
  if (word) set(word.from, word.to);
  let at = { x: down.clientX, y: down.clientY };
  let moved = false;
  const extend = () => {
    const layer = layerAt(at.y);
    // (the page the drag began on may have gone from the view, and its text with it)
    if (!layer || !begun[0].isConnected) return;
    const spot = spotAt(layer, at.x, at.y, layer === start.layer ? start.line : null);
    if (!spot) return;
    if (!word) { set(begun, place(spot)); return; }
    const to = wordOf(spot);
    if (later(word.from, to.from)) set(word.to, to.from); else set(word.from, later(to.to, word.to) ? to.to : word.to);
  };
  let frame = 0;
  const roll = () => {
    frame = 0;
    if (!sc) return;
    const r = sc.getBoundingClientRect();
    const by = at.y < r.top + EDGE ? at.y - r.top - EDGE : at.y > r.bottom - EDGE ? at.y - r.bottom + EDGE : 0;
    if (!by) return;
    const was = sc.scrollTop;
    sc.scrollTop += Math.max(-STEP, Math.min(STEP, by / 2));
    if (sc.scrollTop === was) return;
    extend();
    frame = requestAnimationFrame(roll);
  };
  const move = (e: PointerEvent) => {
    if (e.pointerId !== down.pointerId) return;
    // a press that has hardly moved is a press (⌥ on a link peeks at it)
    if (!moved && Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < 3) return;
    moved = true;
    at = { x: e.clientX, y: e.clientY };
    extend();
    if (!frame) frame = requestAnimationFrame(roll);
  };
  const end = (e: PointerEvent) => {
    if (e.pointerId !== down.pointerId) return;
    if (frame) cancelAnimationFrame(frame);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
  return true;
}

/** What a selection over `layers` says: its paragraphs, a blank line between them, lines joined and the words they broke mended. */
export function selectedText(range: Range, layers: readonly Element[]): string {
  const pages: string[] = [];
  let words: Setting['words'] | null = null;
  for (const layer of layers) {
    if (!range.intersectsNode(layer)) continue;
    const m = measure(layer);
    const bits: TextBit[] = [];
    m.nodes.forEach((n, i) => {
      if (!range.intersectsNode(n)) return;
      const str = n.data.slice(n === range.startContainer ? range.startOffset : 0, n === range.endContainer ? range.endOffset : undefined);
      if (str || m.ends[i]) bits.push(bitOf(m, i, str));
    });
    // every page drawn tells how the book writes a word
    words ??= layers.flatMap((l) => measure(l).set.words);
    pages.push(pageText(bits, { ...m.set, words }));
  }
  return documentText(pages);
}
