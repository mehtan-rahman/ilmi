// Tags on cards (milestone 93): `tag=a,b` on a card's bare schedule line,
// read and written in its place in the key order, dropped from a group or a
// reverse line; carried by a grade, a link's shared state and a reset; the
// deck browser's rows, its `#tag` search, its tag chips and its `tag…`
// bulk action.

import { describe, expect, it } from 'vitest';
import { parse, parseTags, serialize, type Card } from '../../format/index.js';
import { grade } from '../../schedule/index.js';
import { withState } from '../../schedule/links.js';
import { DEFAULT_VIEW, bulkLine, changeCard, cleanView, deckRows, filterRows, shownTags, tagCounts } from '../deck.js';

const NOW = new Date('2026-12-02T12:00:00Z');
const cardOf = (text: string): Card => parse(text).doc.blocks.find((b): b is Card => b.kind === 'card')!;

const DECK = `---
type: deck
title: masadir
---

بَذَلَ :: to spend ^v1
<!-- sr due=2026-12-01 st=review s=5 d=5 r=2 ivl=5 last=2026-11-26T10:00:00Z g=3 tag=sahih,nasara -->

بَسَطَ :: to spread ^v2
<!-- sr tag=sahih,nasara -->

ضَرَبَ :: to strike ^v3
<!-- sr tag=sahih,daraba -->

الشَّمْسُ :: the sun ^w1
<!-- sr tag=الطبيعة -->

no tags :: here ^w2
`;

describe('the format', () => {
  it('reads `tag=` on the bare line and writes it back after the other keys', () => {
    const c = cardOf('a :: b ^x\n<!-- sr tag=one,two st=review due=2026-06-01 pri=20 -->\n');
    expect(c.sched).toEqual({ due: '2026-06-01', state: 'review', pri: 20, tags: ['one', 'two'] });
    expect(serialize(parse('a :: b ^x\n<!-- sr tag=one,two st=review due=2026-06-01 pri=20 -->\n').doc)).toBe('a :: b ^x\n<!-- sr due=2026-06-01 st=review pri=20 tag=one,two -->\n');
  });
  it('takes tags of any script, drops what is not a tag, and a line of none drops the attribute', () => {
    expect(cardOf('a :: b\n<!-- sr tag=نصر,a/b,x.y,bad!,ok -->\n').sched?.tags).toEqual(['نصر', 'a/b', 'x.y', 'ok']);
    const none = parse('a :: b\n<!-- sr tag=!!! -->\n');
    expect((none.doc.blocks[0] as Card).sched?.tags).toBeUndefined();
    expect(none.diagnostics.length).toBeGreaterThan(0);
  });
  it('is the card’s alone: dropped from a reverse or a group line', () => {
    const rev = parse('a ::: b\n<!-- sr st=review due=2026-06-01 -->\n<!-- sr r st=review due=2026-06-01 tag=x -->\n');
    expect((rev.doc.blocks[0] as Card).reverse?.tags).toBeUndefined();
    const group = parse('{{c1::a}} b\n<!-- sr c1 st=review due=2026-06-01 tag=x -->\n');
    expect((group.doc.blocks[0] as Card).blanks?.[1]?.tags).toBeUndefined();
  });
  it('parses typed tags: spaces or commas, a # allowed, each once', () => {
    expect(parseTags('#nasara, sahih  #nasara bad!')).toEqual(['nasara', 'sahih']);
  });
});

describe('kept', () => {
  it('through a grade, a link’s shared state and a reset', () => {
    const c = cardOf(DECK.split('\n\n')[1]!.trim() + '\n');
    expect(grade(c.sched, 3, NOW).tags).toEqual(['sahih', 'nasara']);
    expect(withState({ state: 'review', reps: 3 }, { tags: ['x'] })?.tags).toEqual(['x']);
    changeCard(c, { kind: 'reset' });
    expect(c.sched).toEqual({ tags: ['sahih', 'nasara'] });
  });
});

describe('the deck browser', () => {
  const rows = deckRows([['masadir.md', parse(DECK).doc]], NOW);
  const ids = (rs: typeof rows) => rs.map((r) => r.id);

  it('rows carry their tags; `#tag` finds them, voweled or not', () => {
    expect(rows.find((r) => r.id === 'v1')!.tags).toEqual(['sahih', 'nasara']);
    expect(ids(filterRows(rows, '#nasara', DEFAULT_VIEW))).toEqual(['v1', 'v2']);
    expect(ids(filterRows(rows, '#الطبيعه', DEFAULT_VIEW))).toEqual([]);
    expect(ids(filterRows(rows, '#الطبيعة', DEFAULT_VIEW))).toEqual(['w1']);
  });
  it('a tag chip lets through a row with any chip on', () => {
    expect(ids(filterRows(rows, '', { ...DEFAULT_VIEW, tags: ['daraba', 'nasara'] }))).toEqual(['v1', 'v2', 'v3']);
    expect(ids(filterRows(rows, '', { ...DEFAULT_VIEW, tags: ['Nasara'] }))).toEqual(['v1', 'v2']);
  });
  it('counts each tag, most used first', () => {
    expect(tagCounts(rows)).toEqual([['sahih', 3], ['nasara', 2], ['daraba', 1], ['الطبيعة', 1]]);
  });
  it('remembers the chips, and forgets what is not one', () => {
    expect(cleanView({ tags: ['a', 3, ''] }).tags).toEqual(['a']);
    expect(cleanView({}).tags).toEqual([]);
  });
  it('`tag…` puts tags on and takes them off, a card left with none loses the attribute', () => {
    const c = cardOf('a :: b\n<!-- sr st=review due=2026-06-01 tag=one -->\n');
    changeCard(c, { kind: 'tag', add: ['two', 'One'], remove: [] });
    expect(c.sched?.tags).toEqual(['two', 'One']);
    changeCard(c, { kind: 'tag', add: [], remove: ['one', 'two'] });
    expect(c.sched?.tags).toBeUndefined();
    expect(c.sched?.state).toBe('review');
    const bare = cardOf('a :: b\n');
    changeCard(bare, { kind: 'tag', add: ['x'], remove: [] });
    expect(serialize({ ...parse('a :: b\n').doc, blocks: [bare] })).toContain('<!-- sr tag=x -->');
    expect(bulkLine({ kind: 'tag', add: ['x'], remove: ['y'] }, 2)).toBe('#x −#y · 2 cards');
  });
});

describe('a cloze of several blanks', () => {
  it('a graded blank writes its own line without the tags, which stay on the bare line', async () => {
    const { gradeItem, docItems } = await import('../../schedule/index.js');
    const doc = parse('{{c1::a}} and {{c2::b}} ^cz\n<!-- sr tag=x -->\n').doc;
    const item = docItems('d.md', doc, NOW).find((i) => i.kind === 'card')!;
    gradeItem(doc, item as never, 3, NOW);
    const card = doc.blocks[0] as Card;
    expect(card.sched?.tags).toEqual(['x']);
    expect(Object.values(card.blanks ?? {}).every((s) => s.tags === undefined)).toBe(true);
  });
});

describe('an Anki note’s tags', () => {
  it('become the card’s, the hierarchy written with a slash', async () => {
    const { ankiTags } = await import('../../import/anki.js');
    expect(ankiTags(['Chapter::1', 'leech', 'what?'])).toEqual(['Chapter/1', 'leech']);
  });
});

describe('many tags', () => {
  const tags: [string, number][] = Array.from({ length: 14 }, (_, i) => [`t${i}`, 20 - i]);
  it('shows the most used and how many more; open, all; a chip on beyond them stays', () => {
    expect(shownTags(tags, [], false, 10)).toEqual({ list: tags.slice(0, 10), hidden: 4 });
    expect(shownTags(tags, ['T12'], false, 10)).toEqual({ list: [...tags.slice(0, 10), tags[12]!], hidden: 3 });
    expect(shownTags(tags, [], true, 10)).toEqual({ list: tags, hidden: 0 });
    expect(shownTags(tags.slice(0, 4), [], false, 10).hidden).toBe(0);
  });
});
