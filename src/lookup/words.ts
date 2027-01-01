// A word as it stands in a book, and the forms a dictionary may have it under.
// A dictionary lists كتاب and not والكتاب, `l'homme` under `homme`, and
// a word that opens a sentence without its capital. `formsOf` gives every form
// worth asking for, the likeliest first; which of them exist is asked at once
// (`wiktionary.ts`), so a long list costs no more than a short one.

const EDGE = /^[\s\p{P}\p{S}]+|[\s\p{P}\p{S}]+$/gu;
/** Vowel marks, the small alef, a Qur'an's signs, and the stroke that only stretches a word. */
const TASHKEEL = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06DC\u06DF-\u06E8\u06EA-\u06ED\u0640]/g;
const NIQQUD = /[\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7]/g;
/** As many as Wiktionary takes in one question. */
const MOST = 50;

/** The words chosen, without what stands around them: spaces, quotes, a comma, a soft hyphen. */
export const trimWord = (text: string): string => text.normalize('NFC').replace(/[\u00AD\u200B\u200E\u200F\u2066-\u2069]/g, '').replace(/\s+/g, ' ').replace(EDGE, '').trim();
/** A word without its vowel marks. */
export const bare = (word: string): string => word.replace(TASHKEEL, '').replace(NIQQUD, '');

/** Few enough words to be in a dictionary, and words at all. */
export function isLookable(text: string): boolean {
  const w = trimWord(text);
  return /\p{L}/u.test(w) && w.split(' ').length <= 4 && w.length <= 60;
}

// ── the language ──
const ARABIC_SCRIPT = ['ar', 'fa', 'ur', 'ps', 'ku', 'ckb', 'ug', 'sd', 'ota'];
const CYRILLIC = ['ru', 'uk', 'be', 'bg', 'sr', 'mk', 'kk', 'ky', 'mn', 'tg'];
const DEVANAGARI = ['hi', 'mr', 'ne', 'sa'];
const SCRIPTS: readonly [RegExp, readonly string[], (w: string) => string][] = [
  [/\p{Script=Arabic}/u, ARABIC_SCRIPT, (w) => (/[ٹڈڑےں]/.test(w) ? 'ur' : /[پچژگکی]/.test(w) ? 'fa' : 'ar')],
  [/\p{Script=Hebrew}/u, ['he', 'yi'], () => 'he'],
  [/[\p{Script=Hiragana}\p{Script=Katakana}]/u, ['ja'], () => 'ja'],
  [/\p{Script=Hangul}/u, ['ko'], () => 'ko'],
  [/\p{Script=Han}/u, ['zh', 'ja', 'ko', 'vi'], () => 'zh'],
  [/\p{Script=Cyrillic}/u, CYRILLIC, (w) => (/[іїєґ]/i.test(w) ? 'uk' : 'ru')],
  [/\p{Script=Greek}/u, ['el', 'grc'], (w) => (/[\u1F00-\u1FFF]/.test(w) ? 'grc' : 'el')],
  [/\p{Script=Devanagari}/u, DEVANAGARI, () => 'hi'],
  [/\p{Script=Bengali}/u, ['bn'], () => 'bn'],
  [/\p{Script=Thai}/u, ['th'], () => 'th'],
  [/\p{Script=Armenian}/u, ['hy'], () => 'hy'],
  [/\p{Script=Georgian}/u, ['ka'], () => 'ka'],
  [/\p{Script=Tamil}/u, ['ta'], () => 'ta'],
];

/** The language of a word: what its book says it is in, where that is written in the word's script; else what the script tells. */
export function languageOf(word: string, book?: string): string {
  const said = (book ?? '').toLowerCase().split(/[-_]/)[0] ?? '';
  for (const [is, all, guess] of SCRIPTS) if (is.test(word)) return all.includes(said) ? said : guess(word);
  return said && said !== 'und' && !SCRIPTS.some(([, all]) => all.includes(said) && said !== 'vi' && said !== 'ku' && said !== 'sr') ? said : 'en';
}

const NAMES: Record<string, string> = { sr: 'Serbo-Croatian', hr: 'Serbo-Croatian', bs: 'Serbo-Croatian', sh: 'Serbo-Croatian', no: 'Norwegian Bokmål', fil: 'Tagalog', ku: 'Northern Kurdish', ps: 'Pashto', ota: 'Ottoman Turkish' };
/** A language's name as Wiktionary heads its entries. */
export function nameOf(code: string): string {
  try { return NAMES[code] ?? new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code; } catch { return code; }
}

// ── the forms ──
const arabicVariants = (w: string): string[] => {
  const out: string[] = [];
  if (w.startsWith('ا')) out.push(`أ${w.slice(1)}`, `إ${w.slice(1)}`, `آ${w.slice(1)}`);
  if (w.endsWith('ه')) out.push(`${w.slice(0, -1)}ة`);
  if (w.endsWith('ي')) out.push(`${w.slice(0, -1)}ى`);
  if (w.endsWith('ى')) out.push(`${w.slice(0, -1)}ي`);
  // (an accusative's alif: كتابًا)
  if (w.endsWith('ا') && w.length > 3) out.push(w.slice(0, -1));
  return out;
};
const PRONOUNS = ['هما', 'كما', 'هم', 'هن', 'كم', 'كن', 'ها', 'نا', 'ني', 'ه', 'ك', 'ي'];
const ENDINGS = ['ون', 'ين', 'ان', 'ات'];

function arabic(word: string): string[] {
  const w = bare(word).replace(/ٱ/g, 'ا');
  const heads: string[] = [];
  const head = (from: string, n: number) => { if (from.length - n >= 2) heads.push(from.slice(n)); };
  const rests = [w, ...(/^[وف]/.test(w) && w.length > 3 ? [w.slice(1)] : [])];
  for (const r of rests) {
    // what begins with the article is that word with it, before it is anything else
    if (r !== w && !r.startsWith('ال')) head(r, 0);
    for (const p of ['ال', 'بال', 'كال']) if (r.startsWith(p)) head(r, p.length);
    if (r.startsWith('لل')) { head(r, 2); head(r, 1); }
    if (r !== w && r.startsWith('ال')) head(r, 0);
    if (/^[بكل]/.test(r)) head(r, 1);
    if (/^س[يتنأ]/.test(r)) head(r, 1);
  }
  const stems = [w, ...heads];
  const tails: string[] = [];
  for (const s of stems) {
    for (const p of PRONOUNS) {
      if (!s.endsWith(p) || s.length - p.length < 2) continue;
      const r = s.slice(0, -p.length);
      if (r.endsWith('ت')) tails.push(`${r.slice(0, -1)}ة`);
      if (r.endsWith('ا')) tails.push(`${r.slice(0, -1)}ى`);
      if (r.endsWith('و')) tails.push(`${r}ا`);
      tails.push(r);
    }
  }
  for (const s of stems) for (const e of ENDINGS) if (s.endsWith(e) && s.length - 2 >= 3) tails.push(s.slice(0, -2), `${s.slice(0, -2)}ة`);
  return [w, ...arabicVariants(w), ...heads, ...heads.flatMap(arabicVariants), ...tails, ...tails.flatMap(arabicVariants)];
}

function persian(word: string): string[] {
  const w = bare(word).replace(/ي/g, 'ی').replace(/ك/g, 'ک');
  const out = [w, w.replace(/\u200C/g, '')];
  const cut = w.replace(/^(?:ن?می)\u200C?/, '').replace(/\u200C?(?:هایی|های|ها|ترین|تر|ام|ات|اش|ای|ی)$/, '');
  for (const s of [w.replace(/\u200C?(?:هایی|های|ها)$/, ''), cut]) if (s.length >= 2) out.push(s);
  return out;
}

function hebrew(word: string): string[] {
  const w = bare(word);
  const out = [w];
  for (let i = 1; i <= 2; i++) if (w.length - i >= 2 && new RegExp(`^[והבלמשכ]{${i}}`).test(w)) out.push(w.slice(i));
  return out;
}

/** The forms to ask for, the likeliest first. `opens`: the word opens its sentence, so its capital may be the sentence's. */
export function formsOf(text: string, lang: string, opens = false): string[] {
  const word = trimWord(text);
  if (!word) return [];
  let out: string[];
  if (lang === 'ar') out = arabic(word);
  else if (/\p{Script=Arabic}/u.test(word)) out = persian(word);
  else if (lang === 'he' || lang === 'yi') out = hebrew(word);
  else {
    const w = word.replace(/[’ʼ]/g, "'");
    const low = w.toLocaleLowerCase(lang === 'tr' || lang === 'az' ? lang : undefined);
    out = opens && low !== w ? [low, w] : [w, low];
    for (const f of [...out]) {
      const cut = f.replace(/^(?:\p{L}{1,2}|qu|jusqu|lorsqu|puisqu|quelqu|dell|nell|sull|dall|all|un)'(?=\p{L}{2})/iu, '').replace(/'s?$/, '');
      if (cut !== f) out.push(cut);
    }
    // (a stress or a length shown for the reader: замо́к, amīcus)
    if (['ru', 'uk', 'be', 'bg', 'la', 'sr'].includes(lang)) out.push(...out.map((f) => f.normalize('NFD').replace(/[\u0301\u0300\u0304\u0306](?!\u0306)/g, (m, i: number, s: string) => (m === '\u0306' && /[иИуУ]/.test(s[i - 1] ?? '') ? m : '')).normalize('NFC')));
    // a compound across a line, and its first word alone last
    if (w.includes(' ')) out.push(w.replace(/ /g, '-'));
  }
  return [...new Set(out)].filter((f) => f.length > 0 && !/[|#<>[\]{}]/.test(f)).slice(0, MOST);
}

/** Whether the vowels written on the word chosen allow the dictionary's: كُتُب is not كَتَبَ. Words with none allow any. The last letter's are its case's, and say nothing. */
export function vowelsAllow(chosen: string, head: string): boolean {
  const letters = (s: string) => [...s.normalize('NFC').matchAll(/([^\u064B-\u0655\u0670\u0640])([\u064B-\u0655\u0670\u0640]*)/gu)].map((m) => ({ l: m[1]!, v: m[2]!.replace(/[\u0652\u0640]/g, '') }));
  const want = letters(head);
  const all = letters(trimWord(chosen));
  const at = all.map((x) => x.l).join('').lastIndexOf(want.map((x) => x.l).join(''));
  if (at < 0) return true;
  const SHADDA = '\u0651';
  return want.slice(0, -1).every((h, i) => {
    // (the article doubles the letter after it)
    const given = at > 0 && i === 0 ? all[at]!.v.replace(SHADDA, '') : all[at + i]!.v;
    if (!given || !h.v) return true;
    return [...given].sort().join('') === [...h.v].sort().join('') || given === SHADDA && h.v.includes(SHADDA);
  });
}
