// The inspector: what the active tab is, read from the vault, and the few
// things worth changing from the side: a source's freeze, a deck's default
// card, a draft's done, a document's or a card's priority, a topic's growth,
// and the text of the card under review or selected in the reader. After the
// prototype's Inspector, with its prose removed. A clipped page's address is
// a link that opens in the browser (the opener plugin).

import { openUrl } from '@tauri-apps/plugin-opener';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  AF_MIN, PRI_DEFAULT, PRI_MAX, PRI_MIN, READ_AF, RETENTION_MAX, RETENTION_MIN, WRITE_AF, cardForm, docPri, meta, pagesLabel, parse, parseAf, parseBoxes, parseCount, parsePri, parseRetention, parseTime, setField,
  type Block, type Card, type CardForm, type CardSchedule, type Doc, type ReadSchedule, type SectionSchedule, type WriteSchedule,
} from '../format/index.js';
import { activeExam, addDays, extentOf, advanceWrite, cadence, cadenceWords, cardGroups, isSuspended, scheduleOf, dayOf, elapsedBase, examKey, examLeft, finishes, inScope, nextIntervals, passagesOf, readPri, readingLeft, sectionState, type CardItem, type OptionKey } from '../schedule/index.js';
import { baseOf, childDirOf, childrenAt, dirOf, isAlonePath, isDoc, pageOfBlock, type TreeNode } from '../vault/index.js';
import { cardName, formLabel } from './chrome.js';
import { breakdown, countsUnder, dueItems, plainMath } from './chromeText.js';
import { MathText } from './MathText.js';
import { FORM_LABEL, dueLabel, dueWhen, examDay, examName, examWhen, fmtDays, leftLines, standsWords, dueTone, shortDay } from './items.js';
import { ShelfBook } from './Shelf.js';
import { INTAKE, QUEUE_TITLE, SESSION, SHELF, cardsPath, findNode, noteOf, notesOf, notesPath, queueScope, titleOf } from './names.js';
import { activeTab } from './panes.js';
import { useApp, type CaretHeading, type DocInfo } from './store.js';
import { useDoc } from './useDoc.js';
import { absorbExtractNode, currentVault, examsAtPath, openCard, openNode, optionsAt, resetCard } from './vault.js';
import { currentCards, linkedTo, pairsOf, unlinkCards } from './sameOps.js';
import { cardRef, cardSuspended, docsUnder, restore } from './deck.js';
import { bulkCards } from './deckOps.js';
import { failed, notify } from './land.js';
import { foldedHeadings, notebookOf, outline } from './tabs.js';
import { goToHeading } from './headings.js';
import { headingOf, moveAction, sectionActions, statusOf, writeDoc } from './sections.js';
import { appNow } from './clock.js';
import { chipWhen } from './bookNotes.js';
import { bringPassageBack, changePassage } from './passages.js';
import { boxesLabel } from './written.js';
import { isEpubPath, passageId, type TextMark } from '../vault/index.js';
import { comparePlaces, parsePlace, parseRange } from '../format/index.js';
import { goInText } from './epubLens.js';
import { goToMark, goToPassage, openNotes, passageWhen, pdfHashOf, setMark, useMarks, useTextMarks } from './book.js';
import { bookmarksOf, highlightsOf, passageMarksOf } from '../pdf/index.js';
import { usePlugins } from '../plugins/index.js';
import { setInspector } from './vault.js';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const words = (blocks: Block[]) => blocks.reduce((n, b) => (b.kind === 'card' ? n : n + b.text.split(/\s+/).filter(Boolean).length), 0);

/** An address as the row shows it: without its scheme and a leading `www.`. */
export const urlLabel = (url: string) => url.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '');

/** Open a clipped page's address in the browser; outside Tauri, in a new tab. */
export function openInBrowser(url: string): void {
  openUrl(url).catch(() => { window.open(url, '_blank', 'noopener'); });
}

/** The `url` row: the address as a link. */
function UrlLink({ url }: { url: string }) {
  return <button type="button" className="insp-link insp-url" title={url} onClick={() => openInBrowser(url)}>{urlLabel(url)}</button>;
}

function KV({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="kv">
      {rows.map(([k, v]) => (
        <span key={k} className="kvr"><dt>{k}</dt><dd>{v}</dd></span>
      ))}
    </dl>
  );
}

function Block({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="block">
      <h6>{title}</h6>
      {children}
    </div>
  );
}

interface NumFieldProps {
  className: string;
  value: number | undefined;
  /** What applies when the field is empty; shown as the placeholder. */
  fallback: number | string;
  min: number;
  max?: number;
  step: number;
  /** The text as a number in range, or null. */
  parse(t: string): number | null;
  /** A value that means the same as empty, so the field clears when it is typed. */
  none?: number;
  onCommit(n: number | null): void;
}

/**
 * A number field that commits on blur or ⏎, empty for none (the placeholder
 * says what applies then). Escape puts back what was there. Nothing is
 * written while typing.
 */
function NumField({ className, value, fallback, min, max, step, parse: parseNum, none, onCommit }: NumFieldProps) {
  const shown = value === undefined ? '' : String(value);
  const [text, setText] = useState(shown);
  useEffect(() => { setText(shown); }, [shown]);
  const commit = () => {
    const t = text.trim();
    const n = t === '' ? null : parseNum(t);
    if (t !== '' && n === null) { setText(shown); return; }
    if (n === null || n === none) { setText(''); if (value !== undefined) onCommit(null); return; }
    if (n !== value) onCommit(n);
  };
  return (
    <input
      className={className}
      type="number"
      inputMode={step === 1 ? 'numeric' : 'decimal'}
      min={min}
      max={max}
      step={step}
      placeholder={String(fallback)}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); }
        else if (e.key === 'Escape') { e.preventDefault(); setText(shown); e.currentTarget.blur(); }
      }}
    />
  );
}

/** A priority, 0–100. */
function PriField({ value, fallback, onCommit }: { value: number | undefined; fallback: number; onCommit(n: number | null): void }) {
  return <NumField className="pri-field" value={value} fallback={fallback} min={PRI_MIN} max={PRI_MAX} step={1} parse={parsePri} onCommit={onCommit} />;
}

/** The document's priority row: the field, written through `setField`; empty clears it. */
function docPriRow(path: string, m: ReturnType<typeof meta>): [string, ReactNode] {
  const write = (n: number | null) => currentVault()?.update(path, (d) => setField(d, 'pri', n)).catch(failed('priority'));
  // with no field, a `pri=` left on a read / write line is what the queue uses for that loop
  const fallback = m.read?.pri ?? m.write?.pri ?? PRI_DEFAULT;
  return ['priority', <PriField key={path} value={m.pri} fallback={fallback} onCommit={write} />];
}

/**
 * A topic's growth row: the `af` on its `read` / `write` line (empty means
 * the loop's default), and the next three intervals from where it stands
 * (a reading's from the time elapsed); on a source with reading left, its
 * cadence instead, since a pass lands there and does not grow. Written
 * through `setField`; the default, or nothing, takes `af` off the line.
 */
function growthRow(path: string, key: 'read' | 'write', s: ReadSchedule | WriteSchedule, now: Date, onCadence?: number): [string, ReactNode] {
  const def = key === 'read' ? READ_AF : WRITE_AF;
  const write = (n: number | null) => currentVault()?.update(path, (d) => {
    const m = meta(d);
    const cur = key === 'read' ? m.read : m.write;
    if (!cur) return;
    const { af: _, ...rest } = cur;
    setField(d, key, n === null ? rest : { ...rest, af: n });
  }).catch(failed('growth'));
  const preview = onCadence !== undefined ? `${cadenceWords(onCadence)} while reading` : nextIntervals(elapsedBase(s, now), s.af ?? def).map(fmtDays).join(', ');
  return ['growth', (
    <>
      <NumField className="af-field" value={s.af} fallback={def} min={AF_MIN} step={0.1} parse={parseAf} none={def} onCommit={write} />
      <span className="dim af-next">{preview}</span>
    </>
  )];
}

/** A whole number of days, one or more. */
const parseIvl = (t: string): number | null => { const n = Math.floor(Number(t)); return Number.isFinite(n) && n >= 1 ? n : null; };

/**
 * A reading's interval as a field (milestone 51): it writes `ivl` and
 * `due = today + ivl`, nothing else, so what is not understood yet can
 * come back in a hundred days. `write` is given the days.
 */
function ivlField(key: string, ivl: number | undefined, write: (n: number) => void): ReactNode {
  return <NumField key={key} className="pri-field ivl-field" value={ivl} fallback={ivl ?? 1} min={1} step={1} parse={parseIvl} onCommit={(n) => { if (n !== null) write(n); }} />;
}

/**
 * A day as a date field, empty for none. A day ahead is written as it is
 * picked; anything else (a year half typed is a day long past) waits for
 * blur or ⏎. Escape puts back what was there.
 */
export function DayField({ value, today, onCommit }: { value: string | undefined; today: string; onCommit(day: string | null): void }) {
  const shown = value ?? '';
  const [text, setText] = useState(shown);
  useEffect(() => { setText(shown); }, [shown]);
  const commit = (v: string) => { if (v !== shown) onCommit(v || null); };
  return (
    <input
      className="pri-field day-field"
      type="date"
      value={text}
      onChange={(e) => { setText(e.target.value); if (e.target.value > today) commit(e.target.value); }}
      onBlur={() => commit(text)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); }
        else if (e.key === 'Escape') { e.preventDefault(); setText(shown); }
      }}
    />
  );
}

/** A source's `finish by` row: the field, written through `setField`; empty clears it. */
function finishRow(path: string, m: ReturnType<typeof meta>, now: Date): [string, ReactNode] {
  const write = (day: string | null) => currentVault()?.update(path, (d) => setField(d, 'finish', day)).catch(failed('finish day'));
  return ['finish by', <DayField key={path} value={m.finish} today={dayOf(now)} onCommit={write} />];
}

/** The interval row of a document's `read` / `write` line: the field, written through `setField`. */
function ivlRow(path: string, key: 'read' | 'write', s: ReadSchedule | WriteSchedule, now: Date): [string, ReactNode] {
  const write = (n: number) => currentVault()?.update(path, (d) => {
    const m = meta(d);
    const cur = key === 'read' ? m.read : m.write;
    if (!cur) return;
    setField(d, key, { ...cur, ivl: n, due: addDays(dayOf(now), n) });
  }).catch(failed('interval'));
  return ['interval', ivlField(`${path}:${key}`, s.ivl, write)];
}

// ── options ──────────────────────────────────────────────────────

const OPTION_FIELD: Record<Exclude<OptionKey, 'leechAction' | 'sameDay'>, 'new-per-day' | 'reviews-per-day' | 'retention' | 'leech'> = {
  newPerDay: 'new-per-day', reviewsPerDay: 'reviews-per-day', retention: 'retention', leech: 'leech',
};

/**
 * The study options where they apply (`schedule/options.ts`): each one's
 * value, and where it comes from when it is not set here, dimmed (`from
 * quantum II`); nothing for a default. On a document each is a field that
 * writes its front-matter (empty takes it off, so the one above applies);
 * on a folder, which has no front-matter, they read only.
 */
export function OptionsBlock({ path }: { path: string }) {
  const docs = useApp((s) => s.docs);
  const root = useApp((s) => s.vault);
  const { opts, from } = optionsAt(path);
  const own = isDoc(path);
  const where = (k: OptionKey) => {
    const f = from[k];
    if (f === undefined) return null;
    if (own && f === path) return null;
    return <span className="dim opt-from" data-from={f}>from {titleOf(f, docs, root)}</span>;
  };
  const isOwn = (k: OptionKey) => own && from[k] === path;
  const write = (field: 'new-per-day' | 'reviews-per-day' | 'retention' | 'leech' | 'leech-action' | 'same-day', v: number | string | boolean | null) =>
    currentVault()?.update(path, (d) => setField(d, field as 'leech', v as number | null)).catch(failed('option'));
  const num = (k: Exclude<OptionKey, 'leechAction' | 'sameDay'>, label: string, min: number, max: number | undefined, step: number, parse: (t: string) => number | null, unit?: string): [string, ReactNode] => {
    const value = opts[k];
    const shown = value === null ? 'none' : String(value);
    if (!own) return [label, <span key={k} data-opt={k}>{shown}{unit && value !== null ? ` ${unit}` : ''} {where(k)}</span>];
    return [label, (
      <span key={k} className="opt-row" data-opt={k}>
        <NumField className="pri-field opt-field" value={isOwn(k) ? value ?? undefined : undefined} fallback={shown} min={min} {...(max !== undefined ? { max } : {})} step={step} parse={parse} onCommit={(n) => void write(OPTION_FIELD[k], n)} />
        {unit && <span className="dim">{unit}</span>} {where(k)}
      </span>
    )];
  };
  const rows: [string, ReactNode][] = [
    num('newPerDay', 'new a day', 0, 9999, 1, (t) => parseCount(t, 0)),
    num('reviewsPerDay', 'reviews a day', 1, 9999, 1, (t) => parseCount(t, 1)),
    num('retention', 'retention', RETENTION_MIN, RETENTION_MAX, 0.01, parseRetention),
    num('leech', 'leech at', 1, 9999, 1, (t) => parseCount(t, 1), 'lapses'),
  ];
  const action = opts.leechAction;
  return (
    <Block title="options">
      <KV rows={rows} />
      <div className="frozen-row" data-opt="leechAction">
        <span className="fr-state">a leech is {where('leechAction')}</span>
        {own ? (
          <div className="opt-action">
            {(['suspend', 'tag'] as const).map((a) => (
              <button key={a} type="button" data-active={action === a ? '1' : '0'} onClick={() => void write('leech-action', isOwn('leechAction') && action === a ? null : a)}>{a === 'suspend' ? 'suspended' : 'marked'}</button>
            ))}
          </div>
        ) : <span className="opt-val">{action === 'suspend' ? 'suspended' : 'marked'}</span>}
      </div>
      <div className="frozen-row" data-opt="sameDay" title="for a scheduler without dates (fsrs-7, a plugin's): whether a card reviewed today can be due again before tomorrow">
        <span className="fr-state">reviewed today, again {where('sameDay')}</span>
        {own ? (
          <div className="opt-action">
            {([true, false] as const).map((on) => (
              <button key={String(on)} type="button" data-active={opts.sameDay === on ? '1' : '0'} onClick={() => void write('same-day', isOwn('sameDay') && opts.sameDay === on ? null : on)}>{on ? 'today' : 'tomorrow'}</button>
            ))}
          </div>
        ) : <span className="opt-val">{opts.sameDay ? 'today' : 'tomorrow'}</span>}
      </div>
    </Block>
  );
}

// ── exams ────────────────────────────────────────────────────────

/** A document's own exam: its day, and once it has one its name. Written through `setField`; the day emptied takes it off. */
function ExamField({ path, exam, today }: { path: string; exam: { day: string; label?: string } | undefined; today: string }) {
  const label = exam?.label ?? '';
  const [name, setName] = useState(label);
  useEffect(() => { setName(label); }, [label]);
  const write = (to: { day: string; label?: string } | null) => currentVault()?.update(path, (d) => {
    // the one it stands for, as the file has it now: the next ahead
    const all = [...(meta(d).exams ?? [])].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
    const next = all.find((e) => e.day >= today);
    const kept = all.filter((e) => e !== next);
    const list = [...kept, ...(to ? [to] : [])].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
    setField(d, 'exam', list.length ? list : null);
  }).catch(failed('exam'));
  // a comma parts two exams on the line
  const rename = () => { const t = name.replace(/[,\s]+/g, ' ').trim(); if (exam && t !== label) void write(t ? { day: exam.day, label: t } : { day: exam.day }); else setName(label); };
  return (
    <span className="exam-field">
      <DayField value={exam?.day} today={today} onCommit={(day) => void write(day ? { day, ...(label ? { label } : {}) } : null)} />
      {exam && <input className="pri-field exam-name" dir="auto" value={name} placeholder="name" spellCheck={false} onChange={(e) => setName(e.target.value)} onBlur={rename} onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); }
        else if (e.key === 'Escape') { e.preventDefault(); setName(label); }
      }} />}
    </span>
  );
}

/**
 * The exams a document or folder is studied toward (`schedule/exams.ts`):
 * the next, its day and how far off, where it is set when not here, and
 * what is left before it under this node (cards not yet stable past it,
 * reading left); then the ones after it, a line each. Nothing when none is
 * ahead.
 */
export function ExamBlock({ path }: { path: string }) {
  const queue = useApp((s) => s.queue);
  const docs = useApp((s) => s.docs);
  const root = useApp((s) => s.vault);
  const tree = useApp((s) => s.tree);
  const order = useApp((s) => s.order);
  const files = useApp((s) => s.files);
  const now = appNow();
  const today = dayOf(now);
  const exams = examsAtPath(path).filter((e) => e.day >= today);
  const next = exams[0];
  // a document with cards sets its own here: the next of those it names, the others left as they are
  const field = isDoc(path) && hasCardsUnder(path) ? <ExamField key={path} path={path} exam={exams.find((e) => e.from === path)} today={today} /> : null;
  if (!next) return field && <Block title="exam"><KV rows={[['exam on', field]]} /></Block>;
  const own = isDoc(path) ? path : `${path}.md`;
  const where = next.from !== own ? <span className="dim exam-from" data-from={next.from}> from {titleOf(next.from, docs, root)}</span> : null;
  const rows: [string, ReactNode][] = [[examName(next), <span key="day" className="exam-day" data-day={next.day}>{examDay(next.day)}, {examWhen(next.day, now)}{where}</span>]];
  const active = activeExam(exams, now);
  if (active && examKey(active) === examKey(next)) {
    const under = new Set(docsUnder(tree, path, order, files));
    const k = examKey(next);
    const left = leftLines(examLeft(queue.filter((i) => i.exam && examKey(i.exam) === k), next, (p) => under.has(p), (p) => optionsAt(p).opts.retention));
    if (left.cards) rows.push(['cards', <span key="cards" className="exam-cards">{left.cards}</span>]);
    if (left.reading) rows.push(['reading', <span key="reading" className="exam-reading">{left.reading}</span>]);
  }
  if (field) rows.push(['exam on', field]);
  for (const e of exams.slice(1)) rows.push([examName(e), <span key={examKey(e)} className="dim">{examDay(e.day)}</span>]);
  return <Block title="exam"><div className="exam-block" data-exam={examKey(next)}><KV rows={rows} /></div></Block>;
}

/** Whether `path` (a document or a folder) has cards in it or under it: where options apply. */
function hasCardsUnder(path: string): boolean {
  const s = useApp.getState();
  return docsUnder(s.tree, path, s.order, s.files).some((p) => (s.docs[p]?.cards ?? 0) > 0);
}

/** The card as this render knew it: at its index, else by id. Not whatever slid into the index since. */
function cardAt(doc: Doc, index: number, card: Card): Card | undefined {
  const same = (b: Block) => b.kind === 'card' && (card.id !== undefined ? b.id === card.id : b.text === card.text);
  const at = doc.blocks[index];
  const b = at && same(at) ? at : card.id !== undefined ? doc.blocks.find(same) : undefined;
  return b?.kind === 'card' ? b : undefined;
}

/** Anything the scheduler wrote; a line carrying only `pri` is not a schedule. */
const hasSchedule = (s: CardSchedule | undefined): boolean => !!s && Object.keys(s).some((k) => k !== 'pri' && k !== 'time' && k !== 'tags' && k !== 'extra');

/** Cards of a document as a list, each with when it comes up. */
function CardList({ title, doc, now }: { title: string; doc: Doc; now: Date }) {
  const cards = doc.blocks.filter((b): b is Card => b.kind === 'card');
  if (!cards.length) return null;
  const at = (d: string | undefined): number => (d === undefined ? now.getTime() : new Date(d.length === 10 ? `${d}T00:00` : d).getTime());
  const due = (c: Card): string | undefined => {
    // a cloze: the soonest of its blanks still in the queue (one never graded is due now), else of all, as the deck's row has it (`deck.ts`)
    const groups = cardForm(c.text) === 'cloze' ? cardGroups(c.text) : [];
    if (groups.length) {
      const live = groups.filter((g) => !isSuspended(c, g));
      return (live.length ? live : groups).map((g) => scheduleOf(c, g)?.due).sort((x, y) => at(x) - at(y))[0];
    }
    const dues = cardForm(c.text) === 'bidir' ? [c.sched?.due, c.reverse?.due] : [c.sched?.due];
    return dues.some((d) => d === undefined) ? undefined : [...(dues as string[])].sort()[0];
  };
  return (
    <Block title={title}>
      <ul className="insp-cards">
        {cards.map((c, i) => {
          const d = due(c);
          const isDueNow = d === undefined || new Date(d.length === 10 ? `${d}T00:00` : d) <= now;
          return (
            <li key={c.id ?? i} data-due={isDueNow ? '1' : '0'}>
              <MathText className="cl-t" text={cardName(c.text)} dir="auto" />
              <span className="cl-due" data-st={dueTone(dueWhen(d, now))}>{dueWhen(d, now)}</span>
            </li>
          );
        })}
      </ul>
    </Block>
  );
}

// ── the card editor ──────────────────────────────────────────────

/** True when the format reads `text` as one card. */
function readsAsCard(text: string): boolean {
  const { doc } = parse(text);
  return doc.blocks.length === 1 && doc.blocks[0]?.kind === 'card' && cardForm(text) !== null;
}

/** The card's text, written back a little after each change when it still reads as a card. */
function CardEditor({ path, index, card }: { path: string; index: number; card: Card }) {
  const [text, setText] = useState(card.text);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ok = readsAsCard(text);

  // the file changed under the editor (a grade, an edit elsewhere): follow it unless mid-edit
  useEffect(() => { if (!timer.current) setText(card.text); }, [card.text]);

  const write = (next: string) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      if (!readsAsCard(next)) return;
      currentVault()?.update(path, (doc) => {
        const b = cardAt(doc, index, card);
        if (b && b.text !== next) b.text = next;
      }).catch(failed('edit'));
    }, 400);
  };

  return (
    <div className="card-editor">
      <textarea
        className="ce-field ce-area"
        dir="auto"
        value={text}
        spellCheck
        onChange={(e) => { setText(e.target.value); write(e.target.value); }}
        onBlur={() => { if (timer.current) { clearTimeout(timer.current); timer.current = null; write(text); } }}
      />
      <div className="ce-note" data-ok={ok ? '1' : '0'}>{ok ? formLabel(text) : 'not a card'}</div>
    </div>
  );
}

// ── per kind ─────────────────────────────────────────────────────

/**
 * The page's headings (levels 1 to 3, the list the rail's outline shows),
 * a click bringing one into view, opening any fold it is in. Not drawn
 * while the page's tab rail is shown, which lists them under the tab.
 */
function Outline({ id, doc }: { id: string; doc: Doc }) {
  const docs = useApp((s) => s.docs);
  const railFolded = useApp((s) => s.railFolded);
  const folds = useApp((s) => s.folds[id]);
  const nb = notebookOf(id, docs);
  if (nb !== null && !railFolded[nb]) return null;
  const heads = outline(doc.blocks);
  const folded = foldedHeadings(doc.blocks, folds);
  if (!heads.length) return null;
  const top = Math.min(...heads.map((h) => h.level));
  return (
    <Block title="outline">
      <ul className="insp-outline">
        {heads.map((h) => (
          <li key={h.index} data-heading={h.index} data-level={h.level} data-folded={folded.has(h.index) ? '1' : undefined} style={{ paddingInlineStart: (h.level - top) * 12 }} title={plainMath(h.text)} onClick={() => goToHeading(id, h.index)}>
            <MathText className="io-t" dir="auto" text={h.text} title={false} />
            {folded.has(h.index) && <span className="fold-mark" aria-label="folded">…</span>}
          </li>
        ))}
      </ul>
    </Block>
  );
}

function Gone({ kind }: { kind: string }) {
  return <Block title={kind}><p className="insp-line">no longer in the collection</p></Block>;
}

function FolderInspector({ id }: { id: string }) {
  const tree = useApp((s) => s.tree);
  const docs = useApp((s) => s.docs);
  const found = childrenAt(tree, id);
  if (!found) return <Gone kind="folder" />;
  const children: TreeNode[] = found;
  // what is under it, all the way down: the cards and what is due among them
  const under = children.reduce((c, n) => { const k = countsUnder(n, docs); return { cards: c.cards + k.cards, due: c.due + k.due }; }, { cards: 0, due: 0 });
  const rows: [string, ReactNode][] = [['items', children.length]];
  if (under.cards) rows.push(['cards', under.cards]);
  if (under.due) rows.push(['due', under.due]);
  return <><Block title="folder"><KV rows={rows} /></Block><ExamBlock path={id} />{under.cards > 0 && <OptionsBlock path={id} />}</>;
}

/** The `children` line of a document that has any: how many, a click opening them as a folder lens. */
function childrenRow(id: string, tree: TreeNode[]): [string, ReactNode][] {
  const node = findNode(tree, id);
  const n = node?.kind === 'doc' ? node.children?.length ?? 0 : 0;
  if (!n) return [];
  return [['children', <button key="children" type="button" className="insp-link" onClick={() => openNode(childDirOf(id))}>{plural(n, 'item')}</button>]];
}

function toggleField(path: string, key: 'frozen', value: boolean) {
  currentVault()?.update(path, (doc) => setField(doc, key, value)).catch(failed('option'));
}

function DocInspector({ id, info, doc, now }: { id: string; info: DocInfo; doc: Doc; now: Date }) {
  const docs = useApp((s) => s.docs);
  const tree = useApp((s) => s.tree);
  const m = meta(doc);
  const cards = doc.blocks.filter((b) => b.kind === 'card').length;
  const cardsRow: [string, ReactNode] = ['cards', info.due ? `${cards}, ${info.due} due` : cards];

  if (info.type === 'deck') {
    const setDefault = (form: CardForm) => currentVault()?.update(id, (d) => setField(d, 'default-card', form)).catch(failed('default card'));
    return (
      <>
        <Block title="deck">
          <KV rows={[['cards', cards], ['due', info.due], docPriRow(id, m), ...childrenRow(id, tree)]} />
          <div className="frozen-row">
            <span className="fr-state">new cards</span>
            <div className="deck-default">
              {(Object.keys(FORM_LABEL) as CardForm[]).map((f) => (
                <button key={f} type="button" data-form={f} data-active={(m.defaultCard ?? 'cloze') === f ? '1' : '0'} onClick={() => void setDefault(f)}>{FORM_LABEL[f]}</button>
              ))}
            </div>
          </div>
        </Block>
        <ExamBlock path={id} />
        <OptionsBlock path={id} />
      </>
    );
  }

  if (info.type === 'draft') {
    const w = m.write;
    const state = !w ? 'not enrolled' : w.done ? 'done' : w.reps ? `pass ${w.reps + 1}` : 'first pass';
    const toggle = () => { if (w) currentVault()?.update(id, (d) => { advanceWrite(d, w.done ? 'on' : 'done', appNow()); }).catch(failed('done')); };
    return (
      <>
        <Block title="draft">
          <KV rows={[['length', plural(words(doc.blocks), 'word')], ...(cards ? [cardsRow] : []), docPriRow(id, m), ...childrenRow(id, tree)]} />
          {w && (
            <div className="frozen-row">
              <span className="fr-state">{state}</span>
              <button type="button" className="fr-toggle" onClick={toggle}>{w.done ? 'reopen' : 'done'}</button>
            </div>
          )}
        </Block>
        {w && (
          <Block title="spaced composition">
            <KV rows={[['passes', w.reps ?? 0], ivlRow(id, 'write', w, now), growthRow(id, 'write', w, now), [w.done ? 'state' : 'due', w.done ? 'done' : dueLabel(w.due, now)]]} />
          </Block>
        )}
        <Outline id={id} doc={doc} />
        <CardList title="cards" doc={doc} now={now} />
      </>
    );
  }

  // a note, a source, or an extract
  const parent = info.type === 'extract' ? `${dirOf(id)}.md` : null;
  const node = findNode(tree, id);
  const extracts = (node?.kind === 'doc' ? node.children ?? [] : []).filter((c) => c.kind === 'doc' && docs[c.path]?.type === 'extract');
  const rows: [string, ReactNode][] = [];
  if (parent && docs[parent]) rows.push(['of', titleOf(parent, docs, null)]);
  // a PDF on its own (milestone 70): its pages are itself; the note attached to it, when one is
  const alone = isAlonePath(id);
  // a written notebook (milestone 82): its pages are its own sheets; its paper, how many, and the notes attached to it as a PDF's are
  const written = info.written;
  if (written) rows.push(['paper', written.paper], ['pages', String(written.sheets.length)]);
  else if (info.pdf && !alone) rows.push(['pages', <span className="mono">{baseOf(info.pdf)}{info.pages ? (info.pages.first === info.pages.last ? `, p. ${info.pages.first}` : `, pp. ${info.pages.first}–${info.pages.last}`) : ''}</span>]);
  if ((alone || written) && info.note) rows.push(['notes', (info.notes ?? [info.note]).map((n) => titleOf(n, docs, null)).join(', ')]);
  // a note attached to a PDF on its own: the PDF it is the notes of
  if (info.of) rows.push(['notes on', titleOf(info.of, docs, null)]);
  if (m.imported) rows.push(['imported', m.imported]);
  if (m.url) rows.push(['url', <UrlLink key="url" url={m.url} />]);
  if (m.author) rows.push(['author', m.author]);
  if (m.published) rows.push(['published', m.published.slice(0, 10)]);
  if (!alone && !written) rows.push(['length', plural(words(doc.blocks), 'word')]);
  if (cards) rows.push(cardsRow);
  if (m.read && info.type === 'note') rows.push(['revisit', `${m.read.reps ? `pass ${m.read.reps + 1}` : 'first pass'}, ${dueLabel(m.read.due, now)}`]);
  else if (m.read && info.pdf) rows.push(['reading', `${m.read.pos ? `to p. ${m.read.pos}${m.read.y !== undefined && m.read.y < 1 ? `, ${Math.round(m.read.y * 100)}% down` : ''}` : 'not started'}, ${dueLabel(m.read.due, now)}`]);
  else if (isEpubPath(id)) { if (m.read || m.place) rows.push(['reading', [m.place?.pct === 100 ? 'to the end' : m.place?.pct ? `${m.place.pct}%` : 'not started', ...(m.read ? [dueLabel(m.read.due, now)] : [])].join(', ')]); }
  else if (m.read) rows.push(['reading', `${m.read.pos ?? 0} of ${doc.blocks.filter((b) => b.kind !== 'card').length}, ${dueLabel(m.read.due, now)}`]);
  if (m.read) rows.push(ivlRow(id, 'read', m.read, now));
  if (m.read && finishes(m)) rows.push(finishRow(id, m, now));
  rows.push(docPriRow(id, m));
  // a source with reading left comes back on its cadence; the rest grow
  if (m.read) rows.push(growthRow(id, 'read', m.read, now, readingLeft(m, extentOf(m, doc.blocks).pos, extentOf(m, doc.blocks).total) ? cadence(readPri(m)) : undefined));
  rows.push(...childrenRow(id, tree));
  return (
    <>
      <Block title={written ? 'written notes' : info.type}>
        <KV rows={rows} />
        {!info.pdf && !alone && (
          <div className="frozen-row">
            <span className="fr-state">{info.frozen ? 'frozen' : 'editable'}</span>
            <button type="button" className="fr-toggle" data-frozen={info.frozen ? '1' : '0'} onClick={() => toggleField(id, 'frozen', !info.frozen)}>{info.frozen ? 'thaw' : 'freeze'}</button>
          </div>
        )}
      </Block>
      {parent && docs[parent] && !docs[parent].pdf && (
        <Block title="extract">
          <div className="frozen-row">
            <span className="fr-state">an extract document, from before sections</span>
            <button type="button" className="fr-toggle" data-act="absorb" onClick={() => void absorbExtractNode(id).then((made) => { useApp.setState({ reveal: { path: made.note, index: made.index, heading: made.text } }); openNode(made.note); }).catch(failed('into the note'))}>into the note</button>
          </div>
        </Block>
      )}
      {info.pdf && notesOf(id, docs).map((n) => (n === id ? <PassagesBlock key={n} id={id} note={id} doc={doc} now={now} /> : <WithDoc key={n} id={n} render={(nd) => <PassagesBlock id={id} note={n} doc={nd} now={now} />} />))}
      {info.pdf && <BookMarksBlock id={id} />}
      {isEpubPath(id) && <TextMarksBlock id={id} />}
      <ExamBlock path={id} />
      {(cards > 0 || hasCardsUnder(id)) && <OptionsBlock path={id} />}
      {!info.pdf && !alone && <Outline id={id} doc={doc} />}
      {extracts.length > 0 && (
        <Block title="extracts">
          <ul className="insp-cards">
            {extracts.map((ex) => {
              const r = docs[ex.path]?.read;
              const due = r ? (!r.due || new Date(r.due.length === 10 ? `${r.due}T00:00` : r.due) <= now) : false;
              return (
                <li key={ex.path} data-due={due ? '1' : '0'}>
                  <MathText className="cl-t" dir="auto" text={titleOf(ex.path, docs, null)} />
                  <span className="cl-due" data-st={r ? dueTone(dueWhen(r.due, now)) : undefined}>{r ? dueWhen(r.due, now) : ''}</span>
                </li>
              );
            })}
          </ul>
        </Block>
      )}
      <CardList title="cards" doc={doc} now={now} />
    </>
  );
}

// ── a book's passages ───────────────────────────────────────────

/**
 * A document with pages whose note was written before milestone 81: its
 * boxed sections (sections of its note tied to boxes on its pages), in
 * book order, each with its pages and when it is next; a
 * click opens the note beside the pages, puts the caret at its heading, and
 * the pages follow. `note` is the note's path, `doc` its text.
 */
function PassagesBlock({ id, note, doc, now }: { id: string; note: string; doc: Doc; now: Date }) {
  const caret = useApp((s) => s.caretHeading);
  const list = passagesOf(doc.blocks);
  // only a note written before milestone 81 has any: a passage is kept with the PDF now (`BookMarksBlock`)
  if (list.length === 0) return null;
  return (
    <Block title="sections in the notes">
      {list.length === 0 ? (
        <p className="insp-line">none yet: drag a box on a page, then e</p>
      ) : (
        <ul className="insp-cards insp-passages">
          {list.map((p) => {
            const read = p.heading.read!;
            const when = chipWhen(read, now);
            const cur = caret?.path === note && caret.text === p.heading.text;
            return (
              <li key={`${p.index}:${p.heading.text}`} data-due={when === 'due today' ? '1' : '0'} data-cur={cur ? '1' : '0'} data-dismissed={when === 'dismissed' ? '1' : '0'} onClick={() => { useApp.setState({ reveal: { path: note, index: p.index, heading: p.heading.text } }); void openNotes(id, note).catch(failed('open the notes')); }}>
                <MathText className="cl-t" dir="auto" text={p.heading.text} />
                <span className="cl-due" data-st={dueTone(when)} title={pagesLabel(p.boxes)}>{when === 'due today' ? 'today' : when.replace(/^back /, '')}</span>
              </li>
            );
          })}
        </ul>
      )}
    </Block>
  );
}

// ── what is left on a book's pages ──────────────────────────────

/** How many of a book's highlights the inspector lists; the palette has them all. */
const HIGHLIGHTS_SHOWN = 5;

/**
 * A book's bookmarks and its highlights (milestone 77), kept by the PDF's
 * hash: a press goes to one, as a jump with the way back; a bookmark's ×
 * removes it, with the notice's undo. Nothing is drawn for a book with
 * neither.
 */
function BookMarksBlock({ id }: { id: string }) {
  const hash = pdfHashOf(id);
  const marks = useMarks(hash);
  const info = useApp((s) => s.docs[id]);
  if (hash === null) return null;
  const bookmarks = bookmarksOf(marks);
  const highlights = highlightsOf(marks);
  const passages = passageMarksOf(marks);
  const now = appNow();
  return (
    <>
      {passages.length > 0 && (
        <Block title="passages">
          <ul className="insp-cards insp-marks insp-passages" data-marks="passages">
            {passages.map(([key, m]) => {
              const when = passageWhen(m, now);
              const label = boxesLabel(info, parseBoxes(m.boxes) ?? []);
              return (
                <li key={key} data-mark={key} data-due={when === 'due today' ? '1' : '0'} data-dismissed={when === 'dismissed' ? '1' : '0'} onClick={() => goToPassage(hash, m, id)}>
                  <span className="cl-t" dir="auto">{label}</span>
                  <span className="cl-due" data-st={dueTone(when)}>{when === 'due today' ? 'today' : when.replace(/^back /, '')}</span>
                  <button type="button" className="cl-x" aria-label={`remove the passage on ${label}`} title="remove" onClick={(e) => { e.stopPropagation(); void setMark(hash, key, null).catch(failed('remove')); notify(`§ ${label} removed`, null, () => setMark(hash, key, m)); }}>×</button>
                </li>
              );
            })}
          </ul>
        </Block>
      )}
      {bookmarks.length > 0 && (
        <Block title="bookmarks">
          <ul className="insp-cards insp-marks" data-marks="bookmarks">
            {bookmarks.map(([key, m]) => (
              <li key={key} data-mark={key} onClick={() => goToMark(hash, m, id)}>
                <span className="cl-t" dir="auto">{m.name}</span>
                <span className="cl-due">p. {m.page}</span>
                <button type="button" className="cl-x" aria-label={`remove the bookmark ${m.name}`} title="remove" onClick={(e) => { e.stopPropagation(); void setMark(hash, key, null).catch(failed('remove')); notify(`bookmark ${m.name} removed`, null, () => setMark(hash, key, m)); }}>×</button>
              </li>
            ))}
          </ul>
        </Block>
      )}
      {highlights.length > 0 && (
        <Block title="highlights">
          <ul className="insp-cards insp-marks" data-marks="highlights">
            {highlights.slice(0, HIGHLIGHTS_SHOWN).map(([key, m]) => (
              <li key={key} data-mark={key} data-ink={m.ink} onClick={() => goToMark(hash, m, id)}>
                <span className="cl-t" dir="auto">{m.text || `p. ${m.page}`}</span>
                <span className="cl-due">p. {m.page}</span>
              </li>
            ))}
          </ul>
          {highlights.length > HIGHLIGHTS_SHOWN && <p className="insp-line">and {highlights.length - HIGHLIGHTS_SHOWN} more: highlights in ⌘K</p>}
        </Block>
      )}
    </>
  );
}

/** A book in EPUB's passages, bookmarks and highlights, in the order of the book: each pressed goes there. */
function TextMarksBlock({ id }: { id: string }) {
  const hash = pdfHashOf(id);
  const marks = useTextMarks(hash);
  if (hash === null) return null;
  const now = appNow();
  const all = Object.entries(marks).map(([key, m]) => ({ key, m, from: m.kind === 'bookmark' ? parsePlace(m.place)! : parseRange(m.range)!.from })).sort((a, b) => comparePlaces(a.from, b.from));
  const go = (m: TextMark) => { const at = m.kind === 'bookmark' ? parsePlace(m.place)! : null; goInText(id, at ? { from: at, to: at } : parseRange((m as { range: string }).range)!); };
  return (
    <>
      {([['passage', 'passages'], ['bookmark', 'bookmarks'], ['highlight', 'highlights']] as const).map(([kind, title]) => {
        const list = all.filter((x) => x.m.kind === kind);
        if (!list.length) return null;
        const shown = kind === 'highlight' ? list.slice(0, HIGHLIGHTS_SHOWN) : list;
        return (
          <Block key={kind} title={title}>
            <ul className="insp-cards insp-marks insp-words" data-marks={title}>
              {shown.map(({ key, m }) => {
                const when = m.kind === 'passage' ? passageWhen(m, now) : null;
                const label = m.kind === 'bookmark' ? m.name : m.text;
                return (
                  <li key={key} data-mark={key} data-due={when === 'due today' ? '1' : '0'} data-dismissed={when === 'dismissed' ? '1' : '0'} onClick={() => go(m)}>
                    <MathText className="cl-t" dir="auto" text={label} title={false} />
                    {when !== null && <span className="cl-due" data-st={dueTone(when)}>{when === 'due today' ? 'today' : when.replace(/^back /, '')}</span>}
                    <button type="button" className="cl-x" aria-label={`remove the ${kind}`} title="remove" onClick={(e) => { e.stopPropagation(); void setMark(hash, key, null).catch(failed('remove')); notify(`${kind} removed`, null, () => setMark(hash, key, m)); }}>×</button>
                  </li>
                );
              })}
            </ul>
            {shown.length < list.length && <p className="insp-line">and {list.length - shown.length} more</p>}
          </Block>
        );
      })}
    </>
  );
}

// ── a section that comes back ───────────────────────────────────

/**
 * The section under the caret (FORMAT.md §6.5): its heading, where it
 * stands and when it is next, its priority (its own line's, else the
 * document's), and the one thing to do: come back, dismiss, or bring back.
 */
export function SectionBlock({ path, doc, at, now }: { path: string; doc: Doc; at: CaretHeading; now: Date }) {
  const found = headingOf(doc, at);
  if (!found) return null;
  const { index, heading } = found;
  const read = heading.read;
  const status = statusOf(read);
  const here: CaretHeading = { path, nth: at.nth, text: heading.text };
  const rows: [string, ReactNode][] = [['section', <MathText key="h" className="sec-h" dir="auto" text={heading.text} />]];
  // a passage marked in a text source says where it came from (milestone 50): a plain `from:` line under the heading
  const first = doc.blocks[index + 1];
  const from = first?.kind === 'paragraph' && /^from: \S/.test(first.text) ? first.text.slice(6) : null;
  if (from !== null) rows.push(['from', <MathText key="from" className="sec-from" dir="auto" text={from} />]);
  if (read) {
    const st = sectionState(doc.blocks, index);
    const words = standsWords({ ...st, reps: read.reps ?? 0, ...(read.made ? { made: read.made } : {}), ...(read.boxes !== undefined ? { boxes: read.boxes } : {}) }, now, status === 'dismissed');
    rows.push(['stands', <span key="st" className="sec-stands">{words}</span>]);
    rows.push(['next', <span key="nx" className="mono sec-next">{status === 'dismissed' ? 'never: dismissed' : dueWhen(read.due, now)}</span>]);
    if (status === 'on') {
      const setIvl = (n: number) => void writeDoc(path, (d) => {
        const h = headingOf(d, here)?.heading;
        if (!h?.read) return;
        h.read.ivl = n;
        h.read.due = addDays(dayOf(now), n);
      }).catch(failed('interval'));
      rows.push(['interval', ivlField(`${path}:${heading.text}:ivl`, read.ivl, setIvl)]);
    }
    const setPri = (n: number | null) => void writeDoc(path, (d) => {
      const h = headingOf(d, here)?.heading;
      if (!h?.read) return;
      if (n === null) delete h.read.pri;
      else h.read.pri = n;
    }).catch(failed('priority'));
    rows.push(['priority', <PriField key={`${path}:${heading.text}`} value={read.pri} fallback={docPri(meta(doc))} onCommit={setPri} />]);
  }
  const act = sectionActions(status, here, read)[0]!;
  const mv = moveAction(here);
  return (
    <Block title="section">
      <div className="sec-block" data-status={status}>
        <KV rows={rows} />
        <div className="frozen-row">
          <span className="fr-state">{status === 'none' ? 'not coming back' : status === 'on' ? 'comes back until dismissed' : 'dismissed; its notes and cards stay'}</span>
          <button type="button" className="fr-toggle" data-act={act.act} onClick={() => act.run?.()}>{act.label}</button>
          {meta(doc).type === 'note' && <button type="button" className="fr-toggle" data-act={mv.act} onClick={() => mv.run?.()}>{mv.label}</button>}
        </div>
      </div>
    </Block>
  );
}

/**
 * A passage kept with a PDF (FORMAT.md §6.5), on show in a session: its
 * pages, when it is next, its interval and priority (its own, else the
 * document's), and the one thing to do: dismiss, or bring back.
 */
function KeptPassageBlock({ path, hash, boxes, now }: { path: string; hash: string; boxes: string; now: Date }) {
  const marks = useMarks(hash);
  const pri = useApp((s) => s.docs[path]?.pri);
  const info = useApp((s) => s.docs[path]);
  const m = marks[passageId(boxes)];
  if (m?.kind !== 'passage') return null;
  const on = m.due !== undefined;
  const label = boxesLabel(info, parseBoxes(m.boxes) ?? []);
  const change = (f: (x: SectionSchedule) => SectionSchedule) => void changePassage(hash, boxes, f).catch(failed('passage'));
  const rows: [string, ReactNode][] = [['passage', <span key="h" className="sec-h">{label}</span>]];
  if (m.made) rows.push(['boxed', shortDay(m.made)]);
  rows.push(['next', <span key="nx" className="mono sec-next">{on ? dueWhen(m.due, now) : 'never: dismissed'}</span>]);
  if (on) rows.push(['interval', ivlField(`${hash}:${boxes}:ivl`, m.ivl, (n) => change((x) => ({ ...x, ivl: n, due: addDays(dayOf(now), n) })))]);
  rows.push(['priority', <PriField key={`${hash}:${boxes}`} value={m.pri} fallback={pri ?? PRI_DEFAULT} onCommit={(n) => change((x) => { const { pri: _p, ...rest } = x; return n === null ? rest : { ...rest, pri: n }; })} />]);
  return (
    <Block title="passage">
      <div className="sec-block" data-status={on ? 'on' : 'dismissed'}>
        <KV rows={rows} />
        <div className="frozen-row">
          <span className="fr-state">{on ? 'comes back until dismissed' : 'dismissed'}</span>
          {on
            ? <button type="button" className="fr-toggle" data-act="dismiss" onClick={() => change((x) => { const { due: _d, ivl: _i, reps: _r, af: _a, ...rest } = x; return rest; })}>dismiss</button>
            : <button type="button" className="fr-toggle" data-act="bring-back" onClick={() => void bringPassageBack(path, hash, boxes).catch(failed('bring back'))}>bring back</button>}
        </div>
      </div>
    </Block>
  );
}

/** A card's block: its form, where it is, its schedule, and the editor. */
/** One schedule's numbers, or one quiet word. */
function SchedKV({ sched, none, now }: { sched: CardSchedule | undefined; none: string; now: Date }) {
  if (!sched) return <p className="insp-line">{none}</p>;
  return (
    <KV rows={[
      ['reviews', sched.reps ?? 0],
      ['lapses', sched.lapses ?? 0],
      ['stability', sched.stability !== undefined ? `${sched.stability.toFixed(2)} d` : ''],
      ['difficulty', sched.difficulty !== undefined ? sched.difficulty.toFixed(2) : ''],
      ['due', <>{dueLabel(sched.due, now)} {sched.due && <span className="dim">{sched.due.slice(0, 10)}</span>}</>],
      ['last', sched.last ? sched.last.slice(0, 10) : 'never'],
    ]} />
  );
}

function CardBlock({ path, index, doc, group, dir, now }: { path: string; index: number; doc: Doc; group: CardItem['group'] | undefined; dir?: CardItem['dir']; now: Date }) {
  const docs = useApp((s) => s.docs);
  const b = doc.blocks[index];
  if (b?.kind !== 'card') return null;
  const own = group && 'n' in group && b.blanks?.[group.n] ? b.blanks[group.n] : b.sched;
  const sched = hasSchedule(own) ? own : undefined;
  // both ways: each direction's own schedule, the one this item asks first
  const both = cardForm(b.text) === 'bidir';
  const reverse = hasSchedule(b.reverse) ? b.reverse : undefined;
  // a cloze card may carry only per-blank schedules; it is scheduled all the same
  const scheduled = hasSchedule(b.sched) || b.blanks !== undefined || (both && reverse !== undefined);
  // in a document with pages, the card's page is named with the document
  const page = docs[path]?.pdf ? pageOfBlock(doc, index) : null;
  const rows: [string, ReactNode][] = [['type', formLabel(b.text)], ['in', page === null ? titleOf(path, docs, null) : `${titleOf(path, docs, null)}, p. ${page}`]];
  if (docs[path]?.frozen) rows.push(['text', 'frozen']);
  // the card's own priority, on its bare line; empty means the document's
  const setPri = (n: number | null) => currentVault()?.update(path, (d) => {
    const c = cardAt(d, index, b);
    if (!c) return;
    if (n !== null) c.sched = { ...c.sched, pri: n };
    else if (c.sched) { delete c.sched.pri; if (!Object.keys(c.sched).length) delete c.sched; }
  }).catch(failed('priority'));
  rows.push(['priority', <PriField key={`${path}:${b.id ?? index}`} value={b.sched?.pri} fallback={docPri(meta(doc))} onCommit={setPri} />]);
  // the card's own time to answer in, seconds, on its bare line; empty, none (FORMAT.md §6.2)
  const setTime = (n: number | null) => currentVault()?.update(path, (d) => {
    const c = cardAt(d, index, b);
    if (!c) return;
    if (n !== null) c.sched = { ...c.sched, time: n };
    else if (c.sched) { delete c.sched.time; if (!Object.keys(c.sched).length) delete c.sched; }
  }).catch(failed('time limit'));
  rows.push(['time limit', <NumField key={`time:${path}:${b.id ?? index}`} className="pri-field time-field" value={b.sched?.time} fallback="none" min={1} max={600} step={1} parse={parseTime} onCommit={setTime} />]);
  // the same fact elsewhere: the card it is linked to, else the likeliest other card (same.ts)
  const linked = b.sched?.link !== undefined ? linkedTo(b.sched.link) : undefined;
  const alike = linked ? [] : pairsOf(path, index);
  const goTo = (c: { path: string; block: number; id?: string }) => () => openCard(c.path, c.block, c.id);
  // the other card as card names are drawn elsewhere (its front, formulas set), and where it lives
  const other = (c: { path: string; block: number; id?: string; text: string }, act: string, more = 0) => (
    <button type="button" className="insp-link insp-other" data-act={act} onClick={goTo(c)}>
      <MathText className="io-card" dir="auto" text={cardName(c.text)} />
      <span className="io-where" dir="auto">{titleOf(c.path, docs, null)}</span>
      {more > 0 && <span className="io-more">and {more} more</span>}
    </button>
  );
  if (linked) {
    const me = currentCards().find((c) => c.path === path && c.block === index);
    const unlink = () => { if (me) unlinkCards(me, linked).catch(failed('unlink')); };
    rows.push(['linked to', (
      <span key="linked" className="insp-same">
        {other(linked, 'linked')}
        {me && <button type="button" className="insp-link insp-unlink" data-act="unlink" onClick={unlink}>unlink</button>}
      </span>
    )]);
  } else if (alike.length) {
    rows.push(['also in', <span key="alike" className="insp-same">{other(alike[0]!.other, 'alike', alike.length - 1)}</span>]);
  }
  // the schedule forgotten can be had back from the notice: the document as it was
  const reset = () => {
    const vault = currentVault();
    if (!vault) return;
    void vault.read(path).then(({ doc: was }) => {
      const before = structuredClone(was);
      return resetCard(path, index, b.id, b.text, true).then(() => notify('card reset', null, () => restore(vault, [{ path, doc: before }])));
    }).catch(failed('reset'));
  };
  // out of the queue: the card, or the line on show; the deck's suspend, its notice's undo
  const off = cardSuspended(b, group, dir);
  const suspend = () => { bulkCards([cardRef(path, index, b)], { kind: off ? 'unsuspend' : 'suspend' }).catch(failed(off ? 'unsuspend' : 'suspend')); };
  return (
    <>
      <Block title="card">
        <KV rows={rows} />
        <CardEditor key={`${path}:${index}`} path={path} index={index} card={b} />
      </Block>
      {(both ? (dir === 'r' ? ['r', 'f'] as const : ['f', 'r'] as const) : [null]).map((d, k, all) => (
        <Block key={d ?? 'one'} title={d === null ? 'schedule' : d === 'f' ? 'front to back' : 'back to front'}>
          {d === null
            ? <SchedKV sched={sched} none={scheduled ? 'per cloze' : 'new'} now={now} />
            : <SchedKV sched={d === 'f' ? sched : reverse} none={d === 'r' && b.reverse?.suspended ? 'new, suspended' : 'new'} now={now} />}
          {k === all.length - 1 && (
            <div className="frozen-row">
              <span className="fr-state">{off ? 'suspended' : scheduled ? 'scheduled' : 'not scheduled'}</span>
              {scheduled && <button type="button" className="fr-toggle" data-act="reset" onClick={reset}>reset</button>}
              <button type="button" className="fr-toggle" data-act={off ? 'unsuspend' : 'suspend'} onClick={suspend}>{off ? 'unsuspend' : 'suspend'}</button>
            </div>
          )}
        </Block>
      ))}
    </>
  );
}

/** The index of a session item's card in the document now. */
function cardIndex(doc: Doc, item: CardItem): number {
  const at = doc.blocks[item.block];
  if (at?.kind === 'card' && (item.id !== undefined ? at.id === item.id : at.text === item.text)) return item.block;
  return item.id === undefined ? -1 : doc.blocks.findIndex((b) => b.kind === 'card' && b.id === item.id);
}

function WithDoc({ id, render }: { id: string; render(doc: Doc, info: DocInfo): ReactNode }) {
  const loaded = useDoc(id);
  const info = useApp((s) => s.docs[id]);
  if (!loaded || !info) return <Gone kind={info?.type ?? 'document'} />;
  return <>{render(loaded.doc, info)}</>;
}

export function Inspector() {
  const panes = useApp((s) => s.panes);
  const docs = useApp((s) => s.docs);
  const queue = useApp((s) => s.queue);
  const session = useApp((s) => s.session);
  const sessionEl = useApp((s) => s.sessionEl);
  const selected = useApp((s) => s.selectedCard);
  const caret = useApp((s) => s.caretHeading);
  const intakeDir = useApp((s) => s.intakeDir);
  const root = useApp((s) => s.vault);
  const now = appNow();
  const id = activeTab(panes)?.id;

  let body: ReactNode;
  if (id === undefined) body = null;
  else if (id === INTAKE) body = <Block title="intake"><KV rows={[['into', titleOf(intakeDir, docs, root)]]} /></Block>;
  else if (id === SHELF) body = <ShelfBook />;
  else if (queueScope(id)) {
    // the sidebar has each query's count; here, what is due now in this one, by course
    const scope = queueScope(id)!;
    const name = (g: string) => titleOf(g, docs, root);
    const rows = breakdown(dueItems(queue.filter((i) => inScope(i, scope, now)), now), docs, name);
    body = rows.length ? (
      <Block title="due now">
        <ul className="insp-cards insp-groups">
          {rows.map(([g, n]) => <li key={g} data-path={g}><span className="cl-t" dir="auto">{name(g)}</span><span className="cl-due">{n}</span></li>)}
        </ul>
      </Block>
    ) : null;
  } else if (id === SESSION) {
    const cur = sessionEl?.item;
    if (!cur) body = <Block title="session"><p className="insp-line">{plural(session?.items.length ?? 0, 'item')}</p></Block>;
    else if (cur.kind === 'card') {
      body = <WithDoc id={cur.path} render={(doc) => { const i = cardIndex(doc, cur); return i < 0 ? <Gone kind="card" /> : <CardBlock path={cur.path} index={i} doc={doc} group={cur.group} {...(cur.dir ? { dir: cur.dir } : {})} now={now} />; }} />;
    } else {
      // a section's part: the heading the caret is under on its page, else the section on show
      // a passage is in no document: its own part, from its PDF's marks
      const kept = cur.kind === 'section' ? cur.passage : undefined;
      const at: CaretHeading | null = kept ? null : caret?.path === cur.path ? caret : cur.kind === 'section' ? { path: cur.path, nth: -1, text: cur.heading } : null;
      body = <WithDoc id={cur.path} render={(doc, info) => <>{kept && <KeptPassageBlock path={cur.path} hash={kept.hash} boxes={kept.boxes} now={now} />}{at && <SectionBlock path={cur.path} doc={doc} at={at} now={now} />}<DocInspector id={cur.path} info={info} doc={doc} now={now} /></>} />;
    }
  } else if (!isDoc(id) && !isAlonePath(id) && notesPath(id) === null && cardsPath(id) === null) body = <FolderInspector id={id} />;
  else {
    // the notes on a document's pages, or its cards one at a time, in their own tab: the document's own inspector (the card on show first)
    const own = notesPath(id) ?? cardsPath(id) ?? id;
    body = (
      <WithDoc id={own} render={(doc, info) => (
        <>
          {selected && selected.path === own && doc.blocks[selected.index]?.kind === 'card' && (
            <CardBlock path={own} index={selected.index} doc={doc} group={undefined} now={now} />
          )}
          {caret?.path === own && info.type !== 'deck' && <SectionBlock path={own} doc={doc} at={caret} now={now} />}
          <DocInspector id={own} info={info} doc={doc} now={now} />
        </>
      )} />
    );
  }

  return <InspectorFrame>{body}</InspectorFrame>;
}

// ── plugins' panels ──────────────────────────────────────────────

/**
 * The inspector, or a plugin's panel in its place (`ilmi.ui.panel`): with a
 * panel added, a row of tabs at the top, `inspector` first. A panel is
 * filled the first time it is shown and kept, hidden, while another tab is
 * up, so what it holds (a conversation, a reply still coming) is as it was.
 */
function InspectorFrame({ children }: { children: ReactNode }) {
  const host = usePlugins();
  const panels = host?.panels() ?? [];
  const chosen = useApp((s) => s.inspector.panel);
  const shown = panels.some((p) => p.key === chosen) ? chosen : undefined;
  const opened = useRef(new Set<string>());
  if (shown) opened.current.add(shown);
  for (const k of [...opened.current]) if (!panels.some((p) => p.key === k)) opened.current.delete(k);
  return (
    <div className="insp" data-panel={shown ?? ''}>
      {panels.length > 0 && (
        <div className="insp-tabs opt-action" role="tablist">
          <button type="button" role="tab" data-active={shown === undefined ? '1' : '0'} aria-selected={shown === undefined} onClick={() => setInspector({ panel: undefined })}>inspector</button>
          {panels.map((p) => (
            <button key={p.key} type="button" role="tab" data-panel={p.key} data-active={shown === p.key ? '1' : '0'} aria-selected={shown === p.key} onClick={() => setInspector({ panel: p.key })}>{p.name}</button>
          ))}
        </div>
      )}
      {shown === undefined && children}
      {host && [...opened.current].map((k) => <PanelHost key={k} panel={k} hidden={k !== shown} mount={(el) => host.mountPanel(k, el)} />)}
    </div>
  );
}

function PanelHost({ panel, hidden, mount }: { panel: string; hidden: boolean; mount: (el: HTMLElement) => () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const mountRef = useRef(mount);
  useEffect(() => {
    const el = ref.current;
    return el ? mountRef.current(el) : undefined;
  }, []);
  return <div ref={ref} className="insp-panel" data-panel={panel} hidden={hidden} />;
}
