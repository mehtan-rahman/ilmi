// A spine drawn from its cover (`spine.ts`, milestone 98).

import { describe, expect, it } from 'vitest';
import { H_MIN, clothFor, contrast, distinct, dress, halves, hex, inkOn, lookOf, rgb, setSpine, sizeOf, spineAuthor, spineTitle, type Measure, type Pixels, type Rgb } from '../spine.js';

/** A cover drawn by a function of its place. */
function cover(w: number, h: number, at: (x: number, y: number) => Rgb): Pixels {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([...at(x, y), 255], (y * w + x) * 4);
  return { width: w, height: h, data };
}
const near = (a: string, b: Rgb, by = 6): boolean => rgb(a).every((v, i) => Math.abs(v - b[i]!) <= by);
const measure: Measure = (t) => t.length * 0.5;
const NAVY: Rgb = [32, 54, 92];
const RED: Rgb = [190, 40, 35];
const CREAM: Rgb = [243, 234, 214];

describe('what a cover says of its spine', () => {
  it('one colour down the edge is the spine, whatever is in the middle; its ink is the cover\'s own', () => {
    const look = lookOf(cover(90, 135, (x, y) => (x > 30 && x < 70 && y > 40 && y < 80 ? CREAM : NAVY)));
    expect(look.ratio).toBeCloseTo(90 / 135);
    expect(look.bands).toHaveLength(1);
    expect(near(look.bands[0]!.color, NAVY)).toBe(true);
    expect(near(look.bands[0]!.ink, CREAM)).toBe(true);
  });
  it('a band across the cover goes round onto the spine, at its height', () => {
    const { bands } = lookOf(cover(90, 135, (_, y) => (y < 100 ? NAVY : RED)));
    expect(bands).toHaveLength(2);
    expect(near(bands[0]!.color, NAVY) && near(bands[1]!.color, RED)).toBe(true);
    expect(bands[0]!.from).toBe(0);
    expect(bands[0]!.to).toBeCloseTo(100 / 135, 1);
    expect(bands[1]!.to).toBe(1);
  });
  it('a picture that runs over the edge gives one colour, not stripes', () => {
    const { bands } = lookOf(cover(90, 135, (_, y) => ([NAVY, RED, CREAM, [20, 120, 60]] as Rgb[])[Math.floor(y / 6) % 4]!));
    expect(bands).toHaveLength(1);
  });
  it('white paper is a little off white, so the book stands out on the page', () => {
    expect(rgb(lookOf(cover(90, 135, () => [255, 255, 255])).bands[0]!.color)).toEqual([238, 235, 227]);
  });
  it('the colours offered can be told apart', () => {
    expect(distinct(['#20365c', '#21375d', '#f1ede2', '#20365c', '#1b1b1d'])).toEqual(['#20365c', '#f1ede2', '#1b1b1d']);
  });
  it('the lettering always reads', () => {
    for (const c of ['#777777', '#d9a13a', '#ffffff', '#000000', '#35506b', '#8c7a3f']) expect(contrast(rgb(c), inkOn(rgb(c)))).toBeGreaterThan(4);
  });
});

describe('a book as it is dressed', () => {
  it('with no cover is cloth of its own, the same each time; what is chosen by hand is over either', () => {
    expect(dress('Stoner', { on: 'unread' }, null).main.color).toBe(clothFor('Stoner'));
    const look = lookOf(cover(90, 135, (_, y) => (y < 100 ? NAVY : RED)));
    expect(dress('x', { on: 'unread' }, look).bands).toHaveLength(2);
    const d = dress('x', { on: 'unread', cloth: '#ffeecc', ink: '#112233', type: 'mono' }, look);
    expect(d.bands).toEqual([{ from: 0, to: 1, color: '#ffeecc', ink: '#112233' }]);
    expect(d.type).toBe('mono');
    expect(hex(rgb('#0a0b0c'))).toBe('#0a0b0c');
  });
  it('is thicker the longer it is, within what a shelf takes', () => {
    expect(sizeOf('a', 100).w).toBeLessThan(sizeOf('a', 800).w);
    expect(sizeOf('a', 9000).w).toBe(54);
    expect(sizeOf('a', 1).w).toBe(18);
    expect(sizeOf('a', undefined).h).toBeGreaterThanOrEqual(H_MIN);
  });
  it('has the title without its subtitle, and the surnames', () => {
    expect(spineTitle('Outliers: The Story of Success')).toBe('Outliers');
    expect(spineTitle('Statistical Physics (2nd ed.)')).toBe('Statistical Physics');
    expect(spineTitle('Moby-Dick')).toBe('Moby-Dick');
    expect(spineAuthor('Fyodor Dostoevsky')).toBe('Dostoevsky');
    expect(spineAuthor('Kernighan, Brian; Ritchie, Dennis')).toBe('Kernighan, Ritchie');
    expect(spineAuthor('Harold Abelson and Gerald Jay Sussman')).toBe('Abelson, Sussman');
    expect(spineAuthor('Robert C. Martin Jr.')).toBe('Martin');
    expect(spineAuthor('ابن المقفع')).toBe('ابن المقفع');
    expect(spineAuthor(undefined)).toBe('');
  });
  it('is lettered inside the spine: two lines for a long name, never past its head or its foot', () => {
    expect(halves('The Art of Doing Science and Engineering')).toEqual(['The Art of Doing', 'Science and Engineering']);
    const d = dress('t', { on: 'unread', cloth: '#20365c' }, null);
    for (const t of ['Emma', 'The Art of Doing Science and Engineering', 'The Structure of Scientific Revolutions']) for (const w of [18, 31, 54]) {
      const s = setSpine(t, 'Hamming', d, w, 160, measure);
      for (const l of s.lines) expect(measure(l, 'serif') * s.px).toBeLessThanOrEqual(s.height + 0.01);
      expect(s.lines.length * s.px * 1.08).toBeLessThanOrEqual(w);
      const foot = s.author ? s.author.bottom + s.author.height : 0;
      expect(s.top + s.height + foot).toBeLessThanOrEqual(160);
    }
    expect(setSpine('Emma', '', d, 30, 160, measure).author).toBeNull();
  });
});
