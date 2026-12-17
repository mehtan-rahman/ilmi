// Tags as a tree: `v1/u3` is a subtag of `v1` (FORMAT.md §6.2, tags). A card
// with a subtag is in the parent too, whether or not it is written with the
// parent by itself, so a parent's count is the cards with it or with anything
// under it, each once. Shared by the deck browser's chips (deck.ts) and the
// queue's filter (items.ts), so a tag means the same in both.

import { fold } from '../format/index.js';

/** How tags are listed: by name (`u2` before `u10`), or the most used first. */
export type TagSort = 'name' | 'count';

const names = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
/** Two names in alphabetical order, the numbers in them as numbers. */
export const byName = (a: string, b: string): number => names.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);

/** Whether a card's `tag` is `of`, or a subtag of it (folded: case and marks aside). */
export function tagWithin(tag: string, of: string): boolean {
  const t = fold(tag);
  const o = fold(of);
  return t === o || t.startsWith(`${o}/`);
}

/** A tag in the tree: whole (`v1/u3`), its own part (`u3`), how many cards are in it, and its subtags. */
export interface TagNode { tag: string; name: string; n: number; kids: TagNode[] }

/**
 * The tags over some cards (each card's list), as a tree in `sort`'s order;
 * spellings that fold alike are one, the first met. A parent no card has by
 * itself is there for its subtags. `also` are tags to list even at 0.
 */
export function tagTree(cards: Iterable<readonly string[]>, sort: TagSort, also: readonly string[] = []): TagNode[] {
  const all = new Map<string, TagNode>();
  const top: TagNode[] = [];
  /** The node of a tag and of each parent over it, made when new. */
  const line = (tag: string): TagNode[] => {
    const out: TagNode[] = [];
    let at = '';
    for (const part of tag.split('/').filter(Boolean)) {
      const over = out[out.length - 1];
      at = over ? `${over.tag}/${part}` : part;
      let node = all.get(fold(at));
      if (!node) {
        node = { tag: at, name: part, n: 0, kids: [] };
        all.set(fold(at), node);
        (over ? over.kids : top).push(node);
      }
      out.push(node);
    }
    return out;
  };
  for (const tags of cards) for (const node of new Set(tags.flatMap(line))) node.n++;
  for (const t of also) line(t);
  const order = (list: TagNode[]): TagNode[] => {
    list.sort((a, b) => (sort === 'count' ? b.n - a.n : 0) || byName(a.name, b.name));
    for (const node of list) order(node.kids);
    return list;
  };
  return order(top);
}

/** The tree as a list, each parent before its subtags. */
export const flatTags = (tree: readonly TagNode[]): TagNode[] => tree.flatMap((t) => [t, ...flatTags(t.kids)]);

/**
 * A tag chip pressed: on, or off. Chips on are any-of, so a tag and one under
 * it together would say no more than the wider one: turned on, a tag takes the
 * place of its parents and of its subtags.
 */
export function toggleTag(on: readonly string[], tag: string): string[] {
  const rest = on.filter((t) => fold(t) !== fold(tag));
  return rest.length < on.length ? rest : [...rest.filter((t) => !tagWithin(t, tag) && !tagWithin(tag, t)), tag];
}
