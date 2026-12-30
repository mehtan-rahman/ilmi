// How far a place is through a book in EPUB, and what the contents call the
// part it is in, over what the Rust side reads of the fixture
// (`npm run fixture:epub`).

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parsePlace } from '../../format/index.js';
import { entryAt, lettersBefore, lettersIn, partAtLetter, partOf, percentAt, placeIn, placeOfLink, printedPages, readingLabel, startOf, type Outline, type Paragraph } from '../epub.js';

const book = JSON.parse(readFileSync(fileURLToPath(new URL('../../import/__tests__/epub/three-chapters.json', import.meta.url)), 'utf8')) as { outline: Outline; parts: Paragraph[][] };
const o = book.outline;
const at = (p: string) => parsePlace(p)!;
const before = (p: string) => lettersBefore(o, at(p), book.parts[partOf(o, at(p))]!);
const pct = (p: string) => percentAt(o, at(p), book.parts[partOf(o, at(p))]!);

describe('a place in a book', () => {
  it('the letters counted here are the ones counted there', () => {
    expect(o.parts.map((p) => p.letters)).toEqual(book.parts.map((c) => c.reduce((n, p) => n + (p.t?.length ?? 0), 0)));
  });

  it('is so far through: nothing at its start, 99 at the very last letter, and the same found from how far', () => {
    expect(pct('1:1:0')).toBe(0);
    const last = book.parts[book.parts.length - 1]!;
    expect(pct(`5:${last.length}:${last[last.length - 1]!.t!.length}`)).toBe(99);
    book.parts.forEach((ps, i) => ps.forEach((p, j) => {
      if (!p.t) return;
      const here = { ...startOf(o, i), letter: 3 };
      here.paragraph += j;
      const n = lettersBefore(o, here, ps);
      const found = partAtLetter(o, n);
      expect(found.part).toBe(i);
      expect(placeIn(o, found.part, found.letter, ps)).toEqual(here);
    }));
    expect(partAtLetter(o, lettersIn(o) + 9).part).toBe(4);
  });

  it('is in a part of a chapter cut in two, its paragraphs counted from the chapter\'s first', () => {
    const cut = { parts: [{ chapter: 1, paragraph: 1, letters: 4 }, { chapter: 1, paragraph: 3, letters: 6 }, { chapter: 2, paragraph: 1, letters: 5 }] };
    expect(['1:2:0', '1:3:0', '1:9:0', '2:1:0', '9:1:0'].map((p) => partOf(cut, at(p)))).toEqual([0, 1, 1, 2, 2]);
    const second: Paragraph[] = [{ k: 'p', t: 'abc' }, { k: 'p', t: 'def' }];
    expect(lettersBefore(cut, at('1:4:1'), second)).toBe(8);
    expect(placeIn(cut, 1, 4, second)).toEqual(at('1:4:1'));
  });

  it('is under what the contents name last before it', () => {
    expect(entryAt(o, at('1:1:0'))).toBeNull();
    expect(entryAt(o, at('3:4:0'))?.title).toBe('One: the premise');
    // the second chapter is not in the contents: it reads on under the first
    expect(entryAt(o, at('4:2:0'))?.title).toBe('One: the premise');
    expect(entryAt(o, at('5:1:0'))?.title).toBe('Three: the close');
    expect(before('5:1:0')).toBe(o.parts.slice(0, 4).reduce((n, p) => n + p.letters, 0));
  });

  it('a link says where it goes', () => {
    expect(placeOfLink('3:12')).toEqual(at('3:12:0'));
    expect(placeOfLink('3:12-14')).toEqual(at('3:12:0'));
    expect(placeOfLink('https://example.org')).toBeNull();
  });

  it('says how long it is', () => {
    expect([printedPages(0), printedPages(84_000)]).toEqual([1, 300]);
    expect([readingLabel(0), readingLabel(9900), readingLabel(136_400)]).toEqual(['~1 min', '~45 min', '~10.5 h']);
  });
});
