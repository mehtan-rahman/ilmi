// @vitest-environment jsdom
// Milestone 40, a pass over everything on the sample collection: formulas
// in chrome drawn or read as plain text, a title not drawn twice, the
// queue's path of titles, the day by course in the queue's inspector, the
// counts under a folder lens row, the room rule for the inspector, the
// crumb kept to its nearest levels, the folder lens's plain words, the
// forms in the user's words, the session card sized to a one-line cloze
// and answered in place, and the deck's inspector without the card list.

import { promises as fsp, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { meta as metaOf, parse, type Doc } from '../../format/index.js';
import { docItems, inScope, isDue, sortQueue, type CardItem, type QueueItem } from '../../schedule/index.js';
import { nodeFs } from '../../vault/node-fs.js';
import { Vault, type TreeNode } from '../../vault/index.js';
import { bodyRepeatsTitle, breakdown, countWords, countsUnder, foldTitle, groupOf, hasMath, inlineMathHTML, pathParts, plainMath, shortTitle } from '../chromeText.js';
import { keptCrumbs } from '../Crumbs.js';
import { FORM_LABEL, dayLabel, dueWhen, kindTag } from '../items.js';
import { MEASURE_MIN, bookShown, inspectorFits, inspectorShown, railsOf, sidebarShown } from '../layout.js';
import { emptyPanes, openTab } from '../panes.js';
import { SESSION, kindOf, noteOf, notesId, notesTabOf, pagesOf, queueId, tabKindOf, titleOf } from '../names.js';
import { attach } from '../vault.js';
import { useApp, type DocInfo } from '../store.js';
import { notebookOf } from '../tabs.js';

const SAMPLE = join(import.meta.dirname, '../../../samples/double-major');
const NOW = new Date('2026-10-30T09:00:00');
const CH3 = 'library/lindqvist-statistical-physics/ch-3-the-canonical-ensemble.md';
// the chapter's opening as the text source it was before 49 (its body is the notes since; design/books/text holds the text)
const CH3_TEXT = 'library/lindqvist-statistical-physics/ch-3-as-text.md';
const CH3_OPENING = readFileSync(join(import.meta.dirname, '../../../design/books/text/ch-3-the-canonical-ensemble.md'), 'utf8').replace(/^read: .*\n/m, '').split('\n## 3.1')[0] + '\n';
const KANA = 'courses/fall-2026/arab-401-advanced-grammar/kana-and-its-sisters.md';
const PT = 'courses/fall-2026/phys-412-quantum-ii/nondegenerate-perturbation-theory.md';
const VOCAB = 'arabic/vocabulary.md';

let vault: Vault;
let dir: string;
const bodies = new Map<string, Doc>();
const docs: Record<string, DocInfo> = {};
let queue: QueueItem[] = [];

vi.mock('../vault.js', async (orig) => {
  const real = await orig<typeof import('../vault.js')>();
  return {
    ...real,
    currentVault: () => vault,
    docsOf: (paths: readonly string[]) => paths.filter((p) => bodies.has(p)).map((p) => [p, bodies.get(p)!] as [string, Doc]),
  };
});
const { Lens } = await import('../Lenses.js');
const { Inspector } = await import('../Inspector.js');
const { Session } = await import('../Session.js');
const { Queue } = await import('../Queue.js');
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

beforeAll(async () => {
  dir = await fsp.mkdtemp(join(tmpdir(), 'ilmi-pass-'));
  await fsp.cp(SAMPLE, dir, { recursive: true });
  await fsp.writeFile(join(dir, CH3_TEXT), CH3_OPENING);
  vault = await Vault.open(nodeFs, dir);
  for (const p of vault.documents()) {
    const doc = (await vault.read(p)).doc;
    bodies.set(p, doc);
    const own = docItems(p, doc, NOW);
    queue.push(...own);
    const m = metaOf(doc);
    const due = new Set<number>();
    for (const i of own) if (i.kind === 'card' && isDue(i, NOW)) due.add(i.block);
    docs[p] = { type: m.type, frozen: m.frozen, cards: doc.blocks.filter((b) => b.kind === 'card').length, due: due.size };
    if (m.title !== undefined) docs[p]!.title = m.title;
    if (m.read) docs[p]!.read = m.read;
    if (m.tabs) docs[p]!.tabs = true;
  }
  queue = sortQueue(queue, NOW);
  useApp.setState({ learnNew: false, vault: dir, tree: vault.tree, files: vault.documents(), docs, order: vault.order, queue, deckViews: {}, selectedCard: null, reveal: null, folds: {}, railFolded: {}, minutes: 0 });
});
afterAll(async () => {
  vault.close();
  await fsp.rm(dir, { recursive: true, force: true });
});

let host: HTMLDivElement;
let root: Root;
async function mount(el: React.ReactElement, cls = 'pane-body') {
  host = document.body.appendChild(document.createElement('div'));
  host.className = cls;
  root = createRoot(host);
  await act(async () => { root.render(el); });
}
function unmount() { act(() => root.unmount()); host.remove(); }
const settle = async (until: () => unknown) => {
  for (let k = 0; k < 100 && !until(); k++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
};

/** Text nodes under `el` outside KaTeX's own markup. */
function textOutsideMath(el: Element): string {
  const out: string[] = [];
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) if (!n.parentElement?.closest('.katex')) out.push(n.textContent ?? '');
  return out.join('');
}

describe('formulas in chrome', () => {
  it('draws `$…$` as KaTeX inline and reads it as plain text where only text goes', () => {
    expect(hasMath('lecture 9 — $Z$ does everything')).toBe(true);
    expect(hasMath('no formula, $5 and $6')).toBe(false);
    const html = inlineMathHTML('lecture 9 — $Z$ does everything');
    expect(html).toContain('class="katex"');
    expect(html).not.toContain('$');
    expect(html).not.toContain('katex-display');
    // a display formula in a line is drawn inline too
    expect(inlineMathHTML('$$\\frac{4|V_{fi}|^2}{\\hbar}$$')).not.toContain('katex-display');
    expect(plainMath('orthogonal to $|n^0\\rangle$')).toBe('orthogonal to |n^0⟩');
    expect(plainMath('lecture 9 — $Z$ does everything')).toBe('lecture 9 — Z does everything');
    expect(plainMath('$\\lambda = 1$ at the end')).toBe('λ = 1 at the end');
    expect(plainMath('words <b>only</b>')).toBe('words <b>only</b>');
    expect(inlineMathHTML('a <b> & c')).toBe('a &lt;b&gt; &amp; c');
  });
});

describe('a title and the body that opens with it', () => {
  it("folds a chapter's numbering, case and punctuation", () => {
    expect(foldTitle('ch. 3: the canonical ensemble')).toBe('ch 3 the canonical ensemble');
    expect(foldTitle('Chapter 3 — The Canonical Ensemble')).toBe('ch 3 the canonical ensemble');
    const h = (text: string, level = 1) => [{ kind: 'heading' as const, level, text }];
    expect(bodyRepeatsTitle('ch. 3: the canonical ensemble', h('Chapter 3 — The Canonical Ensemble'))).toBe(true);
    expect(bodyRepeatsTitle('the canonical ensemble', h('Chapter 3: The Canonical Ensemble', 2))).toBe(true);
    expect(bodyRepeatsTitle('ch. 3: the canonical ensemble', h('Chapter 3 — The Canonical Ensemble', 3))).toBe(false);
    expect(bodyRepeatsTitle('nondegenerate perturbation theory', h('setup', 2))).toBe(false);
    expect(bodyRepeatsTitle('x', [{ kind: 'paragraph', text: 'x' }])).toBe(false);
  });

  it('the Lindqvist chapter as text is titled once in the reader; a note whose body opens otherwise keeps its title', async () => {
    useApp.setState({ panes: openTab(emptyPanes(), CH3_TEXT) });
    await mount(createElement(Lens, { id: CH3_TEXT, active: true, onOpen: () => {} }));
    await settle(() => host.querySelector('.draft-doc h1, .draft-doc .dd-h'));
    expect(host.querySelector('.doc-view > h1')).toBeNull();
    expect(host.querySelector('.draft-doc')?.textContent).toContain('Chapter 3 — The Canonical Ensemble');
    unmount();
    await mount(createElement(Lens, { id: PT, active: true, onOpen: () => {} }));
    await settle(() => host.querySelector('.draft-doc'));
    expect(host.querySelector('.doc-view > h1')?.textContent).toBe('nondegenerate perturbation theory');
    unmount();
  });

  it("the reader's top row: no editable word, one short count, the crumb its nearest levels", async () => {
    await mount(createElement(Lens, { id: PT, active: true, onOpen: () => {} }));
    await settle(() => host.querySelector('.draft-doc'));
    const row = host.querySelector<HTMLElement>('.doc-view .meta')!;
    expect(row.textContent).not.toMatch(/editable|frozen/);
    const right = row.querySelector<HTMLElement>('.right')!;
    expect(right.textContent).toBe(`${docs[PT]!.due} due`);
    expect(right.title).toBe(`${docs[PT]!.cards} cards, ${docs[PT]!.due} due`);
    const crumbs = row.querySelector<HTMLElement>('.crumbs')!;
    expect(Array.from(crumbs.querySelectorAll('.cr')).map((c) => c.textContent)).toEqual(['…', 'fall 2026', 'quantum II']);
    expect(crumbs.title).toBe('courses / fall 2026 / quantum II');
    unmount();
  });
});

describe('the crumb', () => {
  it('keeps the nearest levels', () => {
    expect(keptCrumbs(['a', 'b', 'c', 'd'])).toEqual({ cut: true, shown: ['c', 'd'] });
    expect(keptCrumbs(['a', 'b'])).toEqual({ cut: false, shown: ['a', 'b'] });
  });
});

describe("the queue's rows", () => {
  it('a path of titles, not slugs: the course short, the document, the heading', () => {
    const kana = queue.find((i): i is CardItem => i.kind === 'card' && i.path === KANA && /order/.test(i.section ?? ''))!;
    expect(pathParts(kana, docs)).toEqual({ parent: 'arab 401', doc: 'kāna and its sisters', section: kana.section });
    expect(shortTitle('arab 401 · advanced grammar')).toBe('arab 401');
    expect(shortTitle('Lindqvist — Statistical Physics')).toBe('Lindqvist');
    expect(shortTitle('quantum II')).toBe('quantum II');
    const vocab = queue.find((i) => i.path === VOCAB)!;
    expect(pathParts(vocab, docs).parent).toBe('arabic');
  });

  it('draws one line per row with no slug paths, and the kinds as lowercase words', async () => {
    useApp.setState({ queueTitles: false });
    await mount(createElement(Queue, { scope: 'today', active: false }));
    const srcs = Array.from(host.querySelectorAll<HTMLElement>('.qlist .src'));
    expect(srcs.length).toBeGreaterThan(50);
    for (const s of srcs) {
      const path = s.querySelector('.qpath')!.textContent!;
      // no slug paths (a heading may hold a slash of its own: `news / misc`)
      expect(path).not.toMatch(/\b[a-z0-9]+(?:-[a-z0-9]+)+\//);
      expect(path).not.toMatch(/\.md\b/);
      expect(textOutsideMath(s)).not.toContain('$');
    }
    const tags = new Set(Array.from(host.querySelectorAll('.qlist .kindtag')).map((t) => t.textContent));
    for (const t of tags) expect(t).toBe(t!.toLowerCase());
    expect([...tags]).toContain('bidir');
    unmount();
  });

  it("the queue's inspector: what is due now, by course, not the sidebar's counts again", async () => {
    useApp.setState({ panes: openTab(emptyPanes(), queueId('today')) });
    await mount(createElement(Inspector), 'shell');
    const rows = Array.from(host.querySelectorAll<HTMLElement>('.insp-groups li'));
    expect(rows.length).toBeGreaterThan(3);
    const names = rows.map((r) => r.querySelector('.cl-t')!.textContent);
    expect(names).toContain('quantum II');
    expect(names).not.toContain('upcoming');
    const n = rows.reduce((s, r) => s + Number(r.querySelector('.cl-due')!.textContent), 0);
    const now = new Date();
    expect(n).toBe(queue.filter((i) => inScope(i, 'today', now) && isDue(i, now)).length);
    unmount();
  });

  it('groups an item under the outermost document over it, else its top folder', () => {
    expect(groupOf(KANA, docs)).toBe('courses/fall-2026/arab-401-advanced-grammar.md');
    expect(groupOf(VOCAB, docs)).toBe('arabic');
    expect(groupOf('library/lindqvist-statistical-physics/ch-3-the-canonical-ensemble.md', docs)).toBe('library/lindqvist-statistical-physics.md');
    expect(groupOf('top.md', docs)).toBe('');
    const b = breakdown([queue[0]!, queue[0]!], docs, (p) => p);
    expect(b).toEqual([[groupOf(queue[0]!.path, docs), 2]]);
  });
});

describe('counts under a row', () => {
  it("a course counts every card under it, and says nothing when there are none", async () => {
    const find = (path: string, list: TreeNode[] = vault.tree): TreeNode | undefined => {
      for (const n of list) { if (n.path === path) return n; const k = find(path, n.children ?? []); if (k) return k; }
      return undefined;
    };
    const qm = countsUnder(find('courses/fall-2026/phys-412-quantum-ii.md')!, docs);
    expect(qm.cards).toBeGreaterThan(30);
    expect(countWords({ cards: 0, due: 0 })).toEqual({ cards: '', due: '' });
    expect(countWords({ cards: 1, due: 3 })).toEqual({ cards: '1 card', due: '3 due' });
    await mount(createElement(Lens, { id: 'courses/fall-2026', active: true, onOpen: () => {} }));
    const row = host.querySelector<HTMLElement>('.fv-row[data-path="courses/fall-2026/phys-412-quantum-ii.md"] .fv-meta')!;
    expect(row.textContent).toContain(`${qm.cards} cards`);
    expect(host.querySelector('.folder-view .crumb')?.textContent).toBe('folder');
    expect(Array.from(host.querySelectorAll('.fv-meta')).map((m) => m.textContent)).not.toContain('note');
    unmount();
  });

  it("the folder inspector: cards and due under it", async () => {
    useApp.setState({ panes: openTab(emptyPanes(), 'courses/fall-2026') });
    await mount(createElement(Inspector), 'shell');
    const kv = Object.fromEntries(Array.from(host.querySelectorAll('.kvr')).map((r) => [r.querySelector('dt')!.textContent, r.querySelector('dd')!.textContent]));
    expect(Number(kv.cards)).toBeGreaterThan(100);
    expect(kv.due).toBeDefined();
    expect(kv.notes).toBeUndefined();
    unmount();
  });

  it("an extracts folder says whose, in plain words", async () => {
    const owner = vault.documents().find((p) => vault.documents().some((q) => q.startsWith(`${p.slice(0, -3)}/`) && docs[q]?.type === 'extract')
      && vault.documents().filter((q) => q.startsWith(`${p.slice(0, -3)}/`) && q.split('/').length === p.split('/').length + 1).every((q) => docs[q]?.type === 'extract'))!;
    await mount(createElement(Lens, { id: owner.slice(0, -3), active: true, onOpen: () => {} }));
    expect(host.querySelector('.folder-view .crumb')?.textContent).toMatch(/^extracts of /);
    unmount();
  });
});

describe('the room rule', () => {
  it('the inspector yields before the measure does', () => {
    // sidebar 232, rail 200, inspector 280: 1320 holds a 560 measure, 1280 does not
    expect(inspectorFits(1320, 232, 280, [200])).toBe(true);
    expect(inspectorFits(1280, 232, 280, [200])).toBe(false);
    expect(inspectorFits(1280, 232, 280, [0])).toBe(true);
    expect(inspectorFits(1280, 232, 280, [0, 0])).toBe(false);
    expect(MEASURE_MIN).toBe(560);
    const base = { sidebar: { width: 232, hidden: false }, inspector: { width: 280, open: true }, inspForced: false, docs, railFolded: {} as Record<string, true>, railWidth: 200 };
    const nbPage = Object.keys(docs).find((p) => p.startsWith('courses/fall-2026/phys-412-quantum-ii/'))!;
    const panes = openTab(emptyPanes(), nbPage);
    expect(railsOf(panes, docs, {}, 200)).toEqual([200]);
    expect(inspectorShown({ ...base, panes }, 1280)).toBe(false);
    // the rail folded: room again
    expect(inspectorShown({ ...base, panes, railFolded: { 'courses/fall-2026/phys-412-quantum-ii.md': true } }, 1280)).toBe(true);
    // asked for: shown anyway; closed: never
    expect(inspectorShown({ ...base, panes, inspForced: true }, 1280)).toBe(true);
    expect(inspectorShown({ ...base, panes, inspector: { width: 280, open: false }, inspForced: true }, 1600)).toBe(false);
    expect(inspectorShown({ ...base, panes: openTab(emptyPanes(), queueId('today')) }, 1280)).toBe(true);
  });

  it('a book opens without the inspector, which comes only when asked for there (milestone 70)', () => {
    // the sample's chapter 3, with its pages as the app's index has them (this file's `docs` leaves `pdf` out)
    const chapter = Object.keys(docs).find((p) => p.endsWith('/ch-3-the-canonical-ensemble.md'))!;
    const books = { ...docs, [chapter]: { ...docs[chapter]!, pdf: 'library/lindqvist-statistical-physics.pdf', pages: { first: 23, last: 28 } } };
    const base = { sidebar: { width: 232, hidden: false }, inspector: { width: 280, open: true }, inspForced: false, docs: books, railFolded: {} as Record<string, true>, railWidth: 200 };
    const note = Object.keys(docs).find((p) => docs[p]?.type === 'note' && !notebookOf(p, docs))!;
    const book = openTab(emptyPanes(), chapter);
    expect(bookShown({ panes: book, docs: books })).toBe(true);
    expect(bookShown({ panes: openTab(emptyPanes(), note), docs: books })).toBe(false);
    // open in the saved state, room to spare, even forced: not over a book
    expect(inspectorShown({ ...base, panes: book }, 1600)).toBe(false);
    expect(inspectorShown({ ...base, panes: book, inspForced: true }, 1600)).toBe(false);
    // its own toggle: shown, whatever the saved state and the room
    expect(inspectorShown({ ...base, panes: book, bookInsp: true }, 1600)).toBe(true);
    expect(inspectorShown({ ...base, panes: book, bookInsp: true, inspector: { width: 280, open: false } }, 900)).toBe(true);
    // another kind of document is as it was, asked for over a book or not
    expect(inspectorShown({ ...base, panes: openTab(emptyPanes(), note) }, 1600)).toBe(true);
    expect(inspectorShown({ ...base, panes: openTab(emptyPanes(), note), bookInsp: true, inspector: { width: 280, open: false } }, 1600)).toBe(false);
    // the sidebar is as it was left, over a book as over anything: opening a book does not close the tree
    expect(sidebarShown({ ...base })).toBe(true);
    expect(sidebarShown({ ...base, sidebar: { width: 232, hidden: true } })).toBe(false);
    // a session over a book reads the same way; over anything else it is as it was
    const session = openTab(emptyPanes(), SESSION);
    expect(inspectorShown({ ...base, panes: session, sessionEl: { item: { path: chapter, kind: 'read' } } }, 1600)).toBe(false);
    expect(inspectorShown({ ...base, panes: session, sessionEl: { item: { path: chapter, kind: 'read' } }, bookInsp: true }, 1600)).toBe(true);
    expect(inspectorShown({ ...base, panes: session, sessionEl: { item: { path: note, kind: 'read' } } }, 1600)).toBe(true);
  });
});

describe('a PDF on its own and its note (milestone 70)', () => {
  const P = 'library/alone.pdf';
  const N = 'fleeting/on-alone.md';
  const N2 = 'library/zz-also.md';
  const CH = 'library/book/ch-3.md';
  const base: Record<string, DocInfo> = {
    [P]: { type: 'source', frozen: false, cards: 0, due: 0, pdf: P },
    // two notes name the PDF: the first in path order is the one it shows
    [N2]: { type: 'note', frozen: false, cards: 0, due: 0, pdf: P },
    [N]: { type: 'note', frozen: false, cards: 0, due: 0, pdf: P },
    // a chapter of a book whose PDF has its `.md`: a document with pages, as before
    [CH]: { type: 'source', frozen: false, cards: 0, due: 0, pdf: 'library/book.pdf', pages: { first: 23, last: 28 } },
    'library/book.md': { type: 'source', frozen: false, cards: 0, due: 0, pdf: 'library/book.pdf' },
    // a source naming the PDF on its own (a chapter of it, 48's way): its pages, not a note
    'library/alone-ch-2.md': { type: 'source', frozen: false, cards: 0, due: 0, pdf: P, pages: { first: 2, last: 2 } },
    'german.md': { type: 'deck', frozen: false, cards: 3, due: 0 },
  };

  it('attach: a note naming a PDF on its own is its notes (`of`), not pages; the PDF shows the first; a source naming it, and a chapter, keep their pages', () => {
    const docs = attach(base);
    expect(docs[N]).toEqual({ type: 'note', frozen: false, cards: 0, due: 0, of: P });
    expect(docs[N2]).toMatchObject({ of: P });
    expect(docs[P]).toEqual({ type: 'source', frozen: false, cards: 0, due: 0, pdf: P, note: N, notes: [N, N2] });
    expect(docs[CH]).toEqual(base[CH]);
    expect(docs['library/book.md']).toEqual(base['library/book.md']);
    expect(docs['library/alone-ch-2.md']).toEqual(base['library/alone-ch-2.md']);
    expect(pagesOf('library/alone-ch-2.md', docs)).toBe('library/alone-ch-2.md');
    // nothing to attach: the same object back
    const plain = { 'german.md': base['german.md']! };
    expect(attach(plain)).toBe(plain);
    // a second pass over its own result changes nothing; the PDF's info made anew (a write of its line) is told its note again
    expect(attach(docs)).toBe(docs);
    const again = attach({ ...docs, [P]: { type: 'source', frozen: false, cards: 0, due: 0, pdf: P } });
    expect(again[P]).toMatchObject({ note: N });
    // the note gone: the PDF shows none
    const { [N]: _n, [N2]: _n2, ...without } = docs;
    expect(attach(without)[P]).not.toHaveProperty('note');
    expect(attach(without)[P]).not.toHaveProperty('notes');
  });

  it('pagesOf, noteOf, notesTabOf: what each node is read by and where its notes are', () => {
    const docs = attach(base);
    expect(pagesOf(P, docs)).toBe(P);
    expect(pagesOf(N, docs)).toBe(P);
    expect(pagesOf(CH, docs)).toBe(CH);
    expect(pagesOf('german.md', docs)).toBeNull();
    expect(noteOf(P, docs)).toBe(N);
    expect(noteOf(N, docs)).toBe(N);
    expect(noteOf(CH, docs)).toBe(CH);
    expect(noteOf('german.md', docs)).toBeNull();
    // a note of its own is the ordinary tab; a document with pages shows its body in its `:notes/` tab
    expect(notesTabOf(P, docs)).toBe(N);
    expect(notesTabOf(CH, docs)).toBe(notesId(CH));
    expect(notesTabOf('library/book.md', docs)).toBe(notesId('library/book.md'));
    // a PDF with no note yet
    const bare = attach({ [P]: base[P]! });
    expect(noteOf(P, bare)).toBeNull();
    expect(notesTabOf(P, bare)).toBeNull();
  });

  it('a PDF on its own is a source by kind, named without its extension; a `:notes/` tab is a note titled as its document', () => {
    const docs = attach(base);
    expect(kindOf(P, docs)).toBe('source');
    expect(kindOf('x/y.pdf', {})).toBe('source');
    expect(tabKindOf(P, docs)).toBe('source');
    expect(titleOf(P, docs, null)).toBe('alone');
    expect(tabKindOf(notesId(CH), docs)).toBe('note');
    expect(titleOf(notesId(CH), { ...docs, [CH]: { ...docs[CH]!, title: 'ch. 3' } }, null)).toBe('ch. 3');
    expect(titleOf(notesId(CH), docs, null)).toBe('ch 3');
  });
});

describe('words', () => {
  it('the forms in the user\'s words, the due read as words, the day without a middot', () => {
    expect(FORM_LABEL.bidir).toBe('bidir');
    const bidir = queue.find((i) => i.kind === 'card' && i.form === 'bidir')!;
    expect(kindTag(bidir)).toBe('bidir');
    expect(dueWhen('2027-04-01', NOW)).toBe('in 5mo');
    expect(dueWhen('2026-10-27', NOW)).toBe('overdue 3d');
    expect(dueWhen('2026-10-30', NOW)).toBe('today');
    expect(dayLabel(NOW)).toBe('fri 30 oct');
  });
});

describe('the session card', () => {
  const css = readFileSync(join(import.meta.dirname, '../session.css'), 'utf8');

  it('has no blur, no shadow, no two empty halves', () => {
    expect(css).not.toMatch(/blur\(/);
    expect(css).not.toMatch(/grid-template-rows:\s*1fr 1fr/);
    expect(css).not.toMatch(/box-shadow/);
  });

  it('a one-line cloze: answered in place, nothing repeated under it', async () => {
    const cloze = queue.find((i): i is CardItem => i.kind === 'card' && i.form === 'cloze' && i.groups === 1 && !i.text.includes('$') && i.text.length < 120)!;
    useApp.setState({ session: { seq: 1, items: [cloze] }, panes: openTab(emptyPanes(), ':session') });
    await mount(createElement(Session, { active: true, onOpen: () => {} }));
    const card = host.querySelector<HTMLElement>('.recall-wrap .card')!;
    expect(card.querySelector('.face.back')).toBeNull();
    expect(card.querySelector('.face-hint')).not.toBeNull();
    expect(card.querySelector('.cloze:not(.ctx)')).not.toBeNull();
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })); });
    expect(card.dataset.revealed).toBe('1');
    expect(card.querySelector('.cloze.revealed')).not.toBeNull();
    expect(card.querySelector('.face.back, .cloze-answer')).toBeNull();
    expect(card.querySelector('.face-hint')).toBeNull();
    unmount();
  });

  it('a q&a: the answer only once revealed', async () => {
    const qa = queue.find((i): i is CardItem => i.kind === 'card' && i.form === 'qa')!;
    useApp.setState({ session: { seq: 2, items: [qa] } });
    await mount(createElement(Session, { active: true, onOpen: () => {} }));
    const card = host.querySelector<HTMLElement>('.recall-wrap .card')!;
    expect(card.querySelector('.face.back')).toBeNull();
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })); });
    expect(card.querySelector('.face.back .qa-a')).not.toBeNull();
    // the heading path above it: no raw TeX outside KaTeX
    expect(textOutsideMath(host.querySelector('.card-trail')!)).not.toContain('$');
    unmount();
  });
});

describe('the inspector', () => {
  it("a deck's: its facts and new-card forms, not the list the page already shows", async () => {
    useApp.setState({ panes: openTab(emptyPanes(), VOCAB), selectedCard: null });
    await mount(createElement(Inspector), 'shell');
    await settle(() => host.querySelector('.insp .block'));
    expect(host.querySelector('.insp-cards')).toBeNull();
    expect(Array.from(host.querySelectorAll('.deck-default button')).map((b) => b.textContent)).toEqual(['cloze', 'q&a', 'bidir']);
    unmount();
  });

  it("a note's card list and outline: formulas drawn, no raw `$` outside KaTeX", async () => {
    useApp.setState({ panes: openTab(emptyPanes(), PT), selectedCard: null });
    await mount(createElement(Inspector), 'shell');
    await settle(() => host.querySelector('.insp-cards'));
    const list = host.querySelector('.insp-cards')!;
    expect(list.querySelectorAll('.katex').length).toBeGreaterThan(0);
    expect(textOutsideMath(list)).not.toContain('$');
    const outline = host.querySelector('.insp-outline');
    if (outline) expect(textOutsideMath(outline)).not.toContain('$');
    expect(textOutsideMath(host.querySelector('.insp')!)).not.toMatch(/\$[^$\s]/);
    unmount();
  });
});

describe('the sample, parsed for the checks above', () => {
  it('the Lindqvist chapter\'s text opens with its own title', () => {
    const doc = parse(CH3_OPENING).doc;
    expect(bodyRepeatsTitle(metaOf(doc).title!, doc.blocks)).toBe(true);
  });
});

describe('a blank inside a formula, named', () => {
  it('reads as math in a rich row and as characters in a plain one (40, window run 1)', async () => {
    const { cardLabel, cardName } = await import('../chrome.js');
    const text = "$$E_n^{1} = {{c1::\\langle n^0 | H' | n^0 \\rangle}}$$ ^qm1-e1";
    expect(cardName(text)).toBe("$\\langle n^0 | H' | n^0 \\rangle$");
    expect(cardLabel(text)).toBe("⟨ n^0 | H' | n^0 ⟩");
    expect(inlineMathHTML(cardName(text))).toContain('class="katex"');
    expect(cardLabel('the {{c1::rank}} of $A$')).toBe('rank');
    expect(cardLabel('what is $\\lambda$? :: a parameter')).toBe('what is λ?');
  });
});
