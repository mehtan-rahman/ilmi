// The day sieved by deck and tag (items.ts's `Sieve`), as the queue shows it:
// one quiet word, `filter`, at the end of the focus row, and after it only
// what is on, a small chip each (`safwa ×`, `not safwa #مزيد ×`), × taking it
// off. The word opens a list under it: the day's decks, each with how many it
// has today, and under a deck whose cards are tagged a `▸` that drops its tags
// down, by name, a subtag (`v1/u3`) set in under its parent, each with its
// count in that deck. A row pressed (⏎ on the lit one)
// goes round: only (✓) → left out (−) → off. A tag there is that deck's cards
// with it. A
// field on top narrows the list as typed, a deck by its name, a tag by its own
// (its deck opened to show it). ↓ ↑ move, → opens a deck and ← closes it,
// Escape or a press elsewhere closes the list. The focus stays in the field,
// so no key reaches the queue behind it.

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { fold } from '../format/index.js';
import { entryParts, nextSieve, sieveOn, sieveState, withEntry, type Sieve, type SieveDeck } from './items.js';
import { Glyph } from './icons.js';

interface Props {
  sieve: Sieve;
  /** What the day can be sieved by (`sieveTree`), with the entries on that it no longer has. */
  tree: SieveDeck[];
  /** A deck's (or folder's) name, by its path. */
  title: (where: string) => string;
  set: (s: Sieve) => void;
  /** A phone: the field is not focused on opening, so the keyboard does not cover the list. */
  touch: boolean;
}

const MARK = { only: '✓', not: '−', off: '' } as const;
/** What the next press does, on hover. */
const NEXT = { off: 'only this', only: 'leave it out', not: 'let it back' } as const;

/**
 * An entry's name in a left-to-right line, each word isolated so a right-to-left one keeps its place, a tag's `#` on
 * its left: `safwa`, `#نصر`, `safwa #نصر`; under its deck (`bare`), a tag alone; under its parent (`depth`), a subtag's own part.
 */
function Label({ entry, title, bare = false, depth = 0 }: { entry: string; title: (w: string) => string; bare?: boolean; depth?: number }) {
  const { where, tag } = entryParts(entry);
  return (
    <>
      {where !== undefined && !(bare && tag !== undefined) && <bdi>{title(where)}</bdi>}
      {where !== undefined && tag !== undefined && !bare && ' '}
      {tag !== undefined && (depth > 0 ? <bdi>{tag.split('/').slice(depth).join('/')}</bdi> : <>#<bdi>{tag}</bdi></>)}
    </>
  );
}

interface Row { entry: string; n: number; deck: string; tags: number; nested: boolean; /** How many parents over a subtag are listed above it. */ depth: number }

export function QueueSieve({ sieve, tree, title, set, touch }: Props) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [lit, setLit] = useState(0);
  // the decks dropped down; a deck with a tag on starts open, so what is on is in view
  const [down, setDown] = useState<Set<string>>(new Set());
  const box = useRef<HTMLSpanElement>(null);
  const field = useRef<HTMLInputElement>(null);

  // the rows: each deck, and under it its tags when it is dropped down; typed, a deck by its name (its tags as ever)
  // and a tag by its own (its deck shown, dropped down to it)
  const rows = useMemo(() => {
    const words = fold(q.trim()).split(/\s+/).filter(Boolean);
    const has = (text: string) => { const hay = fold(text); return words.every((w) => hay.includes(w)); };
    const out: Row[] = [];
    for (const d of tree) {
      const deckHit = !words.length || has(`${title(entryParts(d.entry).where ?? '')} ${d.entry}`);
      const tagHits = words.length ? d.tags.filter(([e]) => has(`#${entryParts(e).tag ?? ''}`)) : [];
      if (!deckHit && !tagHits.length) continue;
      out.push({ entry: d.entry, n: d.n, deck: d.entry, tags: d.tags.length, nested: false, depth: 0 });
      const all = down.has(d.entry);
      // found by typing, a subtag stands without its parents: its whole name
      for (const [e, n] of all ? d.tags : tagHits) out.push({ entry: e, n, deck: d.entry, tags: 0, nested: true, depth: all ? (entryParts(e).tag ?? '').split('/').length - 1 : 0 });
    }
    return out;
  }, [tree, q, title, down]);

  useEffect(() => { setLit((l) => Math.min(l, Math.max(0, rows.length - 1))); }, [rows.length]);
  // a press anywhere else closes it
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [open]);
  useEffect(() => {
    if (open && !touch) field.current?.focus();
    if (!open) { setQ(''); return; }
    // opened: the decks with a tag of theirs on are dropped down
    const on = [...sieve.only, ...sieve.not];
    setDown(new Set(tree.filter((d) => d.tags.some(([e]) => on.includes(e))).map((d) => d.entry)));
  }, [open, touch]);

  const press = (e: string) => set(nextSieve(sieve, e));
  const drop = (deck: string, to?: boolean) => setDown((was) => {
    const next = new Set(was);
    if (to ?? !was.has(deck)) next.add(deck); else next.delete(deck);
    return next;
  });
  const keys = (ev: KeyboardEvent<HTMLInputElement>) => {
    // the list's keys are its own: none reaches the queue (⏎ there would enter it)
    const r = rows[lit];
    const own = () => { ev.preventDefault(); ev.stopPropagation(); };
    if (ev.key === 'Escape') { own(); setOpen(false); }
    else if (ev.key === 'ArrowDown') { own(); setLit((l) => Math.min(rows.length - 1, l + 1)); }
    else if (ev.key === 'ArrowUp') { own(); setLit((l) => Math.max(0, l - 1)); }
    else if (ev.key === 'Enter') { own(); if (r) press(r.entry); }
    // → drops a deck's tags down, ← takes them up (from a tag, its deck's, the light going back to the deck); in the
    // field's text, only with nothing typed
    else if (ev.key === 'ArrowRight' && !q && r && !r.nested && r.tags) { own(); drop(r.deck, true); }
    else if (ev.key === 'ArrowLeft' && !q && r && (r.nested || down.has(r.deck))) {
      own();
      drop(r.deck, false);
      setLit(rows.findIndex((x) => x.entry === r.deck && !x.nested));
    }
  };

  const on = [...sieve.only, ...sieve.not];
  return (
    <span className="sieve" ref={box}>
      <button type="button" className="sieve-word" data-act="sieve" data-on={sieveOn(sieve) ? '1' : '0'} aria-expanded={open} title="only some decks or tags, or all but some" onClick={() => setOpen(!open)}>filter</button>
      {on.map((e) => {
        const st = sieveState(sieve, e);
        return (
          <span key={e} className="sieve-on" data-sieve={e} data-on={st}>
            <span className="sieve-label">{st === 'not' && <span className="sv-not">not </span>}<Label entry={e} title={title} /></span>
            <button type="button" className="sieve-off" aria-label="take it off" title="take it off" onClick={() => set(withEntry(sieve, e, 'off'))}>×</button>
          </span>
        );
      })}
      {open && (
        <div className="sieve-pop" role="dialog" aria-label="filter the day">
          <input ref={field} className="sv-field" value={q} placeholder="deck or #tag" spellCheck={false} autoCapitalize="off" autoCorrect="off" onChange={(ev) => { setQ(ev.target.value); setLit(0); }} onKeyDown={keys} />
          <div className="sv-list" role="listbox">
            {rows.map((r, i) => {
              const st = sieveState(sieve, r.entry);
              const isDown = !r.nested && (down.has(r.deck) || (!!q && rows[i + 1]?.nested === true));
              return (
                <div
                  key={`${r.nested ? 't' : 'd'}:${r.entry}`} role="option" aria-selected={st !== 'off'} className="sv-row" data-sieve={r.entry} data-on={st} data-lit={i === lit ? '1' : '0'} data-nested={r.nested ? '1' : '0'} style={r.depth ? { paddingLeft: 24 + r.depth * 14 } : undefined} title={NEXT[st]}
                  onMouseDown={(ev) => ev.preventDefault()} onMouseEnter={() => setLit(i)} onClick={() => press(r.entry)}
                >
                  {!r.nested && (
                    <span
                      className="sv-drop" data-act="sieve-drop" data-down={isDown ? '1' : '0'} data-none={r.tags ? '0' : '1'} aria-label={r.tags ? (isDown ? 'hide its tags' : 'its tags') : undefined}
                      onClick={(ev) => { ev.stopPropagation(); if (r.tags) drop(r.deck); }}
                    >{r.tags > 0 && <Glyph g={isDown ? '▾' : '▸'} />}</span>
                  )}
                  <span className="sv-mark">{MARK[st]}</span>
                  <span className="sv-name"><Label entry={r.entry} title={title} bare={r.nested} depth={r.depth} /></span>
                  <span className="sv-n">{r.n}</span>
                </div>
              );
            })}
            {rows.length === 0 && <div className="sv-none">{tree.length ? 'nothing by that name today' : 'nothing due today'}</div>}
          </div>
          {sieveOn(sieve) && (
            <div className="sv-foot">
              <button type="button" className="sv-clear" data-act="sieve-clear" onMouseDown={(ev) => ev.preventDefault()} onClick={() => set({ only: [], not: [] })}>clear</button>
            </div>
          )}
        </div>
      )}
    </span>
  );
}
