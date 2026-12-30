// The shelf (milestone 98), after design/demos/shelf.html: four planks, the
// books being read face out over how far in they are and when they are next,
// the others by their spines. A click picks a book (the inspector has the
// rest of it), a double click or ⏎ opens it; under a finger a tap opens and a
// hold has its menu. A book is dragged to a plank or a tag. What is done to a
// book is `bookshelf.ts`; how a spine is drawn, `spine.ts`.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent as RPointerEvent, type ReactNode } from 'react';
import { PLANKS, SPINE_TYPES, fold, type Plank, type SpineType } from '../format/index.js';
import { dirOf } from '../vault/index.js';
import { appNow } from './clock.js';
import { useCovers, type Shown } from './covers.js';
import { dropRoutes, failed } from './land.js';
import { Glyph, Icon } from './icons.js';
import { dueTone, dueWhen, shortDay } from './items.js';
import { quiet } from './motion.js';
import { SHELF, titleOf } from './names.js';
import { activeTab } from './panes.js';
import { popMenu, type PopItem } from './popMenu.js';
import { PLANK_NAME, addBooks, booksOf, byYear, onPlank, pickBooks, pickPicture, putOn, setAuthor, setLook, shelfTags, tagBook, unshelve, type Book } from './bookshelf.js';
import { clothFor, distinct, dress, hex, inkOn, rgb, setSpine, sizeOf, spineAuthor, spineTitle, type Measure } from './spine.js';
import { useApp } from './store.js';
import { openNode, setInspector } from './vault.js';

const FACE: Record<SpineType | 'author', string> = {
  serif: '600 1em var(--serif)', didone: '600 1em Didot, "Bodoni 72", var(--serif)', sans: '600 1em var(--sans)', mono: '500 1em var(--mono)', author: '500 1em var(--sans)',
};

/** Measured in the faces themselves, at 100px, once a text. */
const widths = new Map<string, number>();
let pen: CanvasRenderingContext2D | null | undefined;
const faces = new Map<string, string>();
const measure: Measure = (text, type) => {
  const key = `${type}|${text}`;
  const had = widths.get(key);
  if (had !== undefined) return had;
  if (pen === undefined) pen = navigator.userAgent.includes('jsdom') ? null : document.createElement('canvas').getContext('2d');
  // (no canvas, in a test: about what a letter takes)
  if (!pen) return text.length * 0.5;
  let font = faces.get(type);
  if (font === undefined) {
    const root = getComputedStyle(document.documentElement);
    font = FACE[type].replace('1em', '100px').replace(/var\((--\w+)\)/g, (_, v: string) => root.getPropertyValue(v).trim());
    faces.set(type, font);
  }
  pen.font = font;
  const w = pen.measureText(text).width / 100;
  widths.set(key, w);
  return w;
};

const label = (b: Book): string => (b.author ? `${b.title}, ${b.author}` : b.title);
const setView = (patch: Partial<{ sel: string | null; tag: string | null; find: string }>): void => useApp.setState((s) => ({ shelfView: { ...s.shelfView, ...patch } }));

// ── a book ───────────────────────────────────────────────────────

interface Drawn { of(hash: string | undefined): Shown | null }

/** How wide a spine stands: a photo's own shape, else by its pages. */
function spineBox(b: Book, covers: Drawn): { w: number; h: number; photo: Shown | null } {
  const { w, h } = sizeOf(b.title, b.line.pages);
  const photo = covers.of(b.line.spine);
  return { h, w: photo ? Math.round(Math.max(14, Math.min(70, h * photo.look.ratio))) : w, photo };
}

function Spine({ b, covers }: { b: Book; covers: Drawn }) {
  const { w, h, photo } = spineBox(b, covers);
  if (photo) return <span className="sp" style={{ width: w, height: h }}><img src={photo.url} alt="" draggable={false} /></span>;
  const d = dress(b.title, b.line, covers.of(b.line.cover)?.look ?? null);
  const t = setSpine(spineTitle(b.title), spineAuthor(b.author), d, w, h, measure);
  return (
    <span className="sp" style={{ width: w, height: h, background: d.main.color, color: d.main.ink }}>
      {d.bands.filter((x) => x !== d.main).map((x) => <i key={x.from} className="band" style={{ top: `${x.from * 100}%`, height: `${(x.to - x.from) * 100}%`, background: x.color }} />)}
      <span className="sp-t" style={{ top: t.top, height: t.height, font: FACE[d.type], fontSize: t.px }}>{t.lines.map((l, i) => <span key={i}>{l}</span>)}</span>
      {t.author && <span className="sp-a" style={{ bottom: t.author.bottom, height: t.author.height, fontSize: t.author.px, color: t.author.ink }}>{spineAuthor(b.author)}</span>}
    </span>
  );
}

function Front({ b, covers, width }: { b: Book; covers: Drawn; width: number }) {
  const c = covers.of(b.line.cover);
  if (c) return <span className="fc" style={{ width, height: Math.round(width / c.look.ratio) }}><img src={c.url} alt="" draggable={false} /></span>;
  const cloth = b.line.cloth ?? clothFor(b.title);
  return (
    <span className="fc drawn" dir="auto" style={{ width, height: Math.round(width * 1.5), background: cloth, color: b.line.ink ?? hex(inkOn(rgb(cloth))) }}>
      <span className="fc-t" style={{ fontSize: Math.max(11, Math.min(width * 0.135, (width * 0.78) / Math.max(...b.title.split(/\s+/).map((x) => measure(x, 'serif')))))}}>{b.title}</span>
      {b.author && <span className="fc-a">{b.author}</span>}
    </span>
  );
}

function bookMenu(b: Book, at: { x: number; y: number }): void {
  const s = useApp.getState();
  const items: PopItem[] = [
    { label: 'open', act: 'open', run: () => openNode(b.path, { newTab: true }) },
    ...(s.mobile ? [{ label: 'details', act: 'details', run: () => { setView({ sel: b.path }); if (s.phone) useApp.setState({ shelfSheet: true }); else setInspector({ open: true }); } }] : []),
    { label: '-' },
    ...PLANKS.map((p) => ({ label: PLANK_NAME[p], act: `to-${p}`, on: b.line.on === p, run: () => void putOn(b.path, p).catch(failed('that')) })),
    { label: '-' },
    { label: 'take off the shelf', act: 'off', run: () => void unshelve(b.path).catch(failed('that')) },
  ];
  popMenu({ left: at.x, top: at.y, bottom: at.y }, items);
}

// ── a book dragged ───────────────────────────────────────────────

/** How far a press moves before it is a drag, px. */
const DRAG_SLOP = 5;
/**
 * A book dragged by a mouse to a plank, or to a tag: it goes with the pointer, and what it would land on is lit.
 * A finger scrolls instead; its way is the menu.
 */
function dragBook(e: RPointerEvent<HTMLElement>, b: Book): void {
  if (e.button !== 0 || e.pointerType === 'touch') return;
  const el = e.currentTarget;
  const from = { x: e.clientX, y: e.clientY };
  let ghost: HTMLElement | null = null;
  let over: Element | null = null;
  const light = (to: Element | null): void => { if (to === over) return; over?.removeAttribute('data-over'); to?.setAttribute('data-over', '1'); over = to; };
  const move = (m: PointerEvent): void => {
    if (!ghost) {
      if (Math.hypot(m.clientX - from.x, m.clientY - from.y) < DRAG_SLOP) return;
      const r = el.getBoundingClientRect();
      ghost = el.cloneNode(true) as HTMLElement;
      ghost.classList.add('bk-ghost');
      Object.assign(ghost.style, { left: `${r.left}px`, top: `${r.top}px` });
      document.body.append(ghost);
      el.dataset.lifted = '1';
      document.documentElement.dataset.shelfDrag = '1';
    }
    ghost.style.transform = `translate(${m.clientX - from.x}px, ${m.clientY - from.y}px)`;
    const under = document.elementFromPoint(m.clientX, m.clientY);
    light(under?.closest('.shelf .plank, .shelf .kinds [data-tag]') ?? null);
  };
  const end = (drop: boolean) => (): void => {
    const to = over as HTMLElement | null;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', off);
    window.removeEventListener('blur', off);
    window.removeEventListener('keydown', key, true);
    light(null);
    ghost?.remove();
    delete el.dataset.lifted;
    delete document.documentElement.dataset.shelfDrag;
    if (!ghost) return;
    // the click that ends a drag picks nothing
    window.addEventListener('click', stop, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', stop, true), 0);
    if (!drop || !to) return;
    if (to.dataset.tag) void tagBook(b.path, to.dataset.tag, true).catch(failed('tag'));
    else void putOn(b.path, to.dataset.plank as Plank).catch(failed('that'));
  };
  const stop = (c: Event): void => { c.stopPropagation(); c.preventDefault(); };
  const up = end(true);
  const off = end(false);
  const key = (k: KeyboardEvent): void => { if (k.key === 'Escape' && ghost) { k.preventDefault(); k.stopPropagation(); off(); } };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', off);
  window.addEventListener('blur', off);
  window.addEventListener('keydown', key, true);
}

// ── the planks ───────────────────────────────────────────────────

const EMPTY: Record<Plank, string> = {
  reading: 'a book put here comes back in the queue',
  unread: 'add an epub or a pdf',
  finished: 'books you finish, by year',
  reference: 'books you look things up in',
};
const YEAR_GAP = 34;

export function Shelf({ active }: { active: boolean }) {
  const docs = useApp((s) => s.docs);
  const known = useApp((s) => s.docsKnown);
  const { sel, tag, find } = useApp((s) => s.shelfView);
  const phone = useApp((s) => s.phone);
  const mobile = useApp((s) => s.mobile);
  const sheet = useApp((s) => s.shelfSheet);
  const books = useMemo(() => booksOf(docs), [docs]);
  const covers = useCovers(useMemo(() => [...new Set(books.flatMap((b) => [b.line.cover, b.line.spine]).filter((h): h is string => !!h))], [books]));
  // drawn once the covers there are have been read, and from then on whatever comes
  const [seen, setSeen] = useState(false);
  useEffect(() => { if (known && covers.ready) setSeen(true); }, [known, covers.ready]);
  const tags = useMemo(() => shelfTags(books), [books]);
  const on = tag !== null && tags.includes(tag) ? tag : null;
  const want = fold(find.trim());
  const shown = useMemo(() => books.filter((b) => (on === null || b.line.tags?.includes(on)) && (!want || fold(`${b.title} ${b.author}`).includes(want))), [books, on, want]);
  const narrowed = on !== null || want !== '';
  const root = useRef<HTMLDivElement>(null);
  const findRef = useRef<HTMLInputElement>(null);
  const now = appNow();
  const width = phone ? 112 : 128;

  const open = (b: Book, e?: MouseEvent): void => openNode(b.path, { newTab: true, cmdClick: !!e && (e.metaKey || e.ctrlKey), shiftClick: !!e?.shiftKey });

  // its keys, while it is in front and nothing is being typed
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable="true"], .insp, .side, .ctx-menu, .palette-panel, .settings')) return;
      const all = [...(root.current?.querySelectorAll<HTMLElement>('.bk') ?? [])];
      const at = all.findIndex((x) => x.dataset.path === sel);
      const pick = (el: HTMLElement | undefined): void => { if (!el) return; e.preventDefault(); setView({ sel: el.dataset.path! }); el.focus({ preventScroll: true }); el.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }); };
      if (e.key === '/') { e.preventDefault(); findRef.current?.focus(); }
      else if (e.key === 'ArrowRight') pick(all[at + 1]);
      else if (e.key === 'ArrowLeft') pick(at < 0 ? all[0] : all[at - 1]);
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') pick(below(all, all[at], e.key === 'ArrowDown' ? 1 : -1));
      else if (e.key === 'Enter' && at >= 0) { e.preventDefault(); openNode(sel!, { newTab: true }); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, sel]);

  // files dropped on it are books added
  useEffect(() => {
    const route = {
      wrap: () => root.current,
      on: (over: boolean) => { if (over) root.current?.setAttribute('data-files', '1'); else root.current?.removeAttribute('data-files'); },
      drop: addBooks,
    };
    dropRoutes.shelf = route;
    return () => { if (dropRoutes.shelf === route) delete dropRoutes.shelf; };
  }, []);

  useSlide(root, shown, sel);

  const book = (b: Book, face: ReactNode) => (
    <button
      key={b.path}
      type="button"
      className="bk"
      data-path={b.path}
      data-on={!phone && sel === b.path ? '1' : undefined}
      title={mobile ? undefined : label(b)}
      aria-label={label(b)}
      onPointerDown={(e) => dragBook(e, b)}
      onClick={(e) => { if (mobile || e.metaKey || e.ctrlKey) open(b, e); else setView({ sel: b.path }); }}
      onDoubleClick={() => { if (!mobile) open(b); }}
      onContextMenu={(e) => { e.preventDefault(); if (!mobile) setView({ sel: b.path }); bookMenu(b, { x: e.clientX, y: e.clientY }); }}
    >
      {face}
    </button>
  );

  const plank = (p: Plank) => {
    const here = onPlank(shown, p);
    if (!here.length && narrowed) return null;
    let run: ReactNode = here.map((b) => book(b, <Spine b={b} covers={covers} />));
    let under: ReactNode = null;
    if (!here.length) run = <p className="bare">{EMPTY[p]}</p>;
    else if (p === 'reading') {
      run = here.map((b) => book(b, <Front b={b} covers={covers} width={width} />));
      under = here.map((b) => {
        const due = b.due ? dueWhen(b.due, now) : '';
        return <span key={b.path} className="at" style={{ width }}><b>{b.read === undefined ? '' : `${Math.round(b.read * 100)}%`}</b>{due && <span data-st={dueTone(due)}>{due}</span>}</span>;
      });
    } else if (p === 'finished') {
      const years = byYear(here);
      run = years.map((y) => <div key={y.year} className="year">{y.books.map((b) => book(b, <Spine b={b} covers={covers} />))}</div>);
      under = years.map((y, i) => <span key={y.year} className="yr" style={{ width: y.books.reduce((n, b) => n + spineBox(b, covers).w, 0) + (i < years.length - 1 ? YEAR_GAP : 0) }}>{y.year}</span>);
    }
    return (
      <section key={p} className="plank" data-plank={p} data-empty={here.length ? undefined : '1'}>
        <div className="ph">
          <h2>{PLANK_NAME[p]}</h2>
          {p === 'unread' && <button type="button" className="add" data-act="add-book" onClick={() => void pickBooks().catch(failed('import'))}><Icon name="add" />add a book</button>}
        </div>
        <div className="run"><div className="in"><div className="books">{run}</div>{under && <div className="under">{under}</div>}</div></div>
      </section>
    );
  };

  return (
    <div className="shelf" ref={root} data-seen={seen ? '1' : '0'}>
      <header>
        <h1>shelf</h1>
        <label className="find"><Icon name="search" /><input ref={findRef} type="text" dir="auto" placeholder="find a book" aria-label="find a book" value={find} spellCheck={false}
          onChange={(e) => setView({ find: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (find) setView({ find: '' }); else e.currentTarget.blur(); }
            else if (e.key === 'Enter') { const first = root.current?.querySelector<HTMLElement>('.bk'); if (first) { e.preventDefault(); setView({ sel: first.dataset.path! }); first.focus(); } }
          }} /></label>
      </header>
      {tags.length > 0 && (
        <div className="kinds" role="group" aria-label="tags">
          <button type="button" aria-pressed={on === null} onClick={() => setView({ tag: null })}>all</button>
          {tags.map((t) => <button key={t} type="button" data-tag={t} dir="auto" aria-pressed={on === t} onClick={() => setView({ tag: on === t ? null : t })}>{t}</button>)}
        </div>
      )}
      {narrowed && !shown.length ? <p className="none">no book by that name</p> : PLANKS.map(plank)}
      {phone && sheet && sel && docs[sel]?.shelf && (
        <div className="shelf-sheet" onClick={(e) => { if (e.target === e.currentTarget) useApp.setState({ shelfSheet: false }); }}>
          <div className="insp" role="dialog" aria-label={titleOf(sel, docs, null)}>
            <button type="button" className="sheet-x" aria-label="close" onClick={() => useApp.setState({ shelfSheet: false })}><Glyph g="×" /></button>
            <ShelfBook />
          </div>
        </div>
      )}
    </div>
  );
}

/** The book nearest over or under `from` on another plank. */
function below(all: HTMLElement[], from: HTMLElement | undefined, by: 1 | -1): HTMLElement | undefined {
  if (!from) return all[0];
  const planks = [...new Set(all.map((x) => x.closest('.plank')))];
  const next = planks[planks.indexOf(from.closest('.plank')) + by];
  const x = from.getBoundingClientRect().left;
  return all.filter((b) => b.closest('.plank') === next).sort((a, b) => Math.abs(a.getBoundingClientRect().left - x) - Math.abs(b.getBoundingClientRect().left - x))[0];
}

/** Books slide from where they stood when one is moved, added or taken away; the one moved to another plank comes down onto it. */
function useSlide(root: { current: HTMLDivElement | null }, shown: readonly Book[], sel: string | null): void {
  const was = useRef(new Map<string, DOMRect>());
  const order = shown.map((b) => `${b.line.on} ${b.line.since ?? ''} ${b.path}`).join('\n');
  const last = useRef('');
  useLayoutEffect(() => {
    const now = new Map<string, DOMRect>();
    const els = [...(root.current?.querySelectorAll<HTMLElement>('.bk') ?? [])];
    for (const el of els) now.set(el.dataset.path!, el.getBoundingClientRect());
    if (last.current && last.current !== order && !quiet()) {
      const ease: KeyframeAnimationOptions = { duration: 240, easing: 'cubic-bezier(.2,.7,.3,1)' };
      for (const el of els) {
        const a = was.current.get(el.dataset.path!);
        const b = now.get(el.dataset.path!)!;
        if (!a) el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180 });
        else if (el.dataset.path === sel && Math.abs(a.top - b.top) > 40) el.animate([{ opacity: 0, transform: 'translateY(-26px)' }, { opacity: 1, transform: 'translateY(-10px)' }], ease);
        else if (Math.abs(a.left - b.left) > 1 && Math.abs(a.top - b.top) < 40) el.animate([{ transform: `translateX(${a.left - b.left}px)` }, { transform: 'none' }], ease);
      }
    }
    was.current = now;
    last.current = order;
  });
}

// ── the book picked, in the inspector ────────────────────────────

/** The inspector's part for the shelf: the book picked, where it stands, its tags, and how it looks. */
export function ShelfBook() {
  const docs = useApp((s) => s.docs);
  const sel = useApp((s) => s.shelfView.sel);
  const b = useMemo(() => (sel && docs[sel]?.shelf ? booksOf({ [sel]: docs[sel]! })[0] : undefined), [docs, sel]);
  const known = useMemo(() => shelfTags(booksOf(docs)), [docs]);
  const covers = useCovers(b ? [b.line.cover, b.line.spine].filter((h): h is string => !!h) : []);
  if (!b) return null;
  const info = docs[b.path]!;
  const now = appNow();
  const folder = dirOf(b.path);
  const { line } = b;
  const rows: [string, ReactNode][] = [
    ['author', <Field key={b.path} className="by-field" value={b.author} none="none" label="author" onCommit={(v) => void setAuthor(b.path, v).catch(failed('author'))} />],
    ...(folder ? [['folder', <button key="f" type="button" className="insp-link" onClick={() => openNode(docs[`${folder}.md`] ? `${folder}.md` : folder, { newTab: true })}>{titleOf(folder, docs, null)}</button>] as [string, ReactNode]] : []),
    ...(line.pages ? [['length', `${line.pages.toLocaleString()} pages`] as [string, ReactNode]] : []),
    ...(b.read !== undefined ? [['read to', `${Math.round(b.read * 100)}%`] as [string, ReactNode]] : []),
    ...(b.due ? [['next', dueWhen(b.due, now)] as [string, ReactNode]] : []),
    ...(line.on === 'finished' && line.since ? [['finished', `${shortDay(line.since)}, ${line.since.slice(0, 4)}`] as [string, ReactNode]] : []),
    ...(info.cards ? [['cards', String(info.cards)] as [string, ReactNode]] : []),
  ];
  return (
    <div className="shelf-book">
      <Front b={b} covers={covers} width={132} />
      <button type="button" className="sb-t" dir="auto" onClick={() => openNode(b.path, { newTab: true })}>{b.title}</button>
      <dl className="kv">{rows.map(([k, v]) => <span key={k} className="kvr"><dt>{k}</dt><dd>{v}</dd></span>)}</dl>
      <div className="block">
        <h6>on the shelf</h6>
        <div className="where" role="radiogroup" aria-label="on the shelf">
          {PLANKS.map((p) => <button key={p} type="button" role="radio" data-to={p} aria-checked={line.on === p} onClick={() => void putOn(b.path, p).catch(failed('that'))}><span className="wk">✓</span>{PLANK_NAME[p]}</button>)}
        </div>
      </div>
      <div className="block">
        <h6>tags</h6>
        <div className="sb-tags">
          {(line.tags ?? []).map((t) => <span key={t}><bdi>{t}</bdi><button type="button" aria-label={`remove ${t}`} onClick={() => void tagBook(b.path, t, false).catch(failed('tag'))}><Glyph g="×" /></button></span>)}
          <TagField key={b.path} known={known.filter((t) => !line.tags?.includes(t))} onAdd={(t) => void tagBook(b.path, t, true).catch(failed('tag'))} />
        </div>
      </div>
      <Look key={b.path} b={b} covers={covers} />
    </div>
  );
}

/** A line of text that commits on ⏎ or as it is left; Escape puts back what was there. */
function Field({ value, none, label: name, className, onCommit }: { value: string; none: string; label: string; className: string; onCommit(v: string): void }) {
  const [text, setText] = useState(value);
  useEffect(() => { setText(value); }, [value]);
  const put = useRef(false);
  return (
    <input className={className} type="text" dir="auto" aria-label={name} placeholder={none} value={text} spellCheck={false}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => { if (put.current) { put.current = false; setText(value); } else if (text.trim() !== value) onCommit(text.trim()); }}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); put.current = true; e.currentTarget.blur(); } }} />
  );
}

/** A tag typed, those the shelf has offered under it as it is. */
function TagField({ known, onAdd }: { known: string[]; onAdd(tag: string): void }) {
  const [text, setText] = useState('');
  const [here, setHere] = useState(false);
  const want = fold(text.trim());
  const near = here ? known.filter((t) => fold(t).includes(want) && fold(t) !== want).slice(0, 6) : [];
  const add = (t: string): void => { if (t.trim()) onAdd(t); setText(''); };
  return (
    <div className="tag-field">
      <input type="text" dir="auto" placeholder="add a tag" aria-label="add a tag" value={text} spellCheck={false} autoCapitalize="none"
        onFocus={() => setHere(true)} onBlur={() => setHere(false)}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(text); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setText(''); e.currentTarget.blur(); } }} />
      {near.length > 0 && <div className="near">{near.map((t) => <button key={t} type="button" tabIndex={-1} onMouseDown={(e) => { e.preventDefault(); add(t); }}><bdi>{t}</bdi></button>)}</div>}
    </div>
  );
}

/** What of a spine is put right by hand: its cloth and lettering, from the cover's own colours, its face, a photo of the real one, another cover. */
function Look({ b, covers }: { b: Book; covers: Drawn }) {
  const [open, setOpen] = useState(false);
  if (!open) return <button type="button" className="fr-toggle sb-more" data-act="look" onClick={() => setOpen(true)}>change the spine or cover</button>;
  const { line } = b;
  const look = covers.of(line.cover)?.look ?? null;
  const d = dress(b.title, line, look);
  const colors = [...(look?.palette ?? [clothFor(b.title)]), '#f1ede2', '#1b1b1d'];
  const hues = (key: 'cloth' | 'ink', now: string) => (
    <div className="hues">
      {distinct([now, ...colors]).slice(0, 8).map((c) => <button key={c} type="button" data-look={key} aria-label={`${key === 'ink' ? 'title' : 'cloth'} ${c}`} aria-pressed={c === now} style={{ background: c }} onClick={() => put({ [key]: c })} />)}
    </div>
  );
  const put = (l: Parameters<typeof setLook>[1]): void => void setLook(b.path, l).catch(failed('that'));
  const picture = (as: 'spine' | 'cover') => void pickPicture(b.path, as).catch(failed('that'));
  const hand = line.cloth || line.ink || line.type || line.spine;
  return (
    <div className="block sb-look">
      <h6>spine</h6>
      {!line.spine && (
        <dl className="kv">
          <span className="kvr"><dt>cloth</dt><dd>{hues('cloth', d.main.color)}</dd></span>
          <span className="kvr"><dt>title</dt><dd>{hues('ink', d.main.ink)}</dd></span>
          <span className="kvr"><dt>type</dt><dd className="types">{SPINE_TYPES.map((t) => <button key={t} type="button" data-look="type" aria-label={t} aria-pressed={d.type === t} style={{ font: FACE[t], fontSize: 15 }} onClick={() => put({ type: t })}>Aa</button>)}</dd></span>
        </dl>
      )}
      <button type="button" className="fr-toggle" data-act="spine-photo" onClick={() => picture('spine')}>photo of the spine…</button>
      <button type="button" className="fr-toggle" data-act="other-cover" onClick={() => picture('cover')}>another cover…</button>
      {hand && <button type="button" className="fr-toggle" data-act="look-reset" onClick={() => put({ cloth: undefined, ink: undefined, type: undefined, spine: undefined })}>drawn from the cover</button>}
    </div>
  );
}

/** The sidebar's row for the shelf. */
export function ShelfRow() {
  const at = useApp((s) => activeTab(s.panes)?.id === SHELF);
  return (
    <div className="tree queries">
      <div className="row" data-active={at ? '1' : '0'} data-shelf="1" onClick={(e) => openNode(SHELF, { newTab: !(e.metaKey || e.ctrlKey), cmdClick: e.metaKey || e.ctrlKey, shiftClick: e.shiftKey })}>
        <span className="chev"> </span>
        <span className="glyph"><Icon name="shelf" /></span>
        <span className="name">shelf</span>
      </div>
    </div>
  );
}
