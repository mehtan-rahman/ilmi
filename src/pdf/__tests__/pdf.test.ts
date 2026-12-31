import { describe, expect, it } from 'vitest';
import { bibliographyStart, countIn, documentText, findAll, findText, jumpTarget, linesOf, pageText, refOf, seekTarget, settingOf, stemShared, wordCount, type TextBit } from '../index.js';

const bit = (str: string, y: number, height = 12, eol = true): TextBit => ({ str, eol, y, height });

describe('finding a passage in a text layer', () => {
  const nodes = ['The ruler in the ', 'margin marks', ' the page you are on.', 'Nothing is', ' ever written.'];

  it('matches across nodes with whitespace ignored, and maps back to node offsets', () => {
    expect(findText(nodes, 'margin marks the page')).toEqual({ start: { node: 1, offset: 0 }, end: { node: 2, offset: 9 } });
    expect(findText(nodes, 'ruler\n in   the margin')).toEqual({ start: { node: 0, offset: 4 }, end: { node: 1, offset: 6 } });
    expect(findText(nodes, 'the page you are on. Nothing')).toEqual({ start: { node: 2, offset: 1 }, end: { node: 3, offset: 7 } });
    expect(findText(nodes, 'not there')).toBeNull();
    expect(findText(nodes, '  ')).toBeNull();
    expect(findText([], 'x')).toBeNull();
  });

  it('is case-sensitive unless told to fold, and finds every occurrence in order', () => {
    expect(findText(nodes, 'the ruler')).toBeNull();
    expect(findText(nodes, 'the ruler', true)).toEqual({ start: { node: 0, offset: 0 }, end: { node: 0, offset: 9 } });
    expect(findAll(nodes, 'the', true).map((f) => f.start)).toEqual([{ node: 0, offset: 0 }, { node: 0, offset: 13 }, { node: 2, offset: 1 }]);
    expect(findAll(['aaaa'], 'aa')).toHaveLength(2);
    expect(countIn('Spaced practice beats massed practice', 'practice')).toBe(2);
    expect(countIn('Spaced practice', 'PRACTICE')).toBe(1);
  });
});

describe('a page\'s text from pdf.js items', () => {
  it('joins items into lines and lines into paragraphs by the gaps between them', () => {
    const bits: TextBit[] = [
      bit('Two pages', 700, 20),
      bit('', 660, 0),
      bit('The lens opens a PDF beside its Markdown and reads it in place.', 660),
      bit('A selection on a page is a selection of text, so an extract or a card', 644),
      bit('can be carved from it.', 628),
      bit('A second para-', 600),
      bit('graph, after a gap.', 584),
      bit('Split ', 568, 12, false), bit('item', 568, 12, false), bit(' on one line.', 568),
    ];
    expect(linesOf(bits).map((l) => l.text)).toEqual([
      'Two pages', 'The lens opens a PDF beside its Markdown and reads it in place.',
      'A selection on a page is a selection of text, so an extract or a card', 'can be carved from it.',
      'A second para-', 'graph, after a gap.', 'Split item on one line.',
    ]);
    expect(pageText(bits)).toBe([
      'Two pages',
      'The lens opens a PDF beside its Markdown and reads it in place. A selection on a page is a selection of text, so an extract or a card can be carved from it.',
      'A second paragraph, after a gap. Split item on one line.',
    ].join('\n\n'));
  });

  it('mends a word its line broke, and leaves a hyphen that is the word\'s own', () => {
    const lines = (...ls: string[]) => ls.map((l, i) => bit(l, 700 - i * 14));
    expect(pageText(lines('the variation in eval-', 'uation cost'))).toBe('the variation in evaluation cost');
    // the text writes it so elsewhere
    expect(pageText(lines('a steady-state run and the steady-', 'state spectra'))).toBe('a steady-state run and the steady-state spectra');
    // each half is a word of the text, and the two as one nowhere
    expect(pageText(lines('the first principles, enabling first-', 'principles spectroscopy'))).toBe('the first principles, enabling first-principles spectroscopy');
    expect(pageText(lines('over the whole of it, there-', 'fore over-', 'whelming'))).toBe('over the whole of it, therefore overwhelming');
    // as one somewhere: that is how it is written
    expect(pageText(lines('under some standing, understanding, under-', 'standing it'))).toBe('under some standing, understanding, understanding it');
    expect(pageText(lines('a p-', 'value, self-', 'similar, COVID-', '19, the Franco-', 'Prussian war, pre-', 'and post-war'))).toBe('a p-value, self-similar, COVID-19, the Franco-Prussian war, pre- and post-war');
  });

  it('reads a text set loosely by its own spacing, and a part of a page by the page\'s', () => {
    const at = [700, 681, 662, 643, 610, 591];
    const bits = ['one', 'two', 'three', 'four', 'five', 'six'].map((w, i) => bit(w, at[i]!));
    expect(pageText(bits)).toBe('one two three four\n\nfive six');
    const set = settingOf(bits);
    expect(pageText(bits.slice(3, 5), set)).toBe('four\n\nfive');
    expect(pageText(bits.slice(1, 3), set)).toBe('two three');
    // rows with twice a line between them are rows
    expect(pageText(['a', 'b', 'c'].map((w, i) => bit(w, 700 - i * 36)))).toBe('a\n\nb\n\nc');
  });

  it('handles the empty page, a trailing line without an EOL, and counts', () => {
    expect(pageText([])).toBe('');
    expect(pageText([bit('', 10, 0)])).toBe('');
    expect(pageText([bit('one', 100), bit('two', 84, 12, false)])).toBe('one two');
    expect(documentText(['a', '  ', 'b\n\nc'])).toBe('a\n\nb\n\nc');
    expect(wordCount('')).toBe(0);
    expect(wordCount(' one  two\nthree ')).toBe(3);
  });
});

describe('smart jump', () => {
  const pages: string[][] = [
    ['Two pages', 'Figure 1 shows the margin, and [1] names the method; see also (2) and Smith et al.', 'The ruler in the margin marks the page you are on.'],
    ['The second page', 'Figure 1. A ruler drawn in the margin of a page.', 'x = y + z (2)', 'References', '[1] Nobody. A paper that does not exist. 2026.', '[2] Smith, J. and Jones, K. Another that does not. 2019.'],
  ];

  it('reads a selection as a reference, or not', () => {
    expect(refOf('Figure 1')).toEqual({ kind: 'figure', type: 'Figure', n: '1' });
    expect(refOf('Fig. 3.2,')).toEqual({ kind: 'figure', type: 'Fig', n: '3.2' });
    expect(refOf('Table 4')).toEqual({ kind: 'figure', type: 'Table', n: '4' });
    expect(refOf('[12]')).toEqual({ kind: 'cite', key: '12' });
    expect(refOf('[12, 13]')).toEqual({ kind: 'cite', key: '12' });
    expect(refOf('(3)')).toEqual({ kind: 'equation', n: '3' });
    expect(refOf('Eq. 3')).toEqual({ kind: 'equation', n: '3' });
    expect(refOf('Smith et al.')).toEqual({ kind: 'author', name: 'Smith' });
    expect(refOf('Smith and Jones (2019)')).toEqual({ kind: 'author', name: 'Smith', year: '2019' });
    expect(refOf('Smith 2019')).toEqual({ kind: 'author', name: 'Smith', year: '2019' });
    for (const s of ['the ruler in the margin', '', 'a', '12', 'see Figure 1 for', 'in the margin.']) expect(refOf(s)).toBeNull();
  });

  it('finds captions, bibliography entries, and equations', () => {
    expect(jumpTarget(pages, refOf('Figure 1')!, 1)).toEqual({ page: 2, line: 1 });
    expect(jumpTarget(pages, refOf('Fig. 1')!, 1)).toEqual({ page: 2, line: 1 });
    expect(jumpTarget(pages, refOf('Figure 2')!, 1)).toBeNull();
    expect(jumpTarget(pages, refOf('[1]')!, 1)).toEqual({ page: 2, line: 4 });
    expect(jumpTarget(pages, refOf('[2]')!, 1)).toEqual({ page: 2, line: 5 });
    expect(jumpTarget(pages, refOf('[3]')!, 1)).toBeNull();
    expect(jumpTarget(pages, refOf('Smith et al.')!, 1)).toEqual({ page: 2, line: 5 });
    expect(jumpTarget(pages, refOf('Smith (2019)')!, 1)).toEqual({ page: 2, line: 5 });
    expect(jumpTarget(pages, refOf('Smith (2020)')!, 1)).toBeNull();
    expect(jumpTarget(pages, refOf('(2)')!, 1)).toEqual({ page: 2, line: 2 });
    expect(bibliographyStart(pages)).toBe(2);
    expect(bibliographyStart([['a'], ['b'], ['c'], ['d'], ['e']])).toBe(4);
    expect(stemShared('Fig', 'Figure')).toBe(3);
    expect(stemShared('Table', 'Figure')).toBe(0);
  });

  it('prefers the nearest page, and a caption with a period over a bare mention', () => {
    const many: string[][] = [['Figure 2 in passing'], ['Figure 2. The real caption.'], ['Figure 2. A second caption, further off.'], ['Figure 2 again']];
    expect(jumpTarget(many, refOf('Figure 2')!, 4)).toEqual({ page: 3, line: 0 });
    expect(jumpTarget(many, refOf('Figure 2')!, 1)).toEqual({ page: 2, line: 0 });
  });
});

describe('smart jump, reading no more than it needs', () => {
  const body = (n: number) => [`page ${n} of the text`];
  const seek = async (pages: string[][], sel: string, from: number) => {
    const read: number[] = [];
    const hit = await seekTarget(pages.length, async (p) => { read.push(p); return pages[p - 1]!; }, refOf(sel)!, from);
    expect(hit).toEqual(jumpTarget(pages, refOf(sel)!, from));
    return { hit, read: read.sort((a, b) => a - b) };
  };

  it('an equation is found outward from the page, and the walk stops there', async () => {
    const pages = Array.from({ length: 40 }, (_, i) => body(i + 1));
    pages[21] = ['S = k ln W (3.12)'];
    pages[2] = ['an older S = k ln W (3.12)'];
    const { hit, read } = await seek(pages, '(3.12)', 20);
    expect(hit).toEqual({ page: 22, line: 0 });
    expect(read).toEqual([18, 19, 20, 21, 22]);
  });

  it('a bare mention of a figure does not stop the walk short of its caption', async () => {
    const pages = Array.from({ length: 12 }, (_, i) => body(i + 1));
    pages[4] = ['Figure 2 shows the isotherms of the gas'];
    pages[8] = ['Figure 2. Isotherms of a van der Waals gas'];
    const { hit, read } = await seek(pages, 'Fig. 2', 5);
    expect(hit).toEqual({ page: 9, line: 0 });
    expect(read).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it('a citation is read back from the end to the references, no further', async () => {
    const pages = Array.from({ length: 30 }, (_, i) => body(i + 1));
    pages[27] = ['References', '[1] Callen, Thermodynamics'];
    pages[28] = ['[7] Kittel, Thermal Physics'];
    const { hit, read } = await seek(pages, '[7]', 3);
    expect(hit).toEqual({ page: 29, line: 0 });
    expect(read).toEqual([28, 29, 30]);
  });

  it('nothing found is nothing, after every page; a walk told to stop reads no more', async () => {
    const pages = Array.from({ length: 6 }, (_, i) => body(i + 1));
    const { hit, read } = await seek(pages, '(9.9)', 3);
    expect(hit).toBeNull();
    expect(read).toEqual([1, 2, 3, 4, 5, 6]);
    let n = 0;
    expect(await seekTarget(6, async (p) => { n++; return pages[p - 1]!; }, refOf('(9.9)')!, 3, () => n < 1)).toBeNull();
    expect(n).toBe(1);
  });
});
