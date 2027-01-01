// @vitest-environment jsdom
// Words looked up, over parts of Wiktionary's own pages as they came on 31 December 2026 (`pages.json`; text of
// Wiktionary's authors, CC BY-SA 4.0).
import { describe, expect, it } from 'vitest';
import { parse, serialize } from '../../format/index.js';
import { aboutOf, cardOf, shortened, formsOf, isLookable, languageOf, languageTag, lookUp, nameOf, readPage, trimWord, vocabCard, vowelsAllow, type Ask, type Get } from '../index.js';
import pages from './pages.json' with { type: 'json' };

const P = pages as Record<string, string>;
const asked: string[] = [];
/** The dictionary as it answers: which titles there are, and a page. */
const get: Get = async (url) => {
  const q = new URL(url).searchParams;
  asked.push(url);
  if (q.get('action') === 'query') return { query: { pages: q.get('titles')!.split('|').map((title) => ({ title, ...(P[title] ? {} : { missing: true }) })) } };
  const text = P[q.get('page')!];
  return text ? { parse: { text } } : { error: { code: 'missingtitle' } };
};
const first = async (w: string, ask: Ask = {}) => { const f = await lookUp(w, get, ask); const e = f?.entries[0]; return f && e ? { in: f.language, word: e.word, reading: e.reading, pos: e.pos, sense: e.senses[0]!.text, form: f.form, about: aboutOf(e) } : null; };

describe('a word as chosen', () => {
  it('loses what stands around it, and a soft hyphen', () => {
    expect(trimWord(' “appre\u00ADciate,” ')).toBe('appreciate');
    expect(trimWord('«كِتَابٌ»،')).toBe('كِتَابٌ');
  });
  it('is looked up alone or in a short phrase, not as a passage', () => {
    expect(isLookable('as well as')).toBe(true);
    expect(isLookable('We three here are gentlemen')).toBe(false);
    expect(isLookable('1999')).toBe(false);
    expect(isLookable('…')).toBe(false);
  });
  it('is in the language of its book when that is written so, else what its script says', () => {
    expect([languageOf('chat', 'fr-FR'), languageOf('chat'), languageOf('كتاب', 'en'), languageOf('کتاب'), languageOf('کتاب', 'ur'), languageOf('chat', 'ar'), languageOf('勉強', 'ja'), languageOf('勉強'), languageOf('べんきょう'), languageOf('книга'), languageOf('їжа'), languageOf('ספר')])
      .toEqual(['fr', 'en', 'ar', 'fa', 'ur', 'en', 'ja', 'zh', 'ja', 'ru', 'uk', 'he']);
    expect([nameOf('ar'), nameOf('fa'), nameOf('hr'), nameOf('zh')]).toEqual(['Arabic', 'Persian', 'Serbo-Croatian', 'Chinese']);
  });
});

describe('the forms asked for', () => {
  const has = (w: string, lang: string, want: string) => { const f = formsOf(w, lang); expect(f, `${w} → ${want}`).toContain(want); return f; };
  it('arabic: without its vowels, what is joined to its front and its end, and a hamza left off', () => {
    for (const [w, want] of [['وَالْكِتَابُ', 'كتاب'], ['بالكتاب', 'كتاب'], ['للكتاب', 'كتاب'], ['فسيكتبون', 'يكتبون'], ['كتابهم', 'كتاب'], ['مدرسته', 'مدرسة'], ['هداه', 'هدى'], ['كتابًا', 'كتاب'], ['الى', 'إلى'], ['احمد', 'أحمد'], ['المدرسه', 'مدرسة'], ['المهندسون', 'مهندس']] as const) has(w, 'ar', want);
  });
  it('the word itself before anything cut from it', () => {
    expect(formsOf('كتاب', 'ar')[0]).toBe('كتاب');
    expect(formsOf('الله', 'ar')[0]).toBe('الله');
    expect(formsOf('والكتاب', 'ar').indexOf('كتاب')).toBeLessThan(formsOf('والكتاب', 'ar').indexOf('الكتاب'));
  });
  it('others: an elision, a possessive, a capital that is the sentence’s, a stress shown, a prefix', () => {
    has('l’homme', 'fr', 'homme'); has('reader’s', 'en', 'reader'); has('за́мок', 'ru', 'замок'); has('amīcus', 'la', 'amicus'); has('הספר', 'he', 'ספר'); has('کتاب‌های', 'fa', 'کتاب');
    expect(formsOf('Still', 'en', true)).toEqual(['still', 'Still']);
    expect(formsOf('Paris', 'en')).toEqual(['Paris', 'paris']);
    // й is a letter, not a letter with a mark
    expect(formsOf('мой', 'ru')).toEqual(['мой']);
  });
  it('never more than one question takes, nor what a title cannot hold', () => {
    for (const w of ['وبالمستشفياتهما', 'فسيكتبونها', 'ولاحتياجاتهم']) expect(formsOf(w, 'ar').length).toBeLessThanOrEqual(50);
    expect(formsOf('a|b', 'en')).toEqual([]);
  });
});

describe('a word found', () => {
  it('arabic: its vowels, how it is read, its plural, and its own sense before a verb’s noun', async () => {
    expect(await first('كتاب')).toEqual({ in: 'Arabic', word: 'كِتَاب', reading: 'kitāb', pos: 'noun', sense: 'book', form: undefined, about: 'noun, kitāb, masculine, plural كُتُب kutub' });
  });
  it('with what is joined to it', async () => {
    for (const w of ['وَالْكِتَابِ', 'بالكتاب', 'كتابهم']) expect((await first(w))?.word, w).toBe('كِتَاب');
    expect((await first('مدرسته'))?.word).toBe('مَدْرَسَة');
  });
  it('a form of a verb is its verb, and says which form', async () => {
    const r = await first('يكتبون');
    expect(r).toMatchObject({ word: 'كَتَبَ', reading: 'kataba', pos: 'verb', form: 'third-person masculine plural non-past active indicative' });
  });
  it('the vowels written choose between words spelt alike', async () => {
    expect(vowelsAllow('كُتُبٌ', 'كَتَبَ')).toBe(false);
    expect(vowelsAllow('كُتُبٌ', 'كُتُب')).toBe(true);
    expect(vowelsAllow('كتب', 'كَتَبَ')).toBe(true);
    expect((await first('كُتُبٌ'))).toMatchObject({ word: 'كِتَاب', form: 'plural' });
    expect((await first('كَتَبَ'))?.word).toBe('كَتَبَ');
  });
  it('english, german, french, chinese, japanese', async () => {
    expect(await first('appreciated')).toMatchObject({ word: 'appreciate', pos: 'verb', form: 'simple past and past participle' });
    expect(await first('Hunde', { book: 'de' })).toMatchObject({ in: 'German', word: 'Hund', about: 'noun, masculine, genitive Hundes, plural Hunde, diminutive Hündchen' });
    expect(await first('l’homme', { book: 'fr' })).toMatchObject({ in: 'French', word: 'homme' });
    expect(await first('学习')).toMatchObject({ in: 'Chinese', word: '学习', reading: 'xuéxí', about: 'verb, xuéxí, traditional 學習' });
    expect(await first('勉強', { book: 'ja' })).toMatchObject({ in: 'Japanese', word: '勉強', reading: 'べんきょう benkyō' });
    expect(await first('勉強')).toMatchObject({ in: 'Chinese', reading: 'miǎnqiǎng' });
  });
  it('another language of the same spelling is offered, and read when asked for', async () => {
    const f = await lookUp('勉強', get, { book: 'ja' });
    expect(f?.others).toEqual(['Chinese']);
    expect((await lookUp('勉強', get, { book: 'ja', language: 'Chinese' }))?.language).toBe('Chinese');
    expect(await lookUp('勉強', get, { language: 'French' })).toBeNull();
  });
  it('not there is null, after one question; an answer that is not the dictionary’s throws nothing', async () => {
    asked.length = 0;
    expect(await lookUp('بيسبسيب', get)).toBeNull();
    expect(asked.length).toBe(1);
    expect(readPage('<p>nothing</p>')).toEqual([]);
  });
  it('the question holds the words alone', async () => {
    asked.length = 0;
    await lookUp('appreciate', get, { book: 'en', context: 'I appreciate still more your present kindness.' });
    expect(asked.join(' ')).not.toMatch(/kindness|present/);
  });
});

describe('its card', () => {
  it('a sentence as long as a page is what is about the word, cut between words', () => {
    const long = `${'before it '.repeat(40)}candle ${'after it '.repeat(40)}`.trim();
    const s = shortened(long, 'candle');
    expect(s).toMatch(/^… (before|it) .* candle .* (after|it) …$/);
    expect(s.length).toBeLessThanOrEqual(164);
    expect(shortened(`candle ${'after it '.repeat(40)}`, 'candle')).toMatch(/^candle after/);
    expect(shortened('a candle', 'candle')).toBe('a candle');
  });
  it('the word in front; its sense, its forms and the sentence behind', async () => {
    const f = (await lookUp('والكتاب', get))!;
    const e = f.entries[0]!;
    const text = vocabCard(e, e.senses[0]!, 'قرأ الرسالة والكتاب في يوم واحد.', 'والكتاب');
    expect(text).toBe('كِتَاب :: book\nnoun, kitāb, masculine, plural كُتُب kutub\nقرأ الرسالة والكتاب في يوم واحد.');
    const { doc, diagnostics } = parse(`---\ntype: deck\n---\n\n${text}\n<!-- sr tag=${languageTag(f.language)} -->\n`) as ReturnType<typeof parse> & { diagnostics?: unknown[] };
    expect(diagnostics ?? []).toEqual([]);
    expect(doc.blocks.filter((b) => b.kind === 'card')).toHaveLength(1);
    expect(serialize(doc)).toContain(text);
    expect(cardOf(doc.blocks, 'كِتَاب')).toBeGreaterThanOrEqual(0);
    expect(cardOf(doc.blocks, 'كُتَّاب')).toBe(-1);
  });
  it('both ways in a deck whose cards are, and no mark of a card’s is read in a sense', () => {
    const e = { word: 'scope', lang: 'en', reading: '', pos: 'noun', gender: '', forms: [], senses: [] };
    expect(vocabCard(e, { text: 'a :: b {{c}}' }, 'scope', 'scope', true)).toBe('scope ::: a : b { {c} }\nnoun');
  });
});
