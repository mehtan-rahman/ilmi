// The day sieved by deck and tag (items.ts's `Sieve`), as the queue shows it:
// one quiet word, `filter`, at the end of the focus row, and after it only
// what is on, a small chip each (`safwa ×`, `not #مزيد ×`), × taking it off.
// The word opens a list under it: a field (`deck or #tag`) that narrows it
// as typed, the day's documents then its cards' tags, each with how many it
// has today, a mark for where it stands (✓ only, − not). A row pressed (or ⏎
// on the lit one) goes round: only → not → off. ↓ ↑ move, Escape or a press
// elsewhere closes. The focus stays in the field, so no key reaches the queue
// behind it.

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { fold } from '../format/index.js';
import { nextSieve, sieveOn, sieveState, type Sieve } from './items.js';

interface Props {
  sieve: Sieve;
  /** What the day can be sieved by, with its counts (`sieveChips`), an entry on that the day no longer has at 0. */
  chips: [string, number][];
  name: (entry: string) => string;
  set: (s: Sieve) => void;
  /** A phone: the field is not focused on opening, so the keyboard does not cover the list. */
  touch: boolean;
}

const MARK = { only: '✓', not: '−', off: '' } as const;

/** An entry's name in a left-to-right line: a tag's `#` kept on the left of a right-to-left word, the word isolated. */
function Label({ entry, name }: { entry: string; name: (e: string) => string }) {
  return entry.startsWith('#') ? <>#<bdi>{entry.slice(1)}</bdi></> : <bdi>{name(entry)}</bdi>;
}
const SAYS = { only: 'only this · press to leave it out', not: 'left out · press to let it back', off: 'keep only this' } as const;

export function QueueSieve({ sieve, chips, name, set, touch }: Props) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [lit, setLit] = useState(0);
  const box = useRef<HTMLSpanElement>(null);
  const field = useRef<HTMLInputElement>(null);

  // the list: what the field's words are in (folded, as the deck's search folds), documents first, then tags
  const list = useMemo(() => {
    const words = fold(q.trim()).split(/\s+/).filter(Boolean);
    return chips.filter(([e]) => { const hay = fold(`${name(e)} ${e}`); return words.every((w) => hay.includes(w)); });
  }, [chips, q, name]);
  const docs = list.filter(([e]) => !e.startsWith('#'));
  const tags = list.filter(([e]) => e.startsWith('#'));
  const rows = [...docs, ...tags];

  useEffect(() => { setLit((l) => Math.min(l, Math.max(0, rows.length - 1))); }, [rows.length]);
  // a press anywhere else closes it
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [open]);
  useEffect(() => { if (open && !touch) field.current?.focus(); if (!open) setQ(''); }, [open, touch]);

  const press = (e: string) => set(nextSieve(sieve, e));
  const keys = (ev: KeyboardEvent<HTMLInputElement>) => {
    // the list's keys are its own: none reaches the queue (⏎ there would enter it)
    if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); setOpen(false); }
    else if (ev.key === 'ArrowDown') { ev.preventDefault(); ev.stopPropagation(); setLit((l) => Math.min(rows.length - 1, l + 1)); }
    else if (ev.key === 'ArrowUp') { ev.preventDefault(); ev.stopPropagation(); setLit((l) => Math.max(0, l - 1)); }
    else if (ev.key === 'Enter') { ev.preventDefault(); ev.stopPropagation(); const r = rows[lit]; if (r) press(r[0]); }
  };

  const on = [...sieve.only, ...sieve.not];
  const row = ([e, n]: [string, number], i: number) => {
    const st = sieveState(sieve, e);
    return (
      <button
        key={e} type="button" tabIndex={-1} className="sv-row" data-sieve={e} data-on={st} data-lit={i === lit ? '1' : '0'} title={SAYS[st]}
        onMouseDown={(ev) => ev.preventDefault()} onMouseEnter={() => setLit(i)} onClick={() => press(e)}
      >
        <span className="sv-mark">{MARK[st]}</span><span className="sv-name"><Label entry={e} name={name} /></span><span className="sv-n">{n}</span>
      </button>
    );
  };

  return (
    <span className="sieve" ref={box}>
      <button type="button" className="sieve-word" data-act="sieve" data-on={sieveOn(sieve) ? '1' : '0'} aria-expanded={open} title="only some decks or tags, or all but some" onClick={() => setOpen(!open)}>filter</button>
      {on.map((e) => {
        const st = sieveState(sieve, e);
        return (
          <span key={e} className="sieve-on" data-sieve={e} data-on={st}>
            <span className="sieve-label">{st === 'not' && <span className="sv-not">not </span>}<Label entry={e} name={name} /></span>
            <button type="button" className="sieve-off" aria-label={`take ${name(e)} off`} title="take it off" onClick={() => set({ only: sieve.only.filter((x) => x !== e), not: sieve.not.filter((x) => x !== e) })}>×</button>
          </span>
        );
      })}
      {open && (
        <div className="sieve-pop" role="dialog" aria-label="filter the day">
          <input ref={field} className="sv-field" value={q} placeholder="deck or #tag" spellCheck={false} autoCapitalize="off" autoCorrect="off" onChange={(ev) => { setQ(ev.target.value); setLit(0); }} onKeyDown={keys} />
          <div className="sv-list">
            {docs.length > 0 && <div className="sv-head">decks</div>}
            {docs.map((c, i) => row(c, i))}
            {tags.length > 0 && <div className="sv-head">tags</div>}
            {tags.map((c, i) => row(c, docs.length + i))}
            {rows.length === 0 && <div className="sv-none">{chips.length ? 'nothing by that name today' : 'nothing due today'}</div>}
          </div>
          <div className="sv-foot">
            <span className="sv-hint">press: only · again: all but · again: off</span>
            {sieveOn(sieve) && <button type="button" className="sv-clear" data-act="sieve-clear" onMouseDown={(ev) => ev.preventDefault()} onClick={() => set({ only: [], not: [] })}>clear</button>}
          </div>
        </div>
      )}
    </span>
  );
}
