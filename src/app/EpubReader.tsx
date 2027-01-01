// The book reader (milestones 100, 101): a book in EPUB in a tab of its own,
// its pages turned or scrolled (`epubPages.ts`). Over them one bar, as a
// PDF's has; under them the chapter and what is left of it, and a line for
// how far through the book the page is. How far it is read is kept with the
// book (`place`) and moves by reading on, not by looking elsewhere; the page
// a tab stands at is the tab's own. What is chosen on a page becomes what it
// does on a PDF's: `e` a passage that comes back, `m` a card, `h` a
// highlight (`.ilmi/marks`, by place).

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { invoke } from '@tauri-apps/api/core';
import { PRI_DEFAULT, comparePlaces, formatPlace, formatRange, parse, parsePlace, parseRange, setField, type Place, type PlaceRange } from '../format/index.js';
import { passageId, type TextMark } from '../vault/index.js';
import { CueActions } from '../plugins/CueActions.js';
import { onPluginAction, publishSelection, toPluginSelection } from '../plugins/index.js';
import { FACES, LEADS, MARGINS, MOVES, sized, type BookType, type Script, type TypeSet } from './bookType.js';
import { Composer } from './Composer.js';
import { ExamTag } from './ExamTag.js';
import { appNow } from './clock.js';
import { ensureNote, notesOpen, openWeb, passageWhen, setMark, toggleNotes, useTextMarks } from './book.js';
import { dayOf } from '../schedule/index.js';
import { addTextLens } from './epubLens.js';
import { entryAt, lettersBefore, lettersIn, minutesLeft, openEpub, partAtLetter, partOf, placeIn, placeOfLink, readOn, type Found, type Hits, type OpenEpub, type Paragraph, type ReadPoint } from './epub.js';
import { EpubPages, drawAll, type Look, type Picked } from './epubPages.js';
import { plainMath } from './chromeText.js';
import { lookupUrl } from '../pdf/index.js';
import { highlightRows, setHighlight } from './highlights.js';
import { popMenu, popMenuOpen, type PopItem } from './popMenu.js';
import { Icon } from './icons.js';
import { failed, notify } from './land.js';
import { notesOf, titleOf } from './names.js';
import { changePassage, keepWords, putPassage } from './passages.js';
import { press } from './platform.js';
import { writeDoc, placeAtCaret } from './sections.js';
import { usePluginActs, useSelectionMenu } from './selectionMenu.js';
import { lookUpRows, useLook, useLookUp } from './lookup.js';
import { useApp } from './store.js';
import { currentVault, enrolReading } from './vault.js';
import { keepInView } from './viewport.js';
import './epub.css';

interface Props { id: string; active: boolean; session?: boolean; onEnd?(end: boolean): void }

/** Where each book's page was last, while the app runs: a tab come back to is where it was. */
const stood = new Map<string, Place>();
/** How long after a page the place read to is written. */
const SAVE_MS = 1500;
/** Past this many letters from the read point the foot says the way back to it. */
const AWAY = 3000;
const FIRST: Place = { chapter: 1, paragraph: 1, letter: 0 };
const HITS = 40;
let owners = 0;

interface View { pct: number; name: string; left: number; end: boolean; marked: string | null; back: number | null; share: number; at: Place; laid: number }

const inField = (t: EventTarget | null): boolean => {
  const el = t as HTMLElement | null;
  return !!el && (/^(input|textarea|select)$/i.test(el.tagName ?? '') || el.isContentEditable);
};
const keyOf = (kind: string): string => `${kind[0]}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** What floats by some words: under them, kept in the view, away on a press elsewhere. */
function Float({ at, cls, children }: { at: { left: number; bottom: number }; cls: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (ref.current) keepInView(ref.current); });
  return createPortal(<div ref={ref} className={cls} data-float="1" style={{ top: at.bottom + 8, left: at.left }}>{children}</div>, document.body);
}

export function EpubReader({ id, active, session, onEnd }: Props) {
  const [book, setBook] = useState<OpenEpub | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [drawer, setDrawer] = useState<'contents' | 'search' | null>(null);
  const [typing, setTyping] = useState<DOMRect | null>(null);
  const [cue, setCue] = useState<Picked | null>(null);
  const [onMark, setOnMark] = useState<{ key: string; rect: DOMRect } | null>(null);
  const [note, setNote] = useState<{ ps: readonly Paragraph[]; rect: DOMRect } | null>(null);
  const [card, setCard] = useState<{ seed: string; at: { left: number; bottom: number }; to: string } | null>(null);
  const [lit, setLit] = useState<PlaceRange | null>(null);
  const docs = useApp((s) => s.docs);
  const root = useApp((s) => s.vault);
  const phone = useApp((s) => s.phone);
  const mobile = useApp((s) => s.mobile);
  const type = useApp((s) => s.bookType);
  const showing = useApp(() => notesOpen(id));
  const info = docs[id];
  const marks = useTextMarks(book?.hash ?? null);

  const owner = useMemo(() => `book-${++owners}`, []);
  const room = useRef<HTMLDivElement>(null);
  const clip = useRef<HTMLDivElement>(null);
  const flow = useRef<HTMLDivElement>(null);
  const pages = useRef<EpubPages | null>(null);
  const script: Script = book?.outline.rtl ? 'rtl' : 'ltr';
  const typeRef = useRef(type);
  typeRef.current = type;
  const phoneRef = useRef(phone);
  phoneRef.current = phone;

  // ── how far it is read ──
  const read = useRef<ReadPoint & { at: Place }>({ letters: 0, jump: null, at: info?.place?.at ?? FIRST });
  const ended = useRef(info?.place?.pct === 100);
  const unsaved = useRef(false);
  // the collection the book is in: closed with a page just turned, the place is not written into the one opened after it
  const home = useRef(currentVault());
  const timer = useRef(0);
  const save = async (): Promise<void> => {
    clearTimeout(timer.current);
    if (!unsaved.current || !book) return;
    unsaved.current = false;
    const place = { at: { ...read.current.at }, pct: ended.current ? 100 : Math.min(99, Math.floor((read.current.letters / Math.max(1, lettersIn(book.outline))) * 100)) };
    await home.current?.update(id, (d) => setField(d, 'place', place));
  };
  const saveRef = useRef(save);
  saveRef.current = save;
  const later = () => {
    unsaved.current = true;
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void saveRef.current().catch(failed('keep the place')), SAVE_MS);
  };
  const lettersAt = (p: Place): number => {
    const o = book!.outline;
    return lettersBefore(o, p, pages.current?.textOf(partOf(o, p)) ?? []);
  };

  const marksRef = useRef(marks);
  marksRef.current = marks;
  const laid = useRef(0);
  const moved = (byReading: boolean) => {
    const pg = pages.current;
    if (!pg || !book) return;
    const o = book.outline;
    const at = lettersAt(pg.at);
    if (byReading) {
      const next = readOn(read.current, at);
      if (next !== read.current) { read.current = { ...next, at: { ...pg.at } }; ended.current = false; later(); }
      if (pg.end && read.current.letters >= at && !ended.current) { ended.current = true; later(); }
      setCue(null); setOnMark(null); setNote(null);
    }
    // (a session goes by what is read, and leaves the book's own tab where it was)
    if (!session) stood.set(id, { ...pg.at });
    const all = Math.max(1, lettersIn(o));
    const seen = Object.entries(marksRef.current).find(([, m]) => m.kind === 'bookmark' && pg.seen(parsePlace(m.place)!));
    setView({
      pct: pg.end ? 100 : Math.floor((at / all) * 100),
      name: entryAt(o, pg.at)?.title ?? '',
      left: minutesLeft(o, at),
      end: pg.end,
      marked: seen?.[0] ?? null,
      // or anywhere a link, the contents or a search led, until some pages are read there
      back: at !== read.current.letters && (read.current.jump !== null || Math.abs(at - read.current.letters) > AWAY) ? Math.floor((read.current.letters / all) * 100) : null,
      share: at / all,
      at: { ...pg.at },
      laid: ++laid.current,
    });
  };
  const movedRef = useRef(moved);
  movedRef.current = moved;

  // a book open is its pages: the inspector closed until its toggle asks for it over this book, as over a PDF
  useLayoutEffect(() => { useApp.setState({ bookInsp: false }); }, [id]);
  // ── the book opened, and its pages laid down ──
  useEffect(() => {
    let live = true;
    setBook(null); setFail(null); setView(null);
    openEpub(id).then((b) => { if (live) setBook(b); }, (e: unknown) => { if (live) setFail(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; };
  }, [id]);
  useEffect(() => {
    if (!book || !room.current || !clip.current || !flow.current) return;
    const s = book.outline.rtl ? 'rtl' : 'ltr';
    const look = (): Look => {
      const t = typeRef.current[s];
      return { move: typeRef.current.move, family: FACES[s][t.face]!, size: t.size, lead: LEADS[s][t.lead], measure: MARGINS[t.margin], own: s === 'rtl' ? 21 : 18, phone: phoneRef.current };
    };
    const pg = new EpubPages(room.current, clip.current, flow.current, book, (session ? undefined : stood.get(id)) ?? read.current.at, look, (r) => movedRef.current(r));
    pages.current = pg;
    let live = true;
    // the letters read to, once the part they are in is known
    void (async () => {
      const at = read.current.at;
      const n = partOf(book.outline, at);
      read.current = { ...read.current, letters: lettersBefore(book.outline, at, await book.part(n)) };
      if (!live) return;
      await pg.open();
    })().catch((e: unknown) => setFail(e instanceof Error ? e.message : String(e)));
    let raf = 0;
    const again = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => pg.came(() => {})); };
    let sized = 0;
    const seen = new ResizeObserver(() => { cancelAnimationFrame(sized); sized = requestAnimationFrame(() => pg.resized()); });
    seen.observe(room.current);
    document.fonts?.addEventListener('loadingdone', again);
    const hidden = () => { if (document.hidden) void saveRef.current().catch(console.error); };
    document.addEventListener('visibilitychange', hidden);
    return () => {
      live = false;
      cancelAnimationFrame(raf);
      cancelAnimationFrame(sized);
      seen.disconnect();
      document.fonts?.removeEventListener('loadingdone', again);
      document.removeEventListener('visibilitychange', hidden);
      void saveRef.current().catch(console.error);
      pg.dispose();
      pages.current = null;
      for (const k of ['book-passage', 'book-hit', 'book-ink-1', 'book-ink-2', 'book-ink-3', 'book-ink-4']) setHighlight(owner, k, []);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book]);
  // the type changed, or pages turned are now scrolled: laid down again at the same place
  const typeKey = JSON.stringify([type.move, type[script]]);
  useEffect(() => { void pages.current?.open().catch(console.error); }, [typeKey]);
  useEffect(() => { onEnd?.(!!view?.end); }, [view?.end]);

  // read on another device: the page goes along when it stood at the place that was read to
  const told = info?.place ? `${formatPlace(info.place.at)} ${info.place.pct ?? ''}` : '';
  useEffect(() => {
    const p = info?.place;
    if (!p || !book || unsaved.current || comparePlaces(p.at, read.current.at) === 0) return;
    const was = read.current.at;
    void book.part(partOf(book.outline, p.at)).then((ps) => {
      read.current = { letters: lettersBefore(book.outline, p.at, ps), jump: null, at: p.at };
      ended.current = p.pct === 100;
      const pg = pages.current;
      if (pg && comparePlaces(pg.at, was) === 0) void pg.go(p.at); else movedRef.current(false);
    }).catch(console.error);
  }, [told]);

  const close = () => { setCue(null); setOnMark(null); setNote(null); setTyping(null); };
  /** A jump: the read point stays where it was, and the foot says the way back. */
  const jump = (p: Place, hit: PlaceRange | null = null) => {
    close();
    // the contents close on the chapter gone to; a search stays for the next hit, where there is room for it
    setDrawer((d) => (phone || d === 'contents' ? null : d));
    setLit(hit);
    void pages.current?.go(p).then(() => { if (!book) return; read.current = { ...read.current, jump: lettersAt(p) }; movedRef.current(false); }).catch(console.error);
  };
  const back = () => { close(); setLit(null); read.current = { ...read.current, jump: null }; void pages.current?.go(read.current.at).catch(console.error); };
  /** The place in view is the place read to: the day's reading ends here. */
  const readHere = async (): Promise<void> => {
    const pg = pages.current;
    if (!pg) return;
    const at = pg.first;
    read.current = { letters: lettersAt(at), jump: null, at };
    ended.current = pg.end;
    unsaved.current = true;
    await saveRef.current();
  };
  const jumpRef = useRef(jump);
  jumpRef.current = jump;

  useEffect(() => {
    if (!book) return;
    return addTextLens(id, {
      go: (r) => jumpRef.current(r.from, r),
      readHere,
      contents: () => setDrawer('contents'),
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book, id]);

  // ── what is marked, drawn over the text ──
  useEffect(() => {
    const pg = pages.current;
    if (!pg) return;
    const of = (want: (m: TextMark) => boolean) => Object.values(marks).flatMap((m) => {
      if (m.kind === 'bookmark' || !want(m)) return [];
      const r = pg.rangeOf(parseRange(m.range)!);
      return r ? [r] : [];
    });
    const draw = (kind: string, list: Range[]) => { setHighlight(owner, kind, list); pg.over(kind, list); };
    draw('book-passage', of((m) => m.kind === 'passage'));
    for (const ink of [1, 2, 3, 4]) draw(`book-ink-${ink}`, of((m) => m.kind === 'highlight' && m.ink === ink));
    const hit = lit ? pg.rangeOf(lit) : null;
    draw('book-hit', hit ? [hit] : []);
  }, [marks, lit, view?.laid, owner]);
  // a mark made or taken away on this page: its bookmark is said again
  useEffect(() => { movedRef.current(false); }, [marks]);

  // ── what is chosen, and what is made of it ──
  const chosen = (): Picked | null => pages.current?.picked() ?? null;
  const plug = useMemo(() => (cue ? toPluginSelection({ text: cue.text, path: id, block: -1, rect: cue.last, blockText: cue.paragraph, near: cue.range.from.letter }) : null), [cue, id]);
  useEffect(() => {
    if (!active) return;
    publishSelection(plug);
    return () => publishSelection(null);
  }, [active, plug]);
  useEffect(() => (active ? onPluginAction(() => setCue(null)) : undefined), [active]);
  const letGo = () => { getSelection()?.removeAllRanges(); setCue(null); };
  const look = useLookUp(plug, letGo, book?.outline.language || undefined);

  const keepPassage = (p: Picked | null) => {
    if (!p) return;
    const range = formatRange(p.range);
    if (marks[passageId(range)]) { letGo(); return; }
    letGo();
    void keepWords(id, range, p.text).then((r) => { if (r) notify(`passage kept, back in ${r.ivl}d`, null, () => putPassage(r.hash, range, null)); }).catch(failed('keep the passage'));
  };
  const highlight = (p: Picked | null) => {
    if (!p || !book) return;
    // on words already highlighted it lets them go, as on a PDF
    const under = Object.entries(marks).find(([, m]) => {
      const r = m.kind === 'highlight' ? parseRange(m.range) : null;
      return !!r && comparePlaces(r.from, p.range.from) <= 0 && comparePlaces(r.to, p.range.to) >= 0;
    });
    if (under) {
      letGo();
      void setMark(book.hash, under[0], null).catch(failed('take the highlight away'));
      notify('highlight removed', null, () => setMark(book.hash, under[0], under[1]));
      return;
    }
    const key = keyOf('highlight');
    letGo();
    void setMark(book.hash, key, { kind: 'highlight', range: formatRange(p.range), text: p.text, ink: 1, at: appNow().getTime() }).catch(failed('highlight'));
    notify('highlighted', null, () => setMark(book.hash, key, null));
  };
  const makeCard = (seed: string, rect: { left: number; bottom: number }) => {
    const at = { left: rect.left, bottom: rect.bottom };
    close();
    void ensureNote(id, true).then((to) => { if (to !== null) setCard({ seed, at, to }); }).catch(failed('make the card'));
  };
  const saveCard = (text: string, again: boolean, pri?: number) => {
    if (!card) return;
    const { to } = card;
    const block = { kind: 'card' as const, text, ...(pri === undefined ? {} : { sched: { pri } }) };
    void writeDoc(to, (d) => {
      const made = parse(text).doc.blocks[0]?.kind === 'card' ? { ...parse(text).doc.blocks[0]!, ...(pri === undefined ? {} : { sched: { pri } }) } as typeof block : block;
      d.blocks.splice(Math.max(0, Math.min(placeAtCaret(to) ?? d.blocks.length, d.blocks.length)), 0, made);
    }).then(() => notify(`card added to ${titleOf(to, useApp.getState().docs, root)}`, null, () => writeDoc(to, (d) => {
      for (let i = d.blocks.length - 1; i >= 0; i--) { const b = d.blocks[i]!; if (b.kind === 'card' && b.text === text) { d.blocks.splice(i, 1); break; } }
    }).then(() => undefined))).catch(failed('add the card'));
    if (!again) setCard(null);
  };
  const bookmark = () => {
    if (!book || !view || !pages.current) return;
    const { hash } = book;
    const has = view.marked;
    if (has !== null) { const was = marks[has]; void setMark(hash, has, null).catch(failed('take the bookmark away')); notify('bookmark removed', null, () => setMark(hash, has, was ?? null)); return; }
    const at = pages.current.first;
    const o = book.outline;
    const p = pages.current.textOf(partOf(o, at))?.[at.paragraph - o.parts[partOf(o, at)]!.paragraph];
    // from the start of the word the page begins in
    const from = (p?.t ?? '').slice(0, at.letter).search(/\S*$/);
    const name = (p?.t ?? '').slice(from, from + 90).replace(/\s+/g, ' ').trim() || view.name || titleOf(id, docs, root);
    void setMark(hash, keyOf('bookmark'), { kind: 'bookmark', place: formatPlace(at), name, at: appNow().getTime() }).catch(failed('keep the bookmark'));
  };
  /** To the next passage kept, or the one before. */
  const step = (d: 1 | -1) => {
    const pg = pages.current;
    if (!pg) return;
    const all = Object.values(marks).flatMap((m) => (m.kind === 'passage' ? [parseRange(m.range)!] : [])).sort((a, b) => comparePlaces(a.from, b.from));
    const on = lit ? lit.from : pg.at;
    const to = d > 0 ? all.find((r) => comparePlaces(r.from, on) > 0) : all.reverse().find((r) => comparePlaces(r.from, on) < 0);
    if (to) jump(to.from, to);
  };
  const footnote = (el: HTMLElement) => {
    const m = /^(\d+):(\d+)(?:-(\d+))?$/.exec(el.dataset.to ?? '');
    if (!m || !book) return;
    const rect = el.getBoundingClientRect();
    const [chapter, from, to] = [Number(m[1]), Number(m[2]), Number(m[3] ?? m[2])];
    const n = partOf(book.outline, { chapter, paragraph: from });
    void book.part(n).then((ps) => {
      const first = book.outline.parts[n]!.paragraph;
      setNote({ ps: ps.slice(from - first, to - first + 1), rect });
    }).catch(console.error);
  };
  const setType = (t: BookType) => useApp.getState().setBookType(t);
  const enrol = () => { if (!info?.read) enrolReading(id).catch(failed('start reading')); };
  const today = () => void import('./Session.js').then(async (m) => {
    await readHere();
    const it = m.readingOf(id);
    if (it) m.actWithNotice(it, pages.current?.end ? 'done' : 'on');
  }).catch(failed('done for today'));

  // ── the whole screen: the words alone, until a tap or `f` brings the rest back ──
  const full = useApp((s) => s.full) && active;
  const setFull = (on: boolean) => {
    const put = () => flushSync(() => useApp.setState({ full: on }));
    if (pages.current) pages.current.still(put); else put();
  };
  useEffect(() => (active ? () => useApp.setState({ full: false }) : undefined), [active]);
  // (a device's clock and home bar with them; a desktop has neither)
  useEffect(() => { if (mobile && full) { const say = (on: boolean) => void invoke('full_screen', { on }).catch(() => {}); say(true); return () => say(false); } return undefined; }, [mobile, full]);
  /** A tap that may be the first of two (which choose a word) is waited on. */
  const tapped = useRef(0);
  const stirred = useRef(0);
  /** When a finger last came up. */
  const lifted = useRef(0);
  useEffect(() => () => clearTimeout(tapped.current), []);

  // ── the keys ──
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    const pg = pages.current;
    if (!pg || useApp.getState().menuOpen) return;
    const take = () => { e.preventDefault(); e.stopPropagation(); };
    // the notes beside, ahead of the app's split
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key === '\\') { take(); toggleNotes(id); return; }
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && /^[=+\-0]$/.test(e.key) && !inField(e.target)) { take(); setType(sized(typeRef.current, script, e.key === '0' ? 0 : e.key === '-' ? -1 : 1)); return; }
    if (e.key === 'Escape') {
      if (card) { take(); setCard(null); return; }
      if (cue || onMark || note || typing) { take(); letGo(); close(); return; }
      if (drawer) { take(); setDrawer(null); return; }
      if (lit) { take(); setLit(null); return; }
      if (full) { take(); setFull(false); }
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey || inField(e.target)) return;
    const on = (f: () => void) => { take(); f(); };
    const ahead = pg.ahead;
    switch (e.key) {
      case 'ArrowRight': return on(() => void pg.turn(ahead));
      case 'ArrowLeft': return on(() => void pg.turn(-ahead as 1 | -1));
      case 'PageDown': return on(() => void pg.turn(1));
      case 'PageUp': return on(() => void pg.turn(-1));
      case ' ': return on(() => void pg.turn(e.shiftKey ? -1 : 1));
      case 'ArrowDown': return on(() => pg.nudge(1));
      case 'ArrowUp': return on(() => pg.nudge(-1));
      case 'Backspace': if (view?.back != null) on(back); return;
      case '/': return on(() => setDrawer('search'));
      case '[': return on(() => step(-1));
      case ']': return on(() => step(1));
      case 'f': return on(() => setFull(!full));
      case 't': return on(() => setDrawer((d) => (d === 'contents' ? null : 'contents')));
      case 'b': return on(bookmark);
      case 'r': if (!info?.read) on(enrol); return;
      case 'e': return on(() => keepPassage(chosen()));
      case 'h': return on(() => highlight(chosen()));
      case 'm': { const p = chosen(); return on(() => { if (p) { letGo(); makeCard(p.text, p.last); } }); }
      default:
    }
  };
  useEffect(() => {
    if (!active) return;
    // ahead of the app's own ⌘= and of the session's keys, which take what is left
    const f = (e: KeyboardEvent) => { if (!e.defaultPrevented) keys.current(e); };
    window.addEventListener('keydown', f, true);
    return () => window.removeEventListener('keydown', f, true);
  }, [active]);

  // ── by hand: a finger takes the page with it, a press on a side turns it, a swipe of a trackpad is one page ──
  const down = useRef<{ x: number; y: number; t: number; touch: boolean; drag: number; open: boolean; still: boolean } | null>(null);
  /** The press now over was one in place, with nothing open to put away. */
  const tap = useRef(false);
  const wheel = useRef({ sum: 0, spent: false, t: 0 });
  const markAt = (x: number, y: number): { key: string; rect: DOMRect } | null => {
    const pg = pages.current;
    if (!pg) return null;
    const words = Object.entries(marks).filter((e): e is [string, Exclude<TextMark, { kind: 'bookmark' }>] => e[1].kind !== 'bookmark');
    // of one within another, the shorter
    for (const [key, m] of words.sort((a, b) => a[1].text.length - b[1].text.length)) {
      for (const r of pg.rangeOf(parseRange(m.range)!)?.getClientRects() ?? []) if (x >= r.left && x <= r.right && y >= r.top - 2 && y <= r.bottom + 4) return { key, rect: r };
    }
    return null;
  };
  const onDown = (e: React.PointerEvent) => {
    // (a tap that also gives the page the keys is pressed again as a mouse's: the same tap)
    if (mobile && e.pointerType === 'mouse' && performance.now() - lifted.current < 600) return;
    const floats = !!(cue || onMark || note || typing || card || useLook.getState().words);
    const open = floats || !!popMenuOpen();
    // (a press that puts a selection away, stops the words scrolling or is the second of two is that and no more)
    const second = tapped.current !== 0;
    clearTimeout(tapped.current);
    tapped.current = 0;
    const still = !second && getSelection()?.isCollapsed !== false && performance.now() - stirred.current > 120;
    tap.current = false;
    if (floats) close();
    // (a formula too wide for its line is moved, not the page)
    if (!e.isPrimary || e.button !== 0 || (e.target as Element).closest('button, a, .eb-wide')) { down.current = null; return; }
    down.current = { x: e.clientX, y: e.clientY, t: performance.now(), touch: e.pointerType === 'touch', drag: 0, open, still };
  };
  const onMove = (e: React.PointerEvent) => {
    const d = down.current;
    if (!d?.touch || type.move === 'scroll' || getSelection()?.isCollapsed === false) return;
    const dx = e.clientX - d.x;
    if (!d.drag && (Math.abs(dx) < 8 || Math.abs(e.clientY - d.y) > Math.abs(dx))) return;
    d.drag = dx;
    pages.current?.drag(dx);
  };
  const onUp = (e: React.PointerEvent) => {
    const d = down.current;
    down.current = null;
    if (d?.touch) lifted.current = performance.now();
    const pg = pages.current;
    if (!d || !pg) return;
    if (d.drag) {
      const fast = Math.abs(d.drag) / (performance.now() - d.t) > 0.35 && Math.abs(d.drag) > 16;
      if (e.type === 'pointerup' && (Math.abs(d.drag) > 70 || fast)) void pg.turn(((d.drag < 0 ? 1 : -1) * pg.ahead) as 1 | -1); else pg.drag(null);
      return;
    }
    if (e.type !== 'pointerup') return;
    const { clientX: x, clientY: y } = e;
    tap.current = !d.open && Math.hypot(x - d.x, y - d.y) <= 6;
    const brief = performance.now() - d.t < 400;
    // the selection is settled once the press is over
    setTimeout(() => {
      const p = pages.current?.picked();
      if (p) { if (!d.touch) setCue(p); return; }
      if (Math.hypot(x - d.x, y - d.y) > 6 || d.open) return;
      const m = markAt(x, y);
      if (m) { if (marks[m.key]?.kind === 'passage') setOnMark(m); return; }
      // (a pointer has the button and `f` for it; a click brings back what they put away)
      if (!d.touch && !useApp.getState().full) return;
      const box = room.current!.getBoundingClientRect();
      const share = (x - box.left) / box.width;
      if (!d.touch || type.move === 'scroll' || (share >= 0.3 && share <= 0.7)) {
        if (d.still && brief) tapped.current = window.setTimeout(() => { tapped.current = 0; if (getSelection()?.isCollapsed !== false) setFull(!useApp.getState().full); }, 260);
        return;
      }
      if (share < 0.3 || share > 0.7) void pg.turn(((share < 0.5 ? -1 : 1) * pg.ahead) as 1 | -1);
    }, 0);
  };
  const lookUp = (text: string, rect: { left: number; top: number; bottom: number }, context?: string): PopItem[] => lookUpRows({ text: plainMath(text), path: id, context, book: book?.outline.language, rect: { right: rect.left, ...rect } });
  /** A highlight pressed, by a pointer or a finger: what a PDF's offers. */
  const highlightMenu = (key: string, at: { left: number; top: number; bottom: number }) => {
    const was = marks[key];
    if (was?.kind !== 'highlight' || !book) return;
    const { hash } = book;
    popMenu(at, [
      ...highlightRows(was.ink, {
        passage: () => {
          void setMark(hash, key, null).then(() => keepWords(id, was.range, was.text)).catch(failed('keep the passage'));
          notify('passage kept', null, async () => { await setMark(hash, passageId(was.range), null); await setMark(hash, key, was); });
        },
        card: () => makeCard(was.text, at),
        clear: () => {
          void setMark(hash, key, null).catch(failed('take the highlight away'));
          notify('highlight removed', null, () => setMark(hash, key, was));
        },
        ink: (n) => void setMark(hash, key, { ...was, ink: n }).catch(failed('highlight')),
      }),
      { label: '-' }, ...lookUp(was.text, at),
    ], 'book-menu');
  };
  /** A right-click, as on a PDF's page: what the words chosen offer, or the highlight under it, and looking them up. */
  const onMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    const at = { left: e.clientX, top: e.clientY, bottom: e.clientY };
    const p = chosen();
    const under = p ? null : markAt(e.clientX, e.clientY);
    const m = under ? marks[under.key] : undefined;
    if (under && m?.kind === 'highlight') { highlightMenu(under.key, at); return; }
    const text = p?.text ?? (m?.kind === 'passage' ? m.text : '');
    if (!text) return;
    setCue(null);
    popMenu(at, [
      ...(p ? [{ label: 'passage', act: 'passage', run: () => keepPassage(p) }, { label: 'card', act: 'card', run: () => { letGo(); makeCard(p.text, p.last); } }, { label: 'highlight', act: 'highlight', run: () => highlight(p) }, { label: '-' }] : []),
      ...lookUp(text, p?.last ?? at, plug?.context),
    ], 'book-menu');
  };
  const onWheel = (e: React.WheelEvent) => {
    const w = wheel.current;
    if (type.move === 'scroll' || e.ctrlKey || !pages.current) return;
    clearTimeout(w.t);
    w.t = window.setTimeout(() => { w.sum = 0; w.spent = false; }, 140);
    if (w.spent) return;
    w.sum += Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX * pages.current.ahead : e.deltaY;
    if (Math.abs(w.sum) > 40) { void pages.current.turn(w.sum > 0 ? 1 : -1); w.spent = true; }
  };
  // under a finger what is chosen has the system's menu, and these are in it
  const onChosen = (f: (p: Picked) => void) => () => { const p = chosen() ?? cue; if (p) f(p); };
  const inMenu = useSelectionMenu(flow, [
    { id: 'passage', title: 'passage', run: onChosen(keepPassage) },
    { id: 'card', title: 'card', run: onChosen((p) => { letGo(); makeCard(p.text, p.last); }) },
    { id: 'highlight', title: 'highlight', run: onChosen(highlight) },
    ...(look ? [look] : []),
    ...usePluginActs(plug, () => setCue(null)),
  ]);
  // chosen under a finger: the bar once the handles rest
  useEffect(() => {
    if (!mobile || !active) return;
    let t = 0;
    const f = () => { clearTimeout(t); t = window.setTimeout(() => { const p = pages.current?.picked() ?? null; setCue((c) => (p || c ? p : c)); }, 350); };
    document.addEventListener('selectionchange', f);
    return () => { clearTimeout(t); document.removeEventListener('selectionchange', f); };
  }, [mobile, active]);
  // what is chosen goes over a formula too (iOS draws that itself)
  useEffect(() => {
    if (!book || mobile) return;
    const f = () => { const s = getSelection(); pages.current?.over('chosen', s?.rangeCount && !s.isCollapsed ? [s.getRangeAt(0)] : []); };
    document.addEventListener('selectionchange', f);
    return () => document.removeEventListener('selectionchange', f);
  }, [book, mobile]);
  // a press away from what floats puts it away
  const floating = !!(cue || onMark || note || typing || card);
  useEffect(() => {
    if (!floating) return;
    const f = (e: PointerEvent) => { const el = e.target as Element; if (!el.closest('[data-float], .eb-room, .eb-aa')) { close(); setCard(null); } };
    document.addEventListener('pointerdown', f, true);
    return () => document.removeEventListener('pointerdown', f, true);
  }, [floating]);
  const onPress = (e: React.MouseEvent) => {
    const el = (e.target as Element).closest<HTMLElement>('.eb-fn, a[data-to]');
    if (!el) {
      // a highlight's menu waits for the click: a finger's comes after the mouse's press it is made into, which would close the menu
      const m = tap.current && getSelection()?.isCollapsed !== false ? markAt(e.clientX, e.clientY) : null;
      if (m) highlightMenu(m.key, m.rect);
      return;
    }
    e.preventDefault();
    if (el.classList.contains('eb-fn')) { footnote(el); return; }
    const to = placeOfLink(el.dataset.to!);
    if (to) jump(to); else openWeb(el.dataset.to!);
  };
  const toShare = (e: React.MouseEvent) => {
    if (!book) return;
    const b = e.currentTarget.getBoundingClientRect();
    const share = Math.max(0, Math.min(0.9999, (script === 'rtl' ? b.right - e.clientX : e.clientX - b.left) / b.width));
    const { part, letter } = partAtLetter(book.outline, Math.floor(share * lettersIn(book.outline)));
    void book.part(part).then((ps) => jump({ ...placeIn(book.outline, part, letter, ps), letter: 0 })).catch(console.error);
  };

  const rtl = script === 'rtl';
  const has = notesOf(id, docs).length > 0;
  const due = info?.read ? info.read.due?.slice(0, 10) ?? '' : undefined;
  const mark = onMark ? marks[onMark.key] : undefined;
  const words = (k: string) => (mobile ? null : <span className="kbd">{k}</span>);
  const tool = (name: string, icon: Parameters<typeof Icon>[0]['name'], key: string, act: (e: React.MouseEvent) => void, on?: boolean) => (
    <button type="button" className={`pt-btn eb-${name}`} data-tool={name} title={key ? `${name} ${key}` : name} aria-label={name} {...(on === undefined ? {} : { 'aria-pressed': on })} onClick={act}><Icon name={icon} /></button>
  );
  return (
    <div className="book eb" data-move={type.move} data-hash={book?.hash} data-at={view ? formatPlace(view.at) : undefined} data-pct={view?.pct} data-end={view?.end ? '1' : '0'} data-laid={view?.laid}>
      <div className="eb-bar">
        {tool('contents', 'menu', 't', () => setDrawer((d) => (d === 'contents' ? null : 'contents')), drawer === 'contents')}
        <h1 className="pt-title" dir="auto" title={id}>{titleOf(id, docs, root)}</h1>
        {!(phone && session) && <button type="button" className="frozen-tag notes-toggle" data-on={showing ? '1' : '0'} aria-pressed={showing} title={'notes ⌘\\'} onClick={() => toggleNotes(id)}>{showing ? 'hide notes' : has ? 'open notes' : 'create notes'}</button>}
        <ExamTag path={id} />
        {!session && info && !info.read && book && <button type="button" className="frozen-tag enrol" onClick={enrol}>start reading {words('r')}</button>}
        {!session && due !== undefined && due <= dayOf(appNow()) && <button type="button" className="frozen-tag" data-tool="today" onClick={today}>{view?.end ? 'finish' : 'done for today'}</button>}
        <span className="pt-grow" />
        {view && <span className="eb-pct">{view.pct}%</span>}
        {tool('bookmark', 'mark', 'b', bookmark, view?.marked != null)}
        {tool('aa', 'type', '', (e) => { const r = e.currentTarget.getBoundingClientRect(); setTyping((t) => (t ? null : r)); }, !!typing)}
        {!phone && tool('full screen', 'full', 'f', () => setFull(true))}
        {tool('search', 'search', '/', () => setDrawer((d) => (d === 'search' ? null : 'search')), drawer === 'search')}
      </div>
      <div className="eb-pages">
        {fail !== null && <div className="empty center" role="alert">{fail}</div>}
        <div className="eb-room" ref={room} onScrollCapture={() => { stirred.current = performance.now(); }} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onWheel={onWheel} onClick={onPress} onContextMenu={mobile ? undefined : onMenu}>
          <div className="eb-in-room"><div className="eb-clip" ref={clip}><div className="eb-flow" ref={flow} lang={book?.outline.language || undefined} dir={script} /></div></div>
          {type.move === 'turn' && !mobile && view && <>
            <button type="button" className="eb-side l" aria-label={rtl ? 'next page' : 'previous page'} tabIndex={-1} onClick={() => void pages.current?.turn(rtl ? 1 : -1)}><Icon name="chevron" /></button>
            <button type="button" className="eb-side r" aria-label={rtl ? 'previous page' : 'next page'} tabIndex={-1} onClick={() => void pages.current?.turn(rtl ? -1 : 1)}><Icon name="chevron" /></button>
          </>}
          {view?.marked != null && <span className="eb-ribbon" />}
        </div>
        <div className="eb-foot" dir={script}>
          <span dir="auto">{view?.name}</span>
          <span>{view?.back != null && <button type="button" data-tool="back" title="⌫" onClick={back}>back to {view.back}%</button>}</span>
          <span>{view && view.left > 0 ? <bdi dir="ltr">{view.left} min left in chapter</bdi> : ''}</span>
        </div>
        <button type="button" className="eb-line" aria-label="go to a place in the book" dir={script} onClick={toShare}><i style={{ width: `${(view?.end ? 1 : view?.share ?? 0) * 100}%` }} /></button>
      </div>
      {drawer && book && <Drawer kind={drawer} book={book} at={view?.at ?? FIRST} onGo={(p, r) => jump(p, r ?? null)} onClose={() => setDrawer(null)} />}
      {typing && <Float at={{ left: typing.right - 264, bottom: typing.bottom - 2 }} cls="eb-type"><TypePop type={type} script={script} phone={phone} onSet={setType} /></Float>}
      {cue && !inMenu && (
        <Float at={cue.last} cls="sel-cue">
          <button type="button" className="cue-act" {...press(() => keepPassage(cue))}>passage {words('e')}</button>
          <button type="button" className="cue-act" {...press(() => { letGo(); makeCard(cue.text, cue.last); })}>card {words('m')}</button>
          <button type="button" className="cue-act plug" {...press(() => highlight(cue))}>highlight {words('h')}</button>
          {look && <button type="button" className="cue-act plug" {...press(look.run!)}>look up {words('d')}</button>}
          {plug && <CueActions sel={plug} onRun={() => setCue(null)} />}
        </Float>
      )}
      {onMark && mark?.kind === 'passage' && book && (
        <Float at={onMark.rect} cls="sel-cue">
          <span className="eb-when">{passageWhen(mark, appNow())}</span>
          <button type="button" className="cue-act" {...press(() => makeCard(mark.text, onMark.rect))}>card</button>
          {mark.due !== undefined && <button type="button" className="cue-act plug" {...press(() => { void changePassage(book.hash, mark.range, ({ due: _d, ivl: _i, reps: _r, af: _a, ...rest }) => rest).then((undo) => notify('passage dismissed', null, undo ?? undefined)).catch(failed('dismiss')); setOnMark(null); })}>dismiss</button>}
          <button type="button" className="cue-act plug" {...press(() => { const key = onMark.key; void setMark(book.hash, key, null).catch(failed('remove')); notify('passage removed', null, () => setMark(book.hash, key, mark)); setOnMark(null); })}>remove</button>
        </Float>
      )}
      {note && <Float at={note.rect} cls="eb-note"><Paragraphs ps={note.ps} rtl={rtl} /></Float>}
      {card && <Float at={card.at} cls="card-pop"><Composer seed={card.seed} pri={docs[card.to]?.pri ?? PRI_DEFAULT} onSave={saveCard} onClose={() => setCard(null)} /></Float>}
    </div>
  );
}

/** Some paragraphs out of their page: a footnote's. */
function Paragraphs({ ps, rtl }: { ps: readonly Paragraph[]; rtl: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { ref.current!.replaceChildren(); drawAll(ps, rtl, ref.current!, true); }, [ps, rtl]);
  return <div ref={ref} dir={rtl ? 'rtl' : 'ltr'} />;
}

/** The contents, or a search of the book, down the side of the pages. */
function Drawer({ kind, book, at, onGo, onClose }: { kind: 'contents' | 'search'; book: OpenEpub; at: Place; onGo(p: Place, r?: PlaceRange): void; onClose(): void }) {
  const o = book.outline;
  const all = Math.max(1, lettersIn(o));
  const here = entryAt(o, at);
  const ref = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState('');
  const [most, setMost] = useState(HITS);
  const [hits, setHits] = useState<Hits | null>(null);
  useLayoutEffect(() => {
    const cur = ref.current?.querySelector<HTMLElement>('[aria-current]');
    if (cur) ref.current!.scrollTop = cur.offsetTop - ref.current!.clientHeight / 2;
  }, [kind]);
  useEffect(() => {
    if (q.trim().length < 2) { setHits(null); return; }
    let live = true;
    const t = setTimeout(() => { book.find(q, most).then((h) => { if (live) setHits(h); }, console.error); }, 120);
    return () => { live = false; clearTimeout(t); };
  }, [q, most, book]);
  const go = (f: Found) => onGo({ chapter: f.chapter, paragraph: f.paragraph, letter: f.from }, { from: { chapter: f.chapter, paragraph: f.paragraph, letter: f.from }, to: { chapter: f.chapter, paragraph: f.paragraph, letter: f.to } });
  return (
    <div className="eb-drawer" ref={ref} dir={o.rtl ? 'rtl' : 'ltr'} data-kind={kind}>
      {kind === 'contents' ? o.toc.map((t, i) => (
        <button key={i} type="button" className="eb-ch" aria-current={t === here ? 'true' : undefined} style={{ paddingInlineStart: 18 + 14 * t.depth }} onClick={() => onGo({ chapter: t.chapter, paragraph: t.paragraph, letter: 0 })}>
          <span dir="auto">{t.title}</span><span>{Math.floor((t.before / all) * 100)}%</span>
        </button>
      )) : <>
        <input autoFocus dir="auto" value={q} spellCheck={false} placeholder="search the book" aria-label="search the book" onChange={(e) => { setQ(e.target.value); setMost(HITS); }}
          onKeyDown={(e) => { if (e.key === 'Enter' && hits?.found[0]) { e.preventDefault(); go(hits.found[0]); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); } }} />
        {hits?.found.map((f, i) => (
          <button key={i} type="button" className="eb-hit" onClick={() => go(f)}>
            <small dir="auto">{entryAt(o, f)?.title}</small>
            <span dir="auto">{f.before}<b>{f.text}</b>{f.after}</span>
          </button>
        ))}
        {hits && hits.all > hits.found.length && <button type="button" className="eb-more" onClick={() => setMost((n) => n + 100)}>show more</button>}
        {hits?.all === 0 && <p>not in this book</p>}
      </>}
    </div>
  );
}

/** The type of every book of this script, and how every book's pages move. */
function TypePop({ type, script, phone, onSet }: { type: BookType; script: Script; phone: boolean; onSet(t: BookType): void }) {
  const t = type[script];
  const put = (p: Partial<TypeSet>) => onSet({ ...type, [script]: { ...t, ...p } });
  const seg = <K extends string>(name: string, all: readonly K[], on: K, set: (k: K) => void) => (
    <div className="eb-set" role="group" aria-label={name}><span>{name}</span><div>{all.map((k) => <button key={k} type="button" aria-pressed={k === on} onClick={() => set(k)}>{k}</button>)}</div></div>
  );
  return (
    <>
      <div className="eb-faces" role="radiogroup" aria-label="typeface">
        {Object.entries(FACES[script]).map(([name, family]) => (
          <button key={name} type="button" role="radio" aria-checked={name === t.face} onClick={() => put({ face: name })}>
            <span style={script === 'rtl' ? undefined : { fontFamily: family }}>{name}</span>
            {script === 'rtl' && <span className="eb-smp" lang="ar" style={{ fontFamily: family }}>كتاب</span>}
            {name === t.face && <Icon name="check" />}
          </button>
        ))}
      </div>
      <div className="eb-set"><span>size</span><div>
        <button type="button" aria-label="smaller" title="⌘−" onClick={() => onSet(sized(type, script, -1))}>−</button><b>{t.size}</b><button type="button" aria-label="larger" title="⌘=" onClick={() => onSet(sized(type, script, 1))}>+</button>
      </div></div>
      {seg('spacing', ['tight', 'normal', 'loose'] as const, t.lead, (lead) => put({ lead }))}
      {!phone && seg('margins', ['narrow', 'normal', 'wide'] as const, t.margin, (margin) => put({ margin }))}
      {seg('pages', MOVES, type.move, (move) => onSet({ ...type, move }))}
    </>
  );
}
