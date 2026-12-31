// MathML as TeX: what a formula out of a book in EPUB or a web page is
// written as in a card, a passage's name or a clipping, where ilmi's math is
// `$…$`. The TeX the page has beside the formula is taken when it is there
// (`data-latex`, an annotation); else it is written from the markup, in what
// KaTeX reads. Pure over a DOM element.

const SIGNS: Record<string, string> = {
  α: 'alpha', β: 'beta', γ: 'gamma', δ: 'delta', ε: 'varepsilon', ϵ: 'epsilon', ζ: 'zeta', η: 'eta', θ: 'theta', ϑ: 'vartheta', ι: 'iota', κ: 'kappa', λ: 'lambda', μ: 'mu', ν: 'nu', ξ: 'xi',
  π: 'pi', ρ: 'rho', σ: 'sigma', ς: 'varsigma', τ: 'tau', υ: 'upsilon', φ: 'varphi', ϕ: 'phi', χ: 'chi', ψ: 'psi', ω: 'omega',
  Γ: 'Gamma', Δ: 'Delta', Θ: 'Theta', Λ: 'Lambda', Ξ: 'Xi', Π: 'Pi', Σ: 'Sigma', Υ: 'Upsilon', Φ: 'Phi', Ψ: 'Psi', Ω: 'Omega',
  ℏ: 'hbar', ħ: 'hbar', ℓ: 'ell', ℜ: 'Re', ℑ: 'Im', ℵ: 'aleph', '∂': 'partial', '∇': 'nabla', '∞': 'infty', '∅': 'emptyset', '∀': 'forall', '∃': 'exists', '¬': 'neg', '∠': 'angle', '△': 'triangle', '□': 'square', '⊤': 'top', '⊥': 'bot',
  '±': 'pm', '∓': 'mp', '×': 'times', '÷': 'div', '⋅': 'cdot', '·': 'cdot', '∗': 'ast', '∘': 'circ', '•': 'bullet', '⊕': 'oplus', '⊗': 'otimes', '⊙': 'odot', '†': 'dagger', '‡': 'ddagger', '∧': 'wedge', '∨': 'vee', '∩': 'cap', '∪': 'cup', '∖': 'setminus',
  '≤': 'leq', '≥': 'geq', '⩽': 'leq', '⩾': 'geq', '≠': 'neq', '≡': 'equiv', '≈': 'approx', '∼': 'sim', '≃': 'simeq', '≅': 'cong', '∝': 'propto', '≪': 'll', '≫': 'gg', '≺': 'prec', '≻': 'succ', '∈': 'in', '∉': 'notin', '∋': 'ni', '⊂': 'subset', '⊃': 'supset', '⊆': 'subseteq', '⊇': 'supseteq', '∣': 'mid', '∥': 'parallel', '⊢': 'vdash', '⊨': 'models',
  '→': 'to', '←': 'leftarrow', '↔': 'leftrightarrow', '⇒': 'Rightarrow', '⇐': 'Leftarrow', '⇔': 'Leftrightarrow', '↦': 'mapsto', '⟶': 'longrightarrow', '⟹': 'Longrightarrow', '⟺': 'Longleftrightarrow', '↑': 'uparrow', '↓': 'downarrow', '⇀': 'rightharpoonup', '⇌': 'rightleftharpoons',
  '∑': 'sum', '∏': 'prod', '∐': 'coprod', '∫': 'int', '∬': 'iint', '∭': 'iiint', '∮': 'oint', '⋃': 'bigcup', '⋂': 'bigcap', '⋁': 'bigvee', '⋀': 'bigwedge', '⨁': 'bigoplus', '⨂': 'bigotimes', '√': 'surd',
  '…': 'ldots', '⋯': 'cdots', '⋮': 'vdots', '⋱': 'ddots', '⟨': 'langle', '⟩': 'rangle', '〈': 'langle', '〉': 'rangle', '⌈': 'lceil', '⌉': 'rceil', '⌊': 'lfloor', '⌋': 'rfloor', '‖': '|', '{': '{', '}': '}', '#': '#', '%': '%', '&': '&', $: '$', _: '_', '\\': 'backslash',
};
const DOUBLE: Record<string, string> = { ℝ: 'R', ℕ: 'N', ℤ: 'Z', ℚ: 'Q', ℂ: 'C', ℙ: 'P', ℍ: 'H' };
const FUNCTIONS = new Set(['arccos', 'arcsin', 'arctan', 'arg', 'cos', 'cosh', 'cot', 'coth', 'csc', 'deg', 'det', 'dim', 'exp', 'gcd', 'hom', 'inf', 'ker', 'lg', 'lim', 'liminf', 'limsup', 'ln', 'log', 'max', 'min', 'Pr', 'sec', 'sin', 'sinh', 'sup', 'tan', 'tanh']);
const FACES: Record<string, string> = { bold: 'mathbf', 'bold-italic': 'boldsymbol', 'double-struck': 'mathbb', script: 'mathcal', fraktur: 'mathfrak', 'sans-serif': 'mathsf', monospace: 'mathtt' };
const OVER: Record<string, string> = { '^': 'hat', ˆ: 'hat', '\u0302': 'hat', '\u0303': 'tilde', '\u0304': 'bar', '\u0305': 'overline', '\u0307': 'dot', '\u0308': 'ddot', '\u030c': 'check', '¯': 'bar', '‾': 'overline', ˉ: 'bar', '_': 'overline', '~': 'tilde', '˜': 'tilde', '∼': 'tilde', '˙': 'dot', '.': 'dot', '¨': 'ddot', '→': 'vec', '\u20d7': 'vec', ˇ: 'check', '˘': 'breve', '⏞': 'overbrace' };
const UNDER: Record<string, string> = { '_': 'underline', '¯': 'underline', '‾': 'underline', '\u0332': 'underline', '⏟': 'underbrace' };
/** Bases whose limits stand over and under them. */
const LIMITS = /^\\(?:sum|prod|coprod|int|iint|iiint|oint|big\w+|lim|liminf|limsup|max|min|sup|inf|det|gcd|Pr|underbrace|overbrace)\b/;
const OPENS = new Set(['(', '[', '{', '|', '‖', '⟨', '⌈', '⌊', '〈']);
const CLOSES = new Set([')', ']', '}', '|', '‖', '⟩', '⌉', '⌋', '〉']);
const TALL = 'mfrac, mtable, munder, mover, munderover, msqrt, mroot';

const nameOf = (e: Element): string => e.localName.toLowerCase();
const kids = (e: Element): Element[] => [...e.children].filter((c) => !/^annotation/.test(nameOf(c)));
const said = (e: Element): string => (e.textContent ?? '').replace(/[\u2061-\u2064\u200b\ufeff]/g, '').replace(/\s+/g, ' ').trim();
const group = (s: string): string => `{${s.trim()}}`;

/** Letters and signs, each as TeX says it. */
const signs = (s: string): string => [...s].map((c) => {
  if (DOUBLE[c]) return `\\mathbb{${DOUBLE[c]}}`;
  if (SIGNS[c]) return /^[A-Za-z]/.test(SIGNS[c]) ? `\\${SIGNS[c]} ` : `\\${SIGNS[c]}`;
  if (c === '−' || c === '‐' || c === '–') return '-';
  if (c === '′' || c === '‵') return "'";
  if (c === '″') return "''";
  if (c === '\u00a0') return '~';
  // 𝐱 is a bold x, 𝑥 an x
  const plain = c.normalize('NFKC');
  if (plain === c || plain.length !== 1) return c;
  const cp = c.codePointAt(0)!;
  const greek = SIGNS[plain] ? `\\${SIGNS[plain]} ` : plain;
  return cp >= 0x1d400 && cp <= 0x1d433 || cp >= 0x1d7ce && cp <= 0x1d7d7 ? `\\mathbf{${greek}}` : cp >= 0x1d538 && cp <= 0x1d56b ? `\\mathbb{${greek}}` : cp >= 0x1d49c && cp <= 0x1d4cf ? `\\mathcal{${greek}}` : greek;
}).join('');

const words = (s: string): string => `\\text{${s.replace(/[\\{}$%#&_^~]/g, (c) => (c === '\\' ? '/' : c === '^' || c === '~' ? ' ' : `\\${c}`))}}`;

function row(es: Element[]): string {
  // a pair of fences round something tall grows with it
  const a = es[0];
  const b = es[es.length - 1];
  if (a && b && es.length > 2 && nameOf(a) === 'mo' && nameOf(b) === 'mo' && OPENS.has(said(a)) && CLOSES.has(said(b)) && es.slice(1, -1).some((e) => e.matches(TALL) || e.querySelector(TALL))) {
    return `\\left${signs(said(a))} ${es.slice(1, -1).map(one).join('')} \\right${signs(said(b))} `;
  }
  return es.map(one).join('');
}

/** What scripts stand on: braced unless it is one thing already. */
const base = (e: Element | undefined): string => {
  const t = (e ? one(e) : '').trim();
  return /^(?:\\?[^\\{}\s]|\\[A-Za-z]+|\\[a-z]+\{[^{}]*\})$/.test(t) ? t : group(t);
};
const script = (mark: '_' | '^', e: Element | undefined): string => {
  const t = e ? one(e).trim() : '';
  if (!t) return '';
  return mark === '^' && /^'+$/.test(t) ? t : `${mark}${t.length === 1 ? t : group(t)}`;
};

function one(e: Element): string {
  const k = kids(e);
  const t = said(e);
  switch (nameOf(e)) {
    case 'mi': {
      const face = FACES[e.getAttribute('mathvariant') ?? ''];
      if (face) return `\\${face}{${signs(t).trim()}}`;
      if (FUNCTIONS.has(t)) return `\\${t} `;
      return [...t].length > 1 && /^[A-Za-z0-9 ]+$/.test(t) ? `\\mathrm{${t.replace(/ /g, '~')}}` : signs(t);
    }
    case 'mn': return FACES[e.getAttribute('mathvariant') ?? ''] ? `\\${FACES[e.getAttribute('mathvariant')!]}{${signs(t)}}` : signs(t);
    case 'mo': return FUNCTIONS.has(t) ? `\\${t} ` : /^[A-Za-z]{2,}$/.test(t) ? `\\operatorname{${t}} ` : signs(t);
    case 'mtext': case 'ms': return t ? words((e.textContent ?? '').replace(/\s+/g, ' ')) : '';
    case 'mspace': return parseFloat(e.getAttribute('width') ?? '') >= 0.9 ? '\\quad ' : '\\,';
    case 'semantics': return k[0] ? one(k[0]) : '';
    case 'mfrac': {
      const [a, b] = [k[0] ? one(k[0]) : '', k[1] ? one(k[1]) : ''];
      return /^0(?!\.\d*[1-9])/.test(e.getAttribute('linethickness') ?? '') ? `\\genfrac{}{}{0pt}{}${group(a)}${group(b)}` : `\\frac${group(a)}${group(b)}`;
    }
    case 'msqrt': return `\\sqrt${group(row(k))}`;
    case 'mroot': return `\\sqrt[${k[1] ? one(k[1]).trim() : ''}]${group(k[0] ? one(k[0]) : '')}`;
    case 'msub': return base(k[0]) + script('_', k[1]);
    case 'msup': return base(k[0]) + script('^', k[1]);
    case 'msubsup': return base(k[0]) + script('_', k[1]) + script('^', k[2]);
    case 'mover': case 'munder': case 'munderover': {
      const under = nameOf(e) === 'mover' ? undefined : k[1];
      const over = nameOf(e) === 'mover' ? k[1] : k[2];
      const on = (k[0] ? one(k[0]) : '').trim();
      if (LIMITS.test(on)) return `${on}${script('_', under)}${script('^', over)} `;
      let out = on;
      if (over) { const f = OVER[said(over)]; out = f ? `\\${f}${group(out)}` : `\\overset${group(one(over))}${group(out)}`; }
      if (under) { const f = UNDER[said(under)]; out = f ? `\\${f}${group(out)}` : `\\underset${group(one(under))}${group(out)}`; }
      return out;
    }
    case 'mmultiscripts': {
      const cut = k.findIndex((c) => nameOf(c) === 'mprescripts');
      const after = k.slice(1, cut < 0 ? undefined : cut);
      const pairs = (es: Element[]) => Array.from({ length: Math.ceil(es.length / 2) }, (_, i) => script('_', es[2 * i]) + script('^', es[2 * i + 1])).join('{}');
      return `${cut < 0 ? '' : `{}${pairs(k.slice(cut + 1))}`}${base(k[0])}${pairs(after)}`;
    }
    case 'mtable': {
      const lines = k.map((r) => kids(r).map((c) => row(kids(c).length ? kids(c) : [c]).trim()).join(' & '));
      const env = /right\s+left/.test(e.getAttribute('columnalign') ?? '') ? 'aligned' : 'matrix';
      return `\\begin{${env}} ${lines.join(' \\\\ ')} \\end{${env}}`;
    }
    case 'mfenced': {
      const seps = (e.getAttribute('separators') ?? ',').replace(/\s/g, '');
      const inner = k.map((c, i) => (i ? signs(seps[i - 1] ?? seps[seps.length - 1] ?? '') : '') + one(c)).join('');
      return `\\left${signs(e.getAttribute('open') ?? '(') || '.'} ${inner} \\right${signs(e.getAttribute('close') ?? ')') || '.'} `;
    }
    case 'mphantom': return `\\phantom${group(row(k))}`;
    case 'none': case 'mprescripts': return '';
    default: return k.length ? row(k) : signs(t);
  }
}

/** A `<math>` element's TeX, without its dollars. */
export function texOfMath(math: Element): string {
  const own = math.getAttribute('data-latex') ?? [...math.getElementsByTagName('*')].find((x) => nameOf(x) === 'annotation' && /tex/i.test(x.getAttribute('encoding') ?? ''))?.textContent ?? '';
  const tex = own.trim() || one(math);
  return tex.replace(/\s+/g, ' ').replace(/(\\[A-Za-z]+) (?=[}_^])/g, '$1').trim();
}
