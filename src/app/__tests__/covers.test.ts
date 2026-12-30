// @vitest-environment jsdom
// The covers a shelf draws (`covers.ts`, milestone 98): when they are all
// looked for, and one that is not in the collection.

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

const asked: string[] = [];
const vault = { abs: (p: string) => `/v/${p}`, fs: { readBytes: async (p: string) => { asked.push(p); throw new Error('not here'); } } };
vi.mock('../vault.js', () => ({ currentVault: () => vault }));
vi.mock('../bookPdf.js', () => ({ acquirePdf: vi.fn() }));
const { useApp } = await import('../store.js');
const { blankPage, useCovers } = await import('../covers.js');
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('a shelf with no covers is ready at once; one whose cover has not come is ready once it was looked for', async () => {
  let got: ReturnType<typeof useCovers> | null = null;
  const Probe = ({ h }: { h: string[] }) => { got = useCovers(h); return null; };
  const root = createRoot(document.createElement('div'));
  await act(async () => { root.render(createElement(Probe, { h: [] })); });
  expect(got!.ready).toBe(true);
  const h = 'ab'.repeat(32);
  act(() => { root.render(createElement(Probe, { h: [h] })); });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  expect(asked).toEqual([`/v/.ilmi/covers/${h}.jpg`]);
  expect(got!.ready).toBe(true);
  expect(got!.of(h)).toBeNull();
  // something came with a sync: looked for again
  await act(async () => { useApp.setState({ docs: {} }); });
  expect(asked).toHaveLength(2);
  act(() => root.unmount());
});

it('a page with nothing on it is told from one with a line of print', () => {
  const data = new Uint8ClampedArray(400 * 4).fill(252);
  expect(blankPage({ data })).toBe(true);
  data.set([20, 20, 20, 255], 200 * 4);
  expect(blankPage({ data })).toBe(false);
});
