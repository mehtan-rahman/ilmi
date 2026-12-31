// @vitest-environment jsdom
// A card graded into its learning or relearning steps (again; a new card
// good: due at an instant, minutes on) comes back before the session ends
// (`Session.tsx`), as Anki's does: appended after what is left, asked before
// its instant when nothing else is, however often it takes; each asking a
// review of its own, with its own line in the log. Over the sample as it
// ships, on 2026-11-02 by the app's clock, which stands still here: every
// grade is given in one second.

import { promises as fsp } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { meta as metaOf, type Card, type Review } from '../../format/index.js';
import { docItems, sortQueue, type CardItem, type QueueItem } from '../../schedule/index.js';
import { nodeFs } from '../../vault/node-fs.js';
import { Vault } from '../../vault/index.js';
import { emptyPanes, openTab } from '../panes.js';
import { useApp, type DocInfo } from '../store.js';

const SAMPLE = join(import.meta.dirname, '../../../samples/double-major');
const START = new Date('2026-11-02T09:00:00').getTime();
let vault: Vault;
let dir: string;
let all: QueueItem[] = [];
const docs: Record<string, DocInfo> = {};
/** The review log's lines, as they were recorded. */
const logged: Review[] = [];

vi.mock('../clock.js', () => ({ appNow: () => new Date(START), setClockDay: () => {} }));
vi.mock('../vault.js', async (orig) => {
  const real = await orig<typeof import('../vault.js')>();
  const { useApp: store } = await import('../store.js');
  return {
    ...real,
    currentVault: () => vault,
    recordReview: async (r: Review) => { logged.push(r); },
    note: () => {},
    openNode: () => {},
    refreshQueue: () => store.setState((s) => ({ queue: [...s.queue] })),
  };
});
/** The scheduler in use: the built in, or one without dates. */
const slot = vi.hoisted(() => ({ dateless: false }));
vi.mock('../../plugins/index.js', async (orig) => ({
  ...await orig<typeof import('../../plugins/index.js')>(),
  schedulerSlot: () => ({ active: () => (slot.dateless ? { id: 'r', name: 'r', recall: () => [] } : null) }),
}));
/** The grades being written: a step of a test is over when they are, however slow the machine. */
const writing = new Set<Promise<unknown>>();
vi.mock('../grading.js', async (orig) => {
  const real = await orig<typeof import('../grading.js')>();
  const gradeCard: typeof real.gradeCard = (...a) => {
    const p = real.gradeCard(...a);
    const done = p.catch(() => {}).finally(() => { writing.delete(done); });
    writing.add(done);
    return p;
  };
  return { ...real, gradeCard };
});
const { Session } = await import('../Session.js');
const { inSteps } = await import('../grading.js');
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

beforeAll(async () => {
  dir = await fsp.mkdtemp(join(tmpdir(), 'ilmi-returns-'));
  await fsp.cp(SAMPLE, dir, { recursive: true });
  vault = await Vault.open(nodeFs, dir);
  const now = new Date(START);
  for (const p of vault.documents()) {
    const doc = (await vault.read(p)).doc;
    const m = metaOf(doc);
    docs[p] = { type: m.type, frozen: m.frozen, cards: doc.blocks.filter((b) => b.kind === 'card').length, due: 0 };
    if (m.title !== undefined) docs[p]!.title = m.title;
    all.push(...docItems(p, doc, now));
  }
  all = sortQueue(all, now);
});
afterAll(async () => { vault.close(); await fsp.rm(dir, { recursive: true, force: true }); });

let host: HTMLDivElement;
let root: Root | null = null;
async function mount() {
  host = document.body.appendChild(document.createElement('div'));
  host.className = 'pane-body';
  root = createRoot(host);
  await act(async () => { root!.render(createElement(Session, { active: true, onOpen: () => {} })); });
}
function unmount() { if (root) { act(() => root!.unmount()); host.remove(); root = null; } }
beforeEach(() => { logged.length = 0; });
afterEach(() => { unmount(); });

const key = (k: string) => act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); });
const settle = (ms = 40) => act(async () => {
  await new Promise((r) => setTimeout(r, ms));
  while (writing.size) { await Promise.all(writing); await new Promise((r) => setTimeout(r)); }
});
/** The question up, answered and graded `g`, and its write landed. */
const grade = async (g: 1 | 2 | 3 | 4) => { await key(' '); await key(String(g)); await settle(); };
const count = () => host.querySelector('.sess-count')?.textContent;
const end = () => host.querySelector('.session-end')?.textContent;
const front = () => host.querySelector('.recall-wrap .card .face.front')?.textContent;
const revealed = () => host.querySelector<HTMLElement>('.recall-wrap .card')?.dataset.revealed;
/** The card's line in its file, as it is now. */
const line = async (c: CardItem) => {
  const doc = (await vault.read(c.path)).doc;
  return doc.blocks.find((b): b is Card => b.kind === 'card' && b.id === c.id)?.sched;
};

/** Cards reviewed before, due, one line each, with an id: a different three for each test (a test's grades stay in the file). */
let used = 0;
const reviewed = (n: number): CardItem[] => {
  const list = all.filter((i): i is CardItem => i.kind === 'card' && i.sched?.state === 'review' && i.groups === 1 && i.dir !== 'r' && i.id !== undefined && !i.link && i.dueAt.getTime() <= START);
  const out = list.slice(used, used + n);
  used += n;
  if (out.length < n) throw new Error('the sample has no more reviewed cards due');
  return out;
};
let seq = 500;
const start = async (items: QueueItem[], more: { cram?: boolean; practice?: boolean } = {}) => {
  useApp.setState({
    vault: dir, tree: vault.tree, files: vault.documents(), docs, order: vault.order, reveal: null, examFilter: null, log: [], minutes: 0,
    learnNew: false, phone: false, queue: [], panes: openTab(emptyPanes(), ':session'), session: { seq: ++seq, items, ...more },
  });
  await mount();
};

describe('a card graded again', () => {
  it('comes back once the rest has had its turn, before its instant, and good there ends the session', async () => {
    const [a, b, c] = reviewed(3);
    const reps = (await line(a!))!.reps!;
    await start([a!, b!, c!]);
    expect(count()).toBe('1 / 3');
    const asked = front();
    await grade(1);
    // one more to the total, when the grade brings it
    expect(count()).toBe('2 / 4');
    expect(inSteps(await line(a!))).toBe(true);
    await grade(3);
    await grade(3);
    // nothing else is left: asked now, minutes before it is due, its question up
    expect(count()).toBe('4 / 4');
    expect(front()).toBe(asked);
    expect(revealed()).toBe('0');
    expect(host.querySelector('.cm-given')).toBeNull();
    await grade(3);
    // each card once
    expect(end()).toContain('all done, 3 items');
    // two reviews of it, each its own line in the log, in the order given, though given in one second
    const now = await line(a!);
    expect(now).toMatchObject({ state: 'review', reps: reps + 2 });
    expect(inSteps(now)).toBe(false);
    const mine = logged.filter((r) => r.card === a!.id);
    expect(mine.map((r) => [r.g, r.st])).toEqual([[1, 'review'], [3, 'relearning']]);
    expect(mine[1]!.at > mine[0]!.at).toBe(true);
    expect(mine.every((r) => r.over === undefined)).toBe(true);
    expect(logged).toHaveLength(4);
  });

  it('again on its return brings it back once more, until a grade moves it out of today', async () => {
    const [a, b] = reviewed(2);
    const reps = (await line(a!))!.reps!;
    await start([a!, b!]);
    await grade(1);
    await grade(3);
    expect(count()).toBe('3 / 3');
    await grade(1);
    expect(count()).toBe('4 / 4');
    await grade(1);
    expect(count()).toBe('5 / 5');
    await grade(3);
    expect(end()).toContain('all done, 2 items');
    expect(await line(a!)).toMatchObject({ state: 'review', reps: reps + 4 });
    const mine = logged.filter((r) => r.card === a!.id);
    expect(mine.map((r) => r.g)).toEqual([1, 1, 1, 3]);
    // four lines, no two of one second: the log keeps them apart
    expect(new Set(mine.map((r) => r.at)).size).toBe(4);
  });

  it('the only card of a session comes back at once', async () => {
    const [a] = reviewed(1);
    await start([a!]);
    await grade(1);
    expect(end()).toBeUndefined();
    expect(count()).toBe('2 / 2');
    await grade(4);
    expect(end()).toContain('all done, 1 item');
  });

  it('‹ back to its return, a grade there takes that grade\'s place: one review, one line', async () => {
    const [a] = reviewed(1);
    const reps = (await line(a!))!.reps!;
    await start([a!]);
    await grade(1);
    await grade(1);
    expect(count()).toBe('3 / 3');
    await key('[');
    expect(count()).toBe('2 / 3');
    expect(host.querySelector('.cm-given')?.textContent).toBe('graded again');
    // good in its place: out of today, so the return that grade brought is not asked, nor counted
    await key('3');
    await settle();
    expect(end()).toContain('all done, 1 item');
    expect(await line(a!)).toMatchObject({ state: 'review', reps: reps + 2 });
    const mine = logged.filter((r) => r.card === a!.id);
    expect(mine.map((r) => r.g)).toEqual([1, 1, 3]);
    // the third says which line it replaces: the second, the return's first grade
    expect(mine[2]!.over).toBe(mine[1]!.at);
    expect(mine[1]!.over).toBeUndefined();
  });

  it('a grade given again out of its steps takes the return out of the count, and into them puts it back', async () => {
    const [a, b] = reviewed(2);
    const reps = (await line(a!))!.reps!;
    await start([a!, b!]);
    await grade(1);
    expect(count()).toBe('2 / 3');
    await key('[');
    await key('3');
    await settle();
    expect(count()).toBe('2 / 2');
    expect(useApp.getState().session!.items).toHaveLength(3);
    await key('[');
    await key('1');
    await settle();
    expect(count()).toBe('2 / 3');
    await key('[');
    await key('4');
    await settle();
    expect(count()).toBe('2 / 2');
    await grade(3);
    expect(end()).toContain('all done, 2 items');
    // graded once, with the last
    expect(await line(a!)).toMatchObject({ state: 'review', reps: reps + 1, grade: 4 });
  });

  it('an asking whose return was graded keeps its grade: no grades there, space is on', async () => {
    const [a, b] = reviewed(2);
    await start([a!, b!]);
    await grade(1);
    await key(']');
    expect(count()).toBe('3 / 3');
    await grade(1);
    expect(count()).toBe('4 / 4');
    await key('['); await key('['); await key('[');
    expect(count()).toBe('1 / 4');
    expect(host.querySelector('.cm-given')?.textContent).toBe('graded again');
    expect(host.querySelector('.grades[data-locked="1"] .gap')?.textContent).toBe('asked again since');
    const was = logged.length;
    await key('4');
    await settle();
    expect(count()).toBe('1 / 4');
    expect(logged).toHaveLength(was);
    await key(' ');
    expect(count()).toBe('2 / 4');
  });

  it('its tab left and come back to, the return is still to come', async () => {
    const [a, b] = reviewed(2);
    await start([a!, b!]);
    await grade(1);
    unmount();
    await mount();
    expect(count()).toBe('2 / 3');
    await grade(3);
    unmount();
    await mount();
    expect(count()).toBe('3 / 3');
    expect(revealed()).toBe('0');
    await grade(3);
    expect(end()).toContain('all done, 2 items');
  });
});

describe('a card that is waiting to come back', () => {
  it('deleted meanwhile: no longer in the collection, space skips it', async () => {
    const [a, b] = reviewed(2);
    await start([a!, b!]);
    await grade(1);
    await act(async () => { await vault.update(a!.path, (doc) => { doc.blocks = doc.blocks.filter((x) => !(x.kind === 'card' && x.id === a!.id)); }); });
    await grade(3);
    await settle();
    expect(count()).toBe('3 / 3');
    expect(host.querySelector('.recall-wrap > .empty')?.textContent).toBe('no longer in the collection');
    await key('1');
    expect(count()).toBe('3 / 3');
    await key(' ');
    expect(end()).toContain('all done');
  });

  it('suspended meanwhile: it says so, and space is on', async () => {
    const [a, b] = reviewed(2);
    await start([a!, b!]);
    await grade(1);
    await act(async () => { await vault.update(a!.path, (doc) => { const x = doc.blocks.find((y): y is Card => y.kind === 'card' && y.id === a!.id)!; x.sched = { ...x.sched!, suspended: true }; }); });
    await grade(3);
    await settle();
    expect(host.querySelector('.grades[data-suspended="1"]')).not.toBeNull();
    const was = logged.length;
    await key('3');
    await key(' ');
    await settle();
    expect(end()).toContain('all done');
    expect(logged).toHaveLength(was);
  });

  it('s on a return suspends it as on any card: not graded, on to the end', async () => {
    const [a] = reviewed(1);
    await start([a!]);
    await grade(1);
    expect(count()).toBe('2 / 2');
    await key('s');
    await settle(80);
    expect(end()).toContain('all done, 1 item');
    expect((await line(a!))?.suspended).toBe(true);
    expect(logged.filter((r) => r.card === a!.id)).toHaveLength(1);
  });
});

describe('what does not bring a card back', () => {
  it('a grade that moves it on by days', async () => {
    const [a, b] = reviewed(2);
    await start([a!, b!]);
    await grade(2);
    expect(count()).toBe('2 / 2');
    await grade(4);
    expect(end()).toContain('all done, 2 items');
  });

  it('a session studied ahead (a cram): again is written, and each card is asked once', async () => {
    const [a, b] = reviewed(2);
    await start([a!, b!], { cram: true });
    await grade(1);
    expect(count()).toBe('2 / 2');
    expect(inSteps(await line(a!))).toBe(true);
    await grade(1);
    expect(end()).toContain('all done, 2 items');
    expect(useApp.getState().session!.items).toHaveLength(2);
  });

  it('practice: each card until it is right twice, nothing written, and the end offers the shaky ones again', async () => {
    const [a, b] = reviewed(2);
    const before = [await line(a!), await line(b!)];
    await start([a!, b!], { practice: true });
    expect(host.querySelector('.sess-practice')?.getAttribute('title')).toMatch(/^not scheduled/);
    const asked = front();
    const gaps = () => [...host.querySelectorAll('.grades .gap')].map((g) => g.textContent);
    await key(' ');
    expect(gaps()).toEqual(['asked again', 'once more', 'once more', 'done']);
    await key('1'); await settle();
    await grade(3);
    // the card missed, asked again: right once, then once more
    expect(front()).toBe(asked);
    await grade(3);
    expect(front()).not.toBe(asked);
    await key(' ');
    expect(gaps()).toEqual(['asked again', 'done', 'done', 'done']);
    await key('3'); await settle();
    expect(front()).toBe(asked);
    await grade(3);
    expect(host.querySelector('.pe-line')?.textContent).toBe('1 solid, 1 shaky');
    expect([await line(a!), await line(b!)]).toEqual(before);
    expect(logged).toHaveLength(0);
    // ⏎: the shaky one alone, a practice of its own
    await key('Enter'); await settle();
    expect(useApp.getState().session).toMatchObject({ practice: true, items: [{ id: a!.id }] });
    await grade(4);
    expect(host.querySelector('.pe-line')?.textContent).toBe('1 solid, 0 shaky');
    expect(host.querySelector('[data-act="shaky"]')).toBeNull();
  });

  it('practice under a scheduler without dates: every answer is a review, a new card too', async () => {
    const [a] = reviewed(1);
    const fresh = all.find((i): i is CardItem => i.kind === 'card' && !i.sched?.reps && i.groups === 1 && i.dir !== 'r' && i.id !== undefined && !i.link)!;
    const reps = (await line(a!))!.reps!;
    const was = await line(fresh);
    slot.dateless = true;
    try {
      await start([a!, fresh], { practice: true });
      expect(host.querySelector('.sess-practice')?.getAttribute('title')).toBe('counts as a review');
      await grade(1);
      expect(host.querySelector('.sess-practice')?.getAttribute('title')).toBe('counts as a review');
      await grade(4);
      await grade(3);
      await grade(3);
      expect(host.querySelector('.pe-line')?.textContent).toBe('1 solid, 1 shaky');
      expect(logged.map((r) => [r.card, r.g, r.by])).toEqual([[a!.id, 1, 'r'], [fresh.id, 4, 'r'], [a!.id, 3, 'r'], [a!.id, 3, 'r']]);
      expect((await line(a!))!.reps).toBe(reps + 3);
      expect(inSteps(await line(a!))).toBe(false);
      expect((await line(fresh))!.reps).toBe(1);
      expect(was?.reps ?? 0).toBe(0);
    } finally { slot.dateless = false; }
  });

  it('the day\'s minutes: the header says what is left; spent, it waits at done for today; keep going goes on', async () => {
    const cards = reviewed(3);
    let t = Date.now();
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => t);
    try {
      useApp.setState({ vault: dir, tree: vault.tree, files: vault.documents(), docs, order: vault.order, reveal: null, examFilter: null, log: [], minutes: 0,
        learnNew: false, phone: false, queue: [], panes: openTab(emptyPanes(), ':session'), session: { seq: ++seq, items: cards, timed: { left: 90_000, spent: 0 } } });
      await mount();
      expect(count()).toBe('2 min left');
      const first = front();
      // forty seconds on the first: a minute left
      t += 40_000;
      await grade(3);
      expect(count()).toBe('1 min left');
      expect(front()).not.toBe(first);
      // over a minute on the next counts a minute, as the log counts it: the minutes are spent
      t += 300_000;
      await grade(3);
      expect(end()).toContain('done for today');
      expect(host.querySelector('.pe-sub')?.textContent).toBe('1 more due');
      await key('Enter'); await settle();
      expect(host.querySelector('.session-end')).toBeNull();
      expect(count()).toBe('3 / 3');
      await grade(3);
      expect(end()).toContain('all done, 3 items');
    } finally { clock.mockRestore(); }
  });

  it('practice: stop ends it where it is; go on picks it up', async () => {
    const cards = reviewed(3);
    await start(cards, { practice: true });
    await grade(4);
    const at = front();
    await act(async () => { host.querySelector<HTMLElement>('[data-act="stop"]')!.click(); });
    expect(host.querySelector('.pe-line')?.textContent).toBe('1 solid, 0 shaky, 2 not reached');
    await act(async () => { host.querySelector<HTMLElement>('[data-act="go-on"]')!.click(); });
    expect(front()).toBe(at);
  });

  it('practice: cards missed go back among the rest, not in the order missed; ‹ back, a grade changed takes out the right one', async () => {
    const cards = reviewed(8);
    const ids = () => (useApp.getState().session!.items as CardItem[]).map((i) => cards.findIndex((c) => c.id === i.id));
    const roll = vi.spyOn(Math, 'random');
    try {
      await start(cards, { practice: true });
      // the first missed: to the end; the second: as soon as may be, four others first, ahead of it
      roll.mockReturnValue(0.999);
      await grade(1);
      roll.mockReturnValue(0);
      await grade(1);
      expect(ids()).toEqual([0, 1, 2, 3, 4, 5, 1, 6, 7, 0]);
      const marks = useApp.getState().session!.marks!;
      expect([...marks.returns.values()]).toEqual([9, 6]);
      // ‹ to the first, easy after all: its own return goes, though it has moved along
      await key('['); await key('[');
      await key('4'); await settle();
      expect([...marks.dropped]).toEqual([9]);
      await key(']');
      // a miss put in ahead of one taken out moves it along with the rest
      await grade(1);
      expect(ids()).toEqual([0, 1, 2, 3, 4, 5, 1, 2, 6, 7, 0]);
      expect([...marks.dropped]).toEqual([10]);
      for (let i = 0; i < 7; i++) await grade(4);
      expect(host.querySelector('.pe-line')?.textContent).toBe('6 solid, 2 shaky');
      expect(logged).toHaveLength(0);
    } finally { roll.mockRestore(); }
  });
});
