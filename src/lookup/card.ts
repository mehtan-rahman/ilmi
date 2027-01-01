// A word looked up, as a card: the word in front, and behind it the sense
// picked, how the word is read and its forms, and the sentence it was met in.

import { cardFields, type Block } from '../format/index.js';
import type { Entry, Sense } from './wiktionary.js';

/** Text that the card's own marks are not read in. */
const plain = (s: string): string => s.replace(/\s+/g, ' ').replace(/ :::? /g, ' : ').replace(/\{\{/g, '{ {').replace(/\}\}/g, '} }').trim();

/** A word's line under its sense: `noun, kitāb, masculine, plural كُتُب kutub`. English words need no more than what they are. */
export const aboutOf = (e: Entry): string => [e.pos, e.reading, e.gender, ...(e.lang === 'en' ? [] : e.forms)].filter(Boolean).join(', ');

/** As much of a long sentence as a card has room for: what is about the word, cut between words. */
export function shortened(sentence: string, word: string, most = 160): string {
  if (sentence.length <= most) return sentence;
  const at = Math.max(0, sentence.indexOf(word));
  let from = Math.max(0, Math.min(at - Math.floor((most - word.length) / 2), sentence.length - most));
  let to = Math.min(sentence.length, from + most);
  if (from > 0) { const s = sentence.indexOf(' ', from); if (s >= 0 && s < at) from = s + 1; }
  if (to < sentence.length) { const s = sentence.lastIndexOf(' ', to); if (s >= at + word.length) to = s; }
  return `${from > 0 ? '… ' : ''}${sentence.slice(from, to)}${to < sentence.length ? ' …' : ''}`;
}

/** `text`: the word as it stands in the sentence. `both`: the deck's cards are asked both ways. */
export function vocabCard(e: Entry, sense: Sense, context: string | undefined, text: string, both = false): string {
  const line = plain(shortened((context ?? '').replace(/\s+/g, ' '), text.replace(/\s+/g, ' ')));
  // (a sentence that is only the word says nothing)
  return [`${plain(e.word)} ${both ? ':::' : '::'} ${plain(sense.text)}`, plain(aboutOf(e)), line.length > e.word.length + 4 ? line : ''].filter(Boolean).join('\n');
}

export const languageTag = (language: string): string => language.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-');

/** Where `word` has a card in a deck, by its front; -1 with none. The vowels count: كَتَبَ is not كُتُب. */
export function cardOf(blocks: readonly Block[], word: string): number {
  const key = (s: string) => s.normalize('NFC').toLowerCase().trim();
  const k = key(plain(word));
  return blocks.findIndex((b) => {
    if (b.kind !== 'card') return false;
    const f = cardFields(b.text);
    return !!f && f.form !== 'cloze' && key(f.form === 'qa' ? f.front : f.left) === k;
  });
}
