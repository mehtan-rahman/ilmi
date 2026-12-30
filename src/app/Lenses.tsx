// Lenses: what a tab renders for a folder or a document, or the intake.
// Folders and decks are lists; notes, sources, extracts, and drafts open in the reader.

import { isEpubPath, isPdfPath } from '../vault/index.js';
import { EpubReader } from './EpubReader.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import { childrenAt, ordered, type TreeNode } from '../vault/index.js';
import { geometry, type FlatRow } from './dnd.js';
import { rowDrag, rowMark, useDrag, type Surface } from './drag.js';
import { isMenuKey, nestOf } from './treeModel.js';
import { DeckBrowser } from './DeckBrowser.js';
import { NumbersView } from './NumbersLens.js';
import { Intake } from './Intake.js';
import { Shelf } from './Shelf.js';
import { GLYPH, INTAKE, SESSION, SHELF, WRITTEN_GLYPH, cardsPath, findNode, kindOf, notesPath, queueScope, titleOf, type NodeKind } from './names.js';
import { countWords, countsUnder } from './chromeText.js';
import type { OpenOpts } from './panes.js';
import { Pdf } from './Pdf.js';
import { Queue } from './Queue.js';
import { Notebook } from './Rail.js';
import { Reader } from './Reader.js';
import { Session } from './Session.js';
import { CardPane } from './CardPane.js';
import { failed } from './land.js';
import { useApp, type DocInfo, type LensView } from './store.js';
import { NodeMenu, menuAt, menuAtRow, type MenuAt } from './NodeMenu.js';
import { createNode, openIntake, renameNode } from './vault.js';
import { notebookOf } from './tabs.js';
import { Glyph, Plus } from './icons.js';

interface LensProps {
  id: string;
  /** In the active pane: keys reach this lens. */
  active: boolean;
  onOpen(path: string, opts: OpenOpts): void;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function Lens({ id, active, onOpen }: LensProps) {
  const docs = useApp((s) => s.docs);
  // a phone opens a document as a single page: no rail beside it
  const phone = useApp((s) => s.phone);
  if (id === INTAKE) return <Intake active={active} onOpen={onOpen} />;
  if (id === SESSION) return <Session active={active} onOpen={onOpen} />;
  if (id === SHELF) return <Shelf active={active} />;
  const scope = queueScope(id);
  if (scope) return <Queue scope={scope} active={active} />;
  // a document's cards one at a time, both boxes live (`CardPane.tsx`)
  const cards = cardsPath(id);
  if (cards !== null) return <CardPane key={id} path={cards} active={active} onOpen={onOpen} />;
  // the notes on a document's pages (milestone 70): its body in the reader, in the pane beside the pages
  const notes = notesPath(id);
  // (a written notebook has no body to show: wherever it is open it is its sheets, milestone 82)
  if (notes !== null) return docs[notes]?.written ? <Pdf key={id} id={notes} active={active} /> : <Reader key={id} id={notes} active={active} notes />;
  // a notebook's page: its tab rail beside it (`Rail.tsx`)
  const nb = notebookOf(id, docs);
  if (nb && !phone) return <Notebook nb={nb} page={id} active={active} onOpen={onOpen}><PageLens id={id} active={active} onOpen={onOpen} /></Notebook>;
  return <PageLens id={id} active={active} onOpen={onOpen} />;
}

/** A node's own lens: a folder, a deck, pages, or the reader. */
function PageLens({ id, active, onOpen }: LensProps) {
  const docs = useApp((s) => s.docs);
  const kind = kindOf(id, docs);
  if (kind === 'folder') return <FolderLens id={id} active={active} onOpen={onOpen} />;
  if (kind === 'deck') return <DeckLens id={id} active={active} />;
  // a source whose pages exist opens as pages; a PDF on its own is its pages (milestone 70), and a written notebook
  // its sheets (milestone 82: its `pdf` is its own path)
  // (a PDF on its own is its pages whatever is known of it yet: a tab kept from last time is drawn before the
  // collection has said what it holds, and the reader would say of a PDF that it is no longer in the collection)
  if (isEpubPath(id)) return <EpubReader key={id} id={id} active={active} />;
  if (docs[id]?.pdf || isPdfPath(id)) return <Pdf key={id} id={id} active={active} />;
  return <Reader key={id} id={id} active={active} />;
}

// ── folder ───────────────────────────────────────────────────────

const NEW: [NodeKind, string][] = [
  ['note', '+ note'],
  ['source', '+ source'],
  ['deck', '+ deck'],
  ['draft', '+ draft'],
  ['folder', '+ folder'],
];

/** The folder lens's rows for the shared drag (`drag.ts`): one level, no indent. */
const LENS: Surface = { pad: 0, indent: 1, scroller: '.pane-body' };

/**
 * A folder, or a document's children (`id` its children directory): its
 * rows in the directory's order, each with the node's menu and the drag the
 * tree and the tab rail share (`drag.ts`), so a row dragged from the
 * sidebar lands here and back; empty, one quiet row takes the drop.
 */
function FolderLens({ id, active, onOpen }: LensProps) {
  const tree = useApp((s) => s.tree);
  const docs = useApp((s) => s.docs);
  const root = useApp((s) => s.vault);
  const order = useApp((s) => s.order);
  const fileOver = useApp((s) => s.fileOver);
  const [menu, setMenu] = useState<MenuAt | null>(null);
  const drag = useDrag();
  const [editing, setEditingState] = useState<{ id: string; value: string } | null>(null);
  // the rename as of now: Enter (or Escape) and the blur that moving the focus off the field makes are one end of it, not two
  const editNow = useRef<{ id: string; value: string } | null>(null);
  const setEditing = (e: { id: string; value: string } | null) => { editNow.current = e; setEditingState(e); };
  // the folder's items, every card under it in the deck browser, or their numbers
  const view = useApp((s) => s.lensViews[id]) ?? 'items';
  const cards = view === 'cards';
  const editRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (editing && editRef.current) {
      editRef.current.focus();
      editRef.current.select();
    }
  }, [editing?.id]);
  const found = childrenAt(tree, id);
  // a document's children: the document's own menu is this lens's, as its row's is in the tree
  const owner = id !== '' && findNode(tree, `${id}.md`)?.kind === 'doc' ? `${id}.md` : id;
  const children: TreeNode[] = useMemo(() => ordered(found ?? [], order[id]), [found, order, id]);
  // one level: each row before, into (a bare document after a rest), or after; empty, the placeholder into the folder
  const geoms = useMemo(() => geometry(children.length
    ? children.map((n): FlatRow => ({ path: n.path, depth: 0, nest: nestOf(n) }))
    : [{ path: owner, key: `${owner}\u0000empty`, depth: 0, nest: 'only', placeholder: true }], 0), [children, owner]);
  if (!found) return <Gone />;
  const title = (path: string) => titleOf(path, docs, root);
  const beginRename = (path: string) => { if (path !== '') setEditing({ id: path, value: title(path) }); };
  const commitRename = () => {
    const now = editNow.current;
    if (!now) return;
    const { id: at, value } = now;
    setEditing(null);
    if (value.trim() && value.trim() !== title(at)) renameNode(at, value).catch(failed('that'));
  };
  // `+ source` opens the intake for this folder (paste, a link, a drop, a pick); `new source` on the menu makes an empty one
  const add = (kind: NodeKind) => {
    if (kind === 'source') openIntake(id);
    else void createNode(id, kind).then(beginRename).catch(failed('that'));
  };
  return (
    <div
      className="reader-wrap"
      // the empty space: the folder's own menu, new items landing in it
      onContextMenu={(e) => { e.preventDefault(); setMenu(menuAt(e, owner)); }}
    >
      <div className={`reader folder-view${view !== 'items' ? ' deck-view' : ''}`}>
        <div className="meta">
          <span className="crumb">{folderLabel(owner, id, children, docs, root)}</span>
          <span className="right">{children.length ? plural(children.length, 'item') : ''}</span>
        </div>
        <h1>{title(id)}</h1>
        <ViewSwitch id={id} view={view} views={['items', 'cards', 'numbers']} />
        {cards ? <DeckBrowser home={id} active={active} /> : view === 'numbers' ? <NumbersView home={id} /> : <>
        <div className="fv-new">
          {NEW.map(([kind, label]) => (
            <button key={kind} type="button" onClick={() => add(kind)}><Plus text={label} /></button>
          ))}
        </div>
        {children.length > 0 ? (
          <ul className="fv-contents">
            {children.map((n, i) => {
              const kind: NodeKind = n.kind === 'folder' ? 'folder' : kindOf(n.path, docs);
              const editingThis = editing?.id === n.path;
              const m = rowMark(drag, n.path, n.path, LENS);
              return (
                <li
                  key={n.path}
                  className={`fv-row${m.className ? ` ${m.className}` : fileOver === n.path ? ' drop-into' : ''}`}
                  style={m.style}
                  data-path={n.path}
                  data-kind={kind}
                  {...rowDrag(geoms[i]!, LENS, { draggable: !editingThis })}
                  onClick={(e) => { if (!editingThis) onOpen(n.path, { cmdClick: e.metaKey || e.ctrlKey, shiftClick: e.shiftKey }); }}
                  onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setMenu(menuAt(e, n.path)); }}
                  // a row is reached by Tab: ⏎ opens it, ⇧F10 or the Menu key its menu (the tree's keys, `treeModel.ts`)
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (isMenuKey(e)) { e.preventDefault(); e.stopPropagation(); setMenu(menuAtRow(e.currentTarget, n.path)); }
                    else if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); onOpen(n.path, {}); }
                  }}
                >
                  <span className="fv-g" data-t={kind}><Glyph g={docs[n.path]?.written ? WRITTEN_GLYPH : GLYPH[kind]} /></span>
                  {editingThis ? (
                    <input
                      className="rename fv-rename"
                      dir="auto"
                      ref={editRef}
                      value={editing.value}
                      spellCheck={false}
                      onChange={(e) => setEditing({ id: n.path, value: e.target.value })}
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={(e) => e.stopPropagation()}
                      onBlur={commitRename}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') { e.preventDefault(); commitRename(); }
                        else if (e.key === 'Escape') { e.preventDefault(); setEditing(null); }
                      }}
                    />
                  ) : (
                    <span className="fv-name" dir="auto">{title(n.path)}</span>
                  )}
                  <RowCounts node={n} />
                </li>
              );
            })}
          </ul>
        ) : (
          <div
            className={`empty fv-empty ${rowMark(drag, `${owner}\u0000empty`, owner, LENS).className}`}
            data-path={owner}
            {...rowDrag(geoms[0]!, LENS, { draggable: false })}
          >empty</div>
        )}
        </>}
      </div>
      {menu && <NodeMenu at={menu} set={setMenu} onCreated={beginRename} onRename={beginRename} />}
    </div>
  );
}

/**
 * The folder lens's top line in plain words: `folder`, or for a document's
 * children `extracts of <title>` when they are all extracts, else
 * `under <title>`.
 */
export function folderLabel(owner: string, id: string, children: readonly TreeNode[], docs: Record<string, DocInfo>, root: string | null): string {
  if (owner === id) return 'folder';
  const all = children.length > 0 && children.every((c) => c.kind === 'doc' && docs[c.path]?.type === 'extract');
  return `${all ? 'extracts of' : 'under'} ${titleOf(owner, docs, root)}`;
}

/** A row's counts: the cards under it, all the way down, and how many are due; nothing when there are none. */
function RowCounts({ node }: { node: TreeNode }) {
  const docs = useApp((s) => s.docs);
  const w = countWords(countsUnder(node, docs));
  if (!w.cards) return <span className="fv-meta" />;
  return <span className="fv-meta">{w.cards}{w.due && <span className="fv-due">{w.due}</span>}</span>;
}

/** `items · cards · numbers` over a lens: what it shows, kept in the store per lens id. */
export function setLensView(id: string, view: LensView): void {
  useApp.setState((s) => ({ lensViews: { ...s.lensViews, [id]: view } }));
}

function ViewSwitch({ id, view, views }: { id: string; view: LensView; views: LensView[] }) {
  return (
    <div className="fv-view">
      {views.map((v) => <button key={v} type="button" data-view={v} data-on={view === v ? '1' : '0'} onClick={() => setLensView(id, v)}>{v}</button>)}
    </div>
  );
}

// ── deck ─────────────────────────────────────────────────────────

/** A deck, or any document opened as its cards: the browser over it and everything under it. */
function DeckLens({ id, active }: { id: string; active: boolean }) {
  const docs = useApp((s) => s.docs);
  const root = useApp((s) => s.vault);
  const info = docs[id];
  const shown = useApp((s) => s.lensViews[id]);
  const view: LensView = shown === 'numbers' ? 'numbers' : 'cards';
  if (!info) return <Gone />;
  return (
    <div className="reader-wrap">
      {/* the title alone over the deck: what is due is on its study button, the counts in the inspector */}
      <div className="reader deck-view folder-view">
        <h1>{titleOf(id, docs, root)}</h1>
        <ViewSwitch id={id} view={view} views={['cards', 'numbers']} />
        {view === 'numbers' ? <NumbersView home={id} /> : <DeckBrowser home={id} active={active} />}
      </div>
    </div>
  );
}

function Gone() {
  return <div className="reader-wrap"><div className="reader"><div className="empty">no longer in the collection</div></div></div>;
}
