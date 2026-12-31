// @vitest-environment jsdom
// MathML written as TeX: what KaTeX reads, for the shapes a book has.

import katex from 'katex';
import { describe, expect, it } from 'vitest';
import { texOfMath } from '../mathml.js';

const tex = (inner: string, attrs = ''): string => {
  const t = document.createElement('template');
  t.innerHTML = `<math${attrs}>${inner}</math>`;
  const out = texOfMath(t.content.firstElementChild!);
  expect(() => katex.renderToString(out, { throwOnError: true, strict: false })).not.toThrow();
  return out;
};

describe('MathML as TeX', () => {
  it('takes the TeX that is beside it', () => {
    expect(tex('<semantics><mi>a</mi><annotation encoding="application/x-tex">a \\neq\n 0</annotation></semantics>')).toBe('a \\neq 0');
    expect(tex('<mi>a</mi>', ' data-latex="\\alpha"')).toBe('\\alpha');
  });
  it('writes scripts, fractions and roots', () => {
    expect(tex('<msup><mi>x</mi><mn>2</mn></msup><mo>+</mo><msub><mi>a</mi><mrow><mi>i</mi><mi>j</mi></mrow></msub>')).toBe('x^2+a_{ij}');
    expect(tex('<mfrac><mrow><mo>−</mo><mi>b</mi></mrow><mrow><mn>2</mn><mi>a</mi></mrow></mfrac><msqrt><mi>x</mi><mi>y</mi></msqrt><mroot><mi>x</mi><mn>3</mn></mroot>')).toBe('\\frac{-b}{2a}\\sqrt{xy}\\sqrt[3]{x}');
    expect(tex('<msup><mi>f</mi><mo>′</mo></msup><mo>&#x2061;</mo><mo>(</mo><mi>x</mi><mo>)</mo>')).toBe("f'(x)");
    expect(tex('<msup><mrow><mi>a</mi><mi>b</mi></mrow><mn>12</mn></msup>')).toBe('{ab}^{12}');
  });
  it('writes signs, functions and faces', () => {
    expect(tex('<mi>sin</mi><mo>&#x2061;</mo><mi>θ</mi><mo>≤</mo><mi>∞</mi>')).toBe('\\sin \\theta \\leq \\infty');
    expect(tex('<mi mathvariant="double-struck">R</mi><mi>ℝ</mi><mi mathvariant="bold">v</mi><mi>𝐱</mi><mi>𝑥</mi><mi>eff</mi>')).toBe('\\mathbb{R}\\mathbb{R}\\mathbf{v}\\mathbf{x}x\\mathrm{eff}');
    expect(tex('<mi>x</mi><mtext> if 5% &amp; $3 </mtext>')).toBe('x\\text{ if 5\\% \\& \\$3 }');
  });
  it('writes limits, accents and what stands before a base', () => {
    expect(tex('<munderover><mo>∑</mo><mrow><mi>i</mi><mo>=</mo><mn>1</mn></mrow><mi>n</mi></munderover><msubsup><mo>∫</mo><mn>0</mn><mi>π</mi></msubsup><munder><mi>lim</mi><mrow><mi>x</mi><mo>→</mo><mn>0</mn></mrow></munder>'))
      .toBe('\\sum_{i=1}^n \\int_0^{\\pi}\\lim_{x\\to 0}');
    expect(tex('<mover><mi>v</mi><mo>→</mo></mover><mover accent="true"><mi>x</mi><mo>^</mo></mover><mover><mi>A</mi><mo>\u0302</mo></mover><munder><mi>a</mi><mi>b</mi></munder>')).toBe('\\vec{v}\\hat{x}\\hat{A}\\underset{b}{a}');
    expect(tex('<mmultiscripts><mi>C</mi><mprescripts></mprescripts><mn>6</mn><mn>14</mn></mmultiscripts>')).toBe('{}_6^{14}C');
  });
  it('grows a fence round what is tall, and writes a matrix', () => {
    expect(tex('<mrow><mo>(</mo><mfrac><mn>1</mn><mn>2</mn></mfrac><mo>)</mo></mrow>')).toBe('\\left( \\frac{1}{2} \\right)');
    expect(tex('<mrow><mo>[</mo><mtable><mtr><mtd><mn>1</mn></mtd><mtd><mn>0</mn></mtd></mtr><mtr><mtd><mn>0</mn></mtd><mtd><mn>1</mn></mtd></mtr></mtable><mo>]</mo></mrow>')).toBe('\\left[ \\begin{matrix} 1 & 0 \\\\ 0 & 1 \\end{matrix} \\right]');
    expect(tex('<mrow><mo>{</mo><mi>x</mi><mo>}</mo></mrow>')).toBe('\\{x\\}');
  });
});
