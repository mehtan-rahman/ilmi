// What the lenses over books draw over their text without touching it: the
// CSS Custom Highlight API, one registry for every lens, since a name there
// is the document's and two panes may each show a book.

const ranges = new Map<string, Range[]>();

/** Replace what `owner` contributes to `kind` (a `::highlight()` name) and redraw the merged highlight. A webview without the API draws nothing. */
export function setHighlight(owner: string, kind: string, list: Range[]): void {
  if (list.length) ranges.set(`${owner}:${kind}`, list); else ranges.delete(`${owner}:${kind}`);
  if (typeof Highlight === 'undefined' || !CSS.highlights) return;
  const all: Range[] = [];
  for (const [k, v] of ranges) if (k.endsWith(`:${kind}`)) all.push(...v);
  if (all.length) CSS.highlights.set(kind, new Highlight(...all));
  else CSS.highlights.delete(kind);
}

/** What each ink of a highlight is, as its menu says it. */
export const INK_NAMES = ['band', 'rule', 'dashed rule', 'dotted rule'];
