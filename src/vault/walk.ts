// Walk a vault directory into the tree FORMAT.md §1 describes.

import type { Fs } from './fs.js';
import { join } from './fs.js';

export interface Folder {
  kind: 'folder';
  name: string;
  /** Vault-relative, `/`-separated. */
  path: string;
  children: TreeNode[];
}

export interface DocNode {
  kind: 'doc';
  /** Filename without `.md` (or without `.pdf` or `.epub`, for a file on its own). Front-matter `title` is applied by the UI, not here. */
  name: string;
  /** Vault-relative path including `.md`; a file on its own is its own path, its extension included. */
  path: string;
  /** Contents of the sibling `name/` directory, when there is one. */
  children?: TreeNode[];
  /** Vault-relative path of the sibling `name.pdf`, the document's pages, when there is one; a PDF on its own names itself. */
  pdf?: string;
  /**
   * A file on its own: a PDF with no `.md` of its name beside it (FORMAT.md
   * §1, milestone 70), or a book in EPUB (milestone 99). A document that is
   * its pages or its text and nothing else, never written. Its reading state
   * is the vault's (`.ilmi/reading.json`), and a note names it to be its
   * notes (§3 `pdf`).
   */
  bare?: true;
}

export type TreeNode = Folder | DocNode;

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** The default order of a directory (FORMAT.md §1): folders first, then documents, by name. */
export function byName(a: { kind: string; name: string }, b: { kind: string; name: string }): number {
  if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
  return collator.compare(a.name, b.name) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
}

export function isDocPath(path: string): boolean {
  return path.endsWith('.md');
}

/** A file that can be a document's pages. */
export function isPdfPath(path: string): boolean {
  return /\.pdf$/i.test(path);
}

/** A book in EPUB: kept whole, a document of its own (milestone 99). */
export function isEpubPath(path: string): boolean {
  return /\.epub$/i.test(path);
}

/** A file that is a document by itself, with no `.md`. */
export function isAlonePath(path: string): boolean {
  return isPdfPath(path) || isEpubPath(path);
}

/** True when any segment of a vault-relative path starts with `.`. */
export function isHidden(rel: string): boolean {
  return rel.split('/').some((s) => s.startsWith('.'));
}

/** Children of the directory at `rel` (`''` for the vault root). */
export async function walk(fs: Fs, root: string, rel = ''): Promise<TreeNode[]> {
  const entries = await fs.readDir(join(root, rel));
  const dirs = new Map<string, string>();
  const pdfs = new Map<string, string>();
  const docs: DocNode[] = [];
  const epubs: DocNode[] = [];
  for (const e of entries) {
    const path = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDir) {
      if (!e.name.startsWith('.')) dirs.set(e.name, path);
    } else if (e.isFile && isDocPath(e.name)) {
      docs.push({ kind: 'doc', name: e.name.slice(0, -3), path });
    } else if (e.isFile && isPdfPath(e.name)) {
      pdfs.set(e.name.slice(0, -4), path);
    } else if (e.isFile && isEpubPath(e.name)) {
      epubs.push({ kind: 'doc', name: e.name.slice(0, -5), path, bare: true });
    }
  }
  const out: TreeNode[] = [];
  for (const d of docs) {
    const childDir = dirs.get(d.name);
    if (childDir !== undefined) {
      dirs.delete(d.name);
      d.children = await walk(fs, root, childDir);
    }
    // `name.pdf` beside `name.md` is the document's pages (FORMAT.md §1)
    const pdf = pdfs.get(d.name);
    if (pdf !== undefined) {
      d.pdf = pdf;
      pdfs.delete(d.name);
    }
    out.push(d);
  }
  // a PDF with no `.md` of its name is a document of its own: its pages (milestone 70)
  for (const [name, path] of pdfs) out.push({ kind: 'doc', name, path, pdf: path, bare: true });
  out.push(...epubs);
  for (const [name, path] of dirs) {
    out.push({ kind: 'folder', name, path, children: await walk(fs, root, path) });
  }
  return out.sort(byName);
}

/** Every document path in the tree, depth first, in tree order: the `.md` files; a file on its own is listed by `alone`. */
export function documents(nodes: TreeNode[]): string[] {
  const out: string[] = [];
  const visit = (list: TreeNode[]) => {
    for (const n of list) {
      if (n.kind === 'doc') {
        if (!n.bare) out.push(n.path);
        if (n.children) visit(n.children);
      } else visit(n.children);
    }
  };
  visit(nodes);
  return out;
}

/** Every file on its own in the tree (`bare`), depth first, in tree order. */
export function alone(nodes: TreeNode[]): string[] {
  const out: string[] = [];
  const visit = (list: TreeNode[]) => {
    for (const n of list) {
      if (n.kind === 'doc') {
        if (n.bare) out.push(n.path);
        if (n.children) visit(n.children);
      } else visit(n.children);
    }
  };
  visit(nodes);
  return out;
}
