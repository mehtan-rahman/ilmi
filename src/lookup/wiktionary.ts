// Wiktionary, the dictionary ilmi looks words up in: one dictionary for every
// language, its entries in English. A page is read whole, as it is drawn, since
// only there are a word's vowels, its transliteration, gender and plural beside
// its senses. A form of another word (يكتبون, `gegangen`) is given as that word,
// with what form of it was chosen.

import { bare, formsOf, languageOf, nameOf, trimWord, vowelsAllow } from './words.js';

export interface Sense { text: string; example?: string }
export interface Entry {
  /** As a dictionary writes it, with its vowels. */
  word: string;
  /** Its language's code, as Wiktionary marks it. */
  lang: string;
  /** In Latin letters, or a Japanese word's kana. */
  reading: string;
  pos: string;
  gender: string;
  /** `plural كُتُب` and the like. */
  forms: string[];
  senses: Sense[];
}
/** An entry as its page has it: with `of`, only a form of another word. */
export interface PageEntry extends Entry { language: string; of?: { page: string; head: string } }
/** What was chosen, as a form of the word found: `plural`. */
export interface Found { page: string; language: string; entries: Entry[]; form?: string; others: string[] }

export type Get = (url: string) => Promise<unknown>;
export const PAGE = (title: string, language: string): string => `https://en.wiktionary.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}#${encodeURIComponent(language.replace(/ /g, '_'))}`;
const API = 'https://en.wiktionary.org/w/api.php?format=json&formatversion=2&';
const askPage = (title: string): string => `${API}action=parse&prop=text&redirects=1&disableeditsection=1&disabletoc=1&page=${encodeURIComponent(title)}`;
const askTitles = (titles: readonly string[]): string => `${API}action=query&titles=${titles.map(encodeURIComponent).join('%7C')}`;

const tidy = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').replace(/\s+([,;:.!?)])/g, '$1').trim();
function textOf(el: Element, without = ''): string {
  const c = el.cloneNode(true) as Element;
  for (const x of c.querySelectorAll(`style, script, rp, rt, sup${without}`)) x.remove();
  return tidy(c.textContent);
}

/** The word's own gender, before its other forms and theirs. */
function firstGender(line: Element): Element[] {
  const g = line.querySelector(':scope > .gender, :scope > b');
  return g?.tagName === 'B' || !g ? [] : [...g.querySelectorAll('abbr')];
}

/** A word's own line: how it is written, read, and what its other forms are. */
function headOf(line: Element): Pick<Entry, 'word' | 'lang' | 'reading' | 'gender' | 'forms'> | null {
  const strong = line.querySelector('.headword');
  if (!strong) return null;
  const kana = strong.querySelector('rt') ? [...strong.childNodes].map((n) => (n as Element).querySelector?.('rt')?.textContent ?? n.textContent).join('') : '';
  const tr = line.querySelector('.headword-tr');
  const latin = tr && !/needed/.test(tr.textContent ?? '') ? tidy(tr.textContent) : '';
  const forms: string[] = [];
  // `plural` in italics, and the form after it in bold: its first spelling is enough
  for (const i of line.querySelectorAll(':scope > i')) {
    let n: Element | null = i.nextElementSibling;
    while (n && n.tagName !== 'B' && n.tagName !== 'I') n = n.nextElementSibling;
    const name = tidy(i.textContent);
    if (n?.tagName !== 'B' || name === 'or' || name === 'and' || forms.length === 3) continue;
    const after = n.nextElementSibling?.classList.contains('mention-gloss-paren') ? n.nextElementSibling.nextElementSibling : n.nextElementSibling;
    forms.push(`${name} ${textOf(n)}${after?.classList.contains('tr') ? ` ${tidy(after.textContent)}` : ''}`);
  }
  return {
    word: textOf(strong), lang: strong.getAttribute('lang') ?? '',
    reading: [kana, latin].filter(Boolean).join(' '),
    gender: (firstGender(line)).map((a) => (a.getAttribute('title') ?? '').replace(/ (gender|number)$/, '')).filter(Boolean).join(' '),
    forms,
  };
}

/** The senses in a list: a sense with narrower ones under it is itself, or where it says nothing they are. */
function sensesOf(ol: Element): Sense[] {
  return [...ol.children].filter((li) => li.tagName === 'LI' && !li.classList.contains('mw-empty-elt')).flatMap(senseOf);
}
function senseOf(li: Element): Sense[] {
  const text = textOf(li, ', dl, ul, ol, .nyms, .HQToggle, .maintenance-line').replace(/[:;]$/, '');
  if (!text) return [...li.querySelectorAll(':scope > ol')].flatMap(sensesOf);
  const ex = li.querySelector(':scope > dl .e-example, :scope > ul .e-example');
  const example = ex ? textOf(ex) : '';
  return [{ text, ...(example && example.length < 200 ? { example } : {}) }];
}

/** Every entry of a page, in its order. */
export function readPage(html: string): PageEntry[] {
  const root = new DOMParser().parseFromString(html, 'text/html').body;
  const out: PageEntry[] = [];
  let language = '', pos = '', pinyin = '';
  for (const el of root.querySelectorAll('h2, h3, h4, h5, h6, .headword-line, [class*="pinyin-"], .zh-see')) {
    if (el.tagName === 'H2') { language = tidy(el.textContent); pos = ''; pinyin = ''; continue; }
    if (/^H\d$/.test(el.tagName)) { pos = tidy(el.textContent).toLowerCase(); continue; }
    if (/\bpinyin-/.test(el.className)) { pinyin ||= tidy((el.querySelector('.Latn') ?? el).textContent); continue; }
    // a simplified spelling that only points at the other
    if (el.classList.contains('zh-see')) {
      const a = el.querySelector<HTMLAnchorElement>('td > b a[href*="#Chinese"]');
      const page = a ? pageOf(a) : '';
      if (page) out.push({ word: '', lang: 'zh', reading: '', pos: '', gender: '', forms: [], senses: [], language, of: { page, head: page } });
      continue;
    }
    if (!el.classList.contains('headword-line')) continue;
    const head = headOf(el);
    let n: Element | null = (el.closest('p') ?? el).nextElementSibling;
    while (n && n.tagName !== 'OL' && !/^H\d$/.test(n.tagName) && !n.classList.contains('mw-heading')) n = n.nextElementSibling;
    if (!head || n?.tagName !== 'OL') continue;
    const senses = sensesOf(n);
    if (!senses.length) continue;
    const entry: PageEntry = { ...head, pos, senses, language };
    if (!entry.reading && language === 'Chinese') entry.reading = pinyin;
    // a form of another word when that is all it is; a word with senses of its own (كِتَاب, also a verb's noun) has those first
    const items = [...n.querySelectorAll(':scope > li:not(.mw-empty-elt)')];
    const isForm = (li: Element) => [...li.querySelectorAll('.form-of-definition-link')].some((x) => x.closest('li') === li);
    const first = items[0];
    const link = items.every(isForm) ? first?.querySelector('.form-of-definition-link') : null;
    const a = link?.querySelector<HTMLAnchorElement>('a[href^="/wiki/"]');
    if (a && first) {
      entry.of = { page: pageOf(a), head: textOf(link!.querySelector('.mention') ?? a) };
      // (one form of several is told under the sense: the first of them)
      const kid = first.querySelector(':scope > ol > li, :scope > dl > dd');
      const said = kid && /^inflection of /.test(senses[0]!.text) ? textOf(kid, ', dl, ol, ul') : senses[0]!.text.split(' of ')[0]!;
      // (the form itself is said again before some: يَكْتُبُونَ (yaktubūna): …)
      entry.senses = [{ text: tidy(said.replace(/^[^:]{0,80}:\s*(?=\p{L})/u, '')) }];
    } else if (items.some(isForm)) {
      entry.senses = [...items.filter((li) => !isForm(li)), ...items.filter(isForm)].flatMap((li) => senseOf(li));
    }
    out.push(entry);
  }
  return out;
}
function pageOf(a: HTMLAnchorElement): string {
  const path = (a.getAttribute('href') ?? '').replace(/^\/wiki\//, '').split('#')[0]!;
  try { return decodeURIComponent(path).replace(/_/g, ' '); } catch { return a.title; }
}

const pages = new Map<string, PageEntry[]>();
async function pageAt(title: string, get: Get): Promise<PageEntry[]> {
  const had = pages.get(title);
  if (had) return had;
  const r = (await get(askPage(title))) as { parse?: { text?: string }; error?: unknown };
  const got = typeof r?.parse?.text === 'string' ? readPage(r.parse.text) : [];
  if (pages.size > 200) pages.delete(pages.keys().next().value!);
  pages.set(title, got);
  return got;
}
/** Of `titles`, those that are pages, in the same order. */
async function there(titles: readonly string[], get: Get): Promise<string[]> {
  if (titles.length < 2) return [...titles];
  const r = (await get(askTitles(titles))) as { query?: { pages?: { title: string; missing?: boolean; invalid?: boolean }[]; normalized?: { from: string; to: string }[] } };
  const to = new Map((r?.query?.normalized ?? []).map((n) => [n.from, n.to]));
  const is = new Set((r?.query?.pages ?? []).filter((p) => !p.missing && !p.invalid).map((p) => p.title));
  return titles.filter((t) => is.has(to.get(t) ?? t));
}

/** How many pages one word is worth before it is given up. */
const TRIES = 4;

export interface Ask {
  /** The book's language, as it says. */
  book?: string | undefined;
  /** The language to read the word as, over what the book and the script say: Wiktionary's name of it. */
  language?: string | undefined;
  /** The sentence it stands in. */
  context?: string | undefined;
}

/** `text` in the dictionary; null when none of its forms is there. */
export async function lookUp(text: string, get: Get, ask: Ask = {}): Promise<Found | null> {
  const word = trimWord(text);
  const code = languageOf(word, ask.book);
  const want = ask.language ?? nameOf(code);
  const opens = new RegExp(`(?:^|[.!?…:]["'”’»)]*\\s+|["“‘«¿¡—])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'u').test((ask.context ?? '').trim());
  const titles = (await there(formsOf(word, code, opens), get)).slice(0, TRIES);
  let other: { title: string; all: PageEntry[] } | null = null;
  for (const title of titles) {
    const all = await pageAt(title, get);
    if (all.some((e) => e.language === want)) return gathered(title, all, want, word, get);
    if (all.length) other ??= { title, all };
  }
  return other && ask.language === undefined ? gathered(other.title, other.all, other.all[0]!.language, word, get) : null;
}

async function gathered(page: string, all: readonly PageEntry[], language: string, word: string, get: Get): Promise<Found> {
  const here = all.filter((e) => e.language === language);
  const fits = (e: PageEntry) => vowelsAllow(word, e.word || e.of?.head || '');
  const own = [...here.filter(fits), ...here.filter((e) => !fits(e))];
  const out: Entry[] = [];
  let form: string | undefined;
  const put = (e: PageEntry) => { const { language: _l, of: _o, ...rest } = e; if (!out.some((x) => x.word === rest.word && x.pos === rest.pos && x.senses[0]?.text === rest.senses[0]?.text)) out.push(rest); };
  let gone = 0;
  const went = new Set<string>();
  for (const e of own) {
    if (!e.of) { put(e); continue; }
    const key = `${e.of.page}\n${e.of.head}`;
    if (went.has(key)) continue;
    went.add(key);
    // the word it is a form of: of the several under one spelling, the one with those vowels
    const of = gone < 2 ? (gone++, (await pageAt(e.of.page, get)).filter((x) => x.language === language && !x.of)) : [];
    const same = of.filter((x) => x.word === e.of!.head);
    // (a simplified spelling stays the word, as it is what is being read)
    const lemma = e.word === '' ? of.map((x) => ({ ...x, word: page, forms: [`traditional ${e.of!.page}`] })) : same.length ? same : of.filter((x) => bare(x.word) === bare(e.of!.head));
    const kin = lemma.filter((x) => x.pos === e.pos);
    if (!lemma.length) { if (e.word) put({ ...e, senses: [{ text: `${e.senses[0]!.text} of ${e.of.head}` }] }); continue; }
    if (!out.length) form = e.senses[0]?.text;
    for (const x of kin.length ? kin : lemma) put(x);
  }
  return { page, language, entries: out, ...(form ? { form } : {}), others: [...new Set(all.map((e) => e.language))].filter((l) => l !== language) };
}
