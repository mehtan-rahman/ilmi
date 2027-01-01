// A word looked up, over the page: by the word on a desktop and an iPad, on a
// phone across the screen's foot, or its head when the word is low. The sense
// pressed is the one a card is made of.

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { invoke } from '@tauri-apps/api/core';
import { PAGE, aboutOf, bare, trimWord } from '../lookup/index.js';
import { openWeb } from './book.js';
import { Icon } from './icons.js';
import { failed } from './land.js';
import { addWord, closeLookUp, deckTitle, openLookUp, pickDeck, pickSense, useLook, vocabDeck } from './lookup.js';
import { popMenu, popMenuOpen } from './popMenu.js';
import { decksNow } from './quick.js';
import { useApp } from './store.js';
import { visibleBottom } from './viewport.js';
import { lookupUrl } from '../pdf/index.js';
import './lookup.css';

/** Senses of an entry shown before the rest are asked for. */
const FEW = 3;
const WIDE = 380;
const ROOM = 320;

const inField = (t: EventTarget | null): boolean => { const el = t as HTMLElement | null; return !!el?.isContentEditable || /^(input|textarea|select)$/i.test(el?.tagName ?? ''); };

export function LookUpPanel() {
  const { words, status, found, pick, has, undo } = useLook();
  const phone = useApp((s) => s.phone);
  const mobile = useApp((s) => s.mobile);
  useApp((s) => s.vocabDeck);
  const [open, setOpen] = useState<readonly number[]>([]);
  useEffect(() => setOpen([]), [words, found]);
  useEffect(() => {
    if (!words) return;
    const inside = (t: EventTarget | null) => !!(t as Element | null)?.closest?.('.look, .ctx-menu, .notice');
    // (after the page under it has had the press, which then knows that it put this away and does no more)
    const press = (e: PointerEvent) => { if (!inside(e.target)) closeLookUp(); };
    const key = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || popMenuOpen()) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeLookUp(); }
      else if (e.key === 'a' && !inField(e.target)) { e.preventDefault(); e.stopPropagation(); addWord(); }
    };
    window.addEventListener('pointerdown', press);
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('pointerdown', press); window.removeEventListener('keydown', key, true); };
  }, [words]);
  if (!words) return null;

  const word = trimWord(words.text);
  const foot = visibleBottom();
  const { rect } = words;
  const low = phone ? rect.bottom > foot * 0.5 : foot - rect.bottom < ROOM && rect.top > foot - rect.bottom;
  const style = phone ? {} : {
    left: Math.max(8, Math.min(rect.left, window.innerWidth - WIDE - 8)),
    ...(low ? { bottom: window.innerHeight - rect.top + 8, maxHeight: rect.top - 24 } : { top: rect.bottom + 8, maxHeight: foot - rect.bottom - 24 }),
  };
  const first = found?.entries[0];
  const deck = vocabDeck();
  const languages = (e: React.MouseEvent) => popMenu(e.currentTarget.getBoundingClientRect(), [found!.language, ...found!.others].map((l) => ({ label: l.toLowerCase(), on: l === found!.language, act: l, run: () => openLookUp(words, l) })));
  const decks = (e: React.MouseEvent) => popMenu(e.currentTarget.getBoundingClientRect(), [...new Set([deck, ...decksNow()])].map((d) => ({ label: deckTitle(d), on: d === deck, act: d, run: () => pickDeck(d) })), 'look-decks');
  return createPortal(
    <div className="look" role="dialog" aria-label={`look up ${word}`} data-status={status} data-at={low ? 'above' : 'below'} style={style}>
      <div className="lk-head">
        <bdi className="lk-word" lang={first?.lang || undefined}>{first?.word ?? word}</bdi>
        {first?.reading && <bdi className="lk-read">{first.reading}</bdi>}
        {found && (found.others.length > 0
          ? <button type="button" className="lk-lang" onClick={languages}>{found.language.toLowerCase()}<Icon name="caret" /></button>
          : <span className="lk-lang">{found.language.toLowerCase()}</span>)}
      </div>
      <div className="lk-body">
        {found?.form !== undefined && <p className="lk-form"><bdi>{word}</bdi> {found.form}</p>}
        {found?.entries.map((e, i) => {
          const all = open.includes(i) || e.senses.length <= FEW + 1;
          const about = aboutOf(i === 0 || (e.word === first!.word && e.reading === first!.reading) ? { ...e, reading: '' } : e);
          return (
            <section key={i}>
              <h3>{bare(e.word) !== bare(first!.word) || e.word !== first!.word ? <bdi className="lk-also" lang={e.lang}>{e.word}</bdi> : null}<bdi>{about}</bdi></h3>
              {(all ? e.senses : e.senses.slice(0, FEW)).map((s, j) => (
                <button key={j} type="button" className="lk-sense" aria-pressed={pick[0] === i && pick[1] === j} onClick={() => pickSense(i, j)}>
                  <span>{s.text}{s.example !== undefined && <bdi className="lk-ex">{s.example}</bdi>}</span>
                  {pick[0] === i && pick[1] === j && <Icon name="check" />}
                </button>
              ))}
              {!all && <button type="button" className="lk-more" onClick={() => setOpen([...open, i])}>{e.senses.length - FEW} more</button>}
            </section>
          );
        })}
        {status === 'none' && <p className="lk-none">not in the dictionary</p>}
        {status === 'offline' && <p className="lk-none">no connection to the dictionary</p>}
        {status === 'busy' && <p className="lk-none">the dictionary is busy</p>}
      </div>
      {status !== 'asking' && (
        <div className="lk-foot">
          {found ? <>
            {has ? <span className="lk-has"><Icon name="check" />in</span> : <button type="button" className="lk-add" onClick={addWord}>add card{!mobile && <kbd>a</kbd>}</button>}
            <button type="button" className="lk-deck" onClick={decks}>{has ? '' : 'to '}<bdi>{deckTitle(deck)}</bdi><Icon name="caret" /></button>
            {undo && <button type="button" className="lk-undo" onClick={() => void undo().catch(failed('undo'))}>undo</button>}
            <button type="button" className="lk-src" onClick={() => openWeb(PAGE(found.page, found.language))}>wiktionary</button>
          </> : <>
            {status !== 'none' && <button type="button" className="lk-add" onClick={() => openLookUp(words)}>try again</button>}
            {mobile && <button type="button" className="lk-add" data-act="system" onClick={() => { closeLookUp(); void invoke('look_up', { text: word }).catch(console.error); }}>system dictionary</button>}
            {status === 'none' && <button type="button" className="lk-add" onClick={() => openWeb(lookupUrl('web', word))}>search the web</button>}
          </>}
        </div>
      )}
    </div>, document.body);
}
