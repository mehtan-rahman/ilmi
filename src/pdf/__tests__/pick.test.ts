import { describe, expect, it } from 'vitest';
import { lineAt, linesFrom, wordAt, type Rect } from '../index.js';

const box = (l: number, t: number, w: number, h = 12): Rect => ({ l, t, r: l + w, b: t + h });

// two columns, the left one ending with a short line two rows above the right one's end
//   0..100 | 130..230, rows 20 apart
const runs: Rect[] = [
  box(0, 0, 60), box(63, 0, 37), box(130, 0, 100),
  box(0, 20, 100), box(130, 20, 100),
  box(0, 40, 30), box(130, 40, 100),
  box(130, 60, 100), box(130, 80, 100),
];
const lines = linesFrom(runs);
const at = (x: number, y: number, from?: [number, number]) => {
  const f = from ? lineAt(lines, ...from) : null;
  const l = lineAt(lines, x, y, f);
  return l && [l.l, l.t];
};

describe('the line a pointer means', () => {
  it('runs that stand together are one line, columns are not; what is raised or lowered in a line is of it', () => {
    expect(lines).toHaveLength(8);
    expect(linesFrom([box(0, 0, 50), box(51, 4, 6, 8), box(60, 0, 40)]).map((l) => l.of)).toEqual([[0, 1, 2]]);
  });

  it('is the one under it, or beside it the one it stands after', () => {
    expect(at(50, 25)).toEqual([0, 20]);
    expect(at(60, 45)).toEqual([0, 40]);
    expect(at(300, 25)).toEqual([130, 20]);
    expect(at(-20, 25)).toEqual([0, 20]);
  });

  it('between columns is the one of the column the drag began in', () => {
    expect(at(115, 25, [50, 5])).toEqual([0, 20]);
    expect(at(115, 25, [180, 5])).toEqual([130, 20]);
  });

  it('between lines, over and under them is the nearest, never the page\'s start', () => {
    expect(at(50, 18)).toEqual([0, 20]);
    expect(at(50, 13)).toEqual([0, 0]);
    expect(at(180, 400)).toEqual([130, 80]);
    expect(at(180, -40)).toEqual([130, 0]);
  });

  it('under a column\'s end stays in it, though the other goes on beside', () => {
    expect(at(50, 85, [50, 5])).toEqual([0, 40]);
    expect(at(180, 85, [50, 5])).toEqual([130, 80]);
  });

  it('a page with no text has none', () => expect(lineAt([], 5, 5)).toBeNull());
});

describe('the word at a letter', () => {
  const page = [{ str: 'the micro', eol: false }, { str: 'state, ', eol: false }, { str: 'well-', eol: true }, { str: 'known', eol: true }];
  it('is whole over the runs it is set in, and ends with its line', () => {
    expect(wordAt(page, 0, 6)).toEqual({ from: [0, 4], to: [1, 5] });
    expect(wordAt(page, 1, 2)).toEqual({ from: [0, 4], to: [1, 5] });
    expect(wordAt(page, 2, 1)).toEqual({ from: [2, 0], to: [2, 4] });
    expect(wordAt(page, 3, 5)).toEqual({ from: [3, 0], to: [3, 5] });
  });
  it('between words is the one character there', () => expect(wordAt(page, 1, 6)).toEqual({ from: [1, 6], to: [1, 7] }));
  it('reads arabic with its marks', () => expect(wordAt([{ str: 'قَالَ رَبِّ', eol: true }], 0, 2)).toEqual({ from: [0, 0], to: [0, 5] }));
});
