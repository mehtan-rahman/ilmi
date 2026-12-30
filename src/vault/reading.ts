// The state of the PDFs that stand on their own (FORMAT.md §1, milestone
// 70): `.ilmi/reading.json`, `{ "<path>.pdf": { "read": "<the read line's
// attributes>", "pri": <int>, … } }`, keys sorted. A PDF with a note named
// after it keeps its state in that note's front matter instead.
//
// Merging is the engine's (`src/sync/engine.ts`): since milestone 98 each
// field of each PDF is a register (`~r|<path>|<field>`), so a book read on
// one device and another put on the shelf on the other both stand. This file
// is the pure side: reading, writing, and what changed between two.

import { baseOf } from './paths.js';
import { isPdfPath } from './walk.js';

export const READING_FILE = '.ilmi/reading.json';

/** What `reading.json` keeps for one PDF, each as the front matter would write it. */
export interface PdfState {
  read?: string;
  pri?: number;
  /** `notes: none` (2026-11-22). */
  notes?: 'none';
  /** Who wrote it, and its place on the shelf (milestone 98). */
  author?: string;
  shelf?: string;
}

const LINES = ['read', 'pri', 'notes', 'author', 'shelf'] as const;
const LINE = new RegExp(`^(${LINES.join('|')}): (.*)$`);
const emptyState = (st: PdfState): boolean => LINES.every((k) => st[k] === undefined);

/** The front matter a PDF on its own reads as: a source whose pages are itself, with its state. */
export function pdfFront(path: string, st: PdfState | undefined): string {
  const lines = ['---', 'type: source', `pdf: ${baseOf(path)}`];
  for (const k of LINES) if (st?.[k] !== undefined) lines.push(`${k}: ${st[k]}`);
  lines.push('---', '');
  return lines.join('\n');
}

/** One field's value, or undefined for one that does not read. */
function stateValue(key: string, v: unknown): string | number | undefined {
  if (key === 'pri') return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 100 ? v : undefined;
  if (key === 'notes') return v === 'none' ? v : undefined;
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}

/** The state a document's text holds for a PDF on its own: the lines `reading.json` keeps, nothing else; null when it holds none. */
export function pdfStateOf(text: string): PdfState | null {
  const front = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text)?.[1] ?? '';
  const out: Record<string, string | number> = {};
  for (const line of front.split('\n')) {
    const m = LINE.exec(line);
    if (!m) continue;
    const v = stateValue(m[1]!, m[1] === 'pri' ? Number(m[2]) : m[2]);
    if (v !== undefined) out[m[1]!] = v;
  }
  return emptyState(out as PdfState) ? null : out as PdfState;
}

const obj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The file as typed: a PDF's fields that read, a PDF with none left out. */
export function cleanReading(raw: unknown): Record<string, PdfState> {
  const out: Record<string, PdfState> = {};
  if (!obj(raw)) return out;
  for (const [path, entry] of Object.entries(raw)) {
    if (!isPdfPath(path) || !obj(entry)) continue;
    const st: Record<string, string | number> = {};
    for (const k of LINES) { const v = stateValue(k, entry[k]); if (v !== undefined) st[k] = v; }
    if (!emptyState(st as PdfState)) out[path] = st as PdfState;
  }
  return out;
}

/** The file's text: keys sorted, two spaces, a newline at the end. */
export function readingText(states: Record<string, unknown>): string {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(states).sort()) out[k] = states[k];
  return `${JSON.stringify(out, null, 2)}\n`;
}

// ── field by field, for the merge ────────────────────────────────

/** Every field of every PDF as the registers name them, `<path>|<field>`, its value as JSON (a field this build does not know is kept too); null for a text that is no such file. */
export function readingFields(text: string | null): Map<string, string> | null {
  try {
    const v: unknown = JSON.parse(text ?? '');
    if (!obj(v) || !Object.values(v).every(obj)) return null;
    const out = new Map<string, string>();
    for (const [path, entry] of Object.entries(v)) for (const [k, x] of Object.entries(entry as object)) out.set(`${path}|${k}`, JSON.stringify(x));
    return out;
  } catch { return null; }
}

/** The file these fields make. A field's name holds no `|`; a path may. */
export function readingOfFields(fields: ReadonlyMap<string, string>): string {
  const out: Record<string, Record<string, unknown>> = {};
  const rank = (k: string): number => { const i = (LINES as readonly string[]).indexOf(k); return i < 0 ? LINES.length : i; };
  const keys = [...fields.keys()].map((id) => ({ id, path: id.slice(0, id.lastIndexOf('|')), field: id.slice(id.lastIndexOf('|') + 1) }));
  keys.sort((a, b) => rank(a.field) - rank(b.field) || (a.field < b.field ? -1 : a.field > b.field ? 1 : 0));
  for (const { id, path, field } of keys) (out[path] ??= {})[field] = JSON.parse(fields.get(id)!);
  return readingText(out);
}

/** What changed from one file to another: each field set, with its value, and each gone (null). */
export function readingDiff(was: ReadonlyMap<string, string>, now: ReadonlyMap<string, string>): [id: string, value: string | null][] {
  const out: [string, string | null][] = [];
  for (const [id, v] of now) if (was.get(id) !== v) out.push([id, v]);
  for (const id of was.keys()) if (!now.has(id)) out.push([id, null]);
  return out;
}

/** The fields builds before milestone 98 kept: one of theirs writes the file whole, without the rest. */
export const heldBefore98 = (id: string): boolean => /\|(?:read|pri|notes)$/.test(id);
