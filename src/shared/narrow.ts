/**
 * A shorter look (16 December 2026, Nico's plan step 1). On a real screen a look lists 50 to 80
 * items and a 2B model names a near or similar one; on canned screens of 4 to 6 items it names the
 * right one. So a look may say what it is after (`for`, in her words) and what kind of item
 * (`kind`), and is answered with the items closest to that, about ten, and a count of the rest.
 *
 * This ranks; it never chooses. Every item stays one look away, and which one to act on is still
 * hers (click-by-name, 11 December, lost because a literal match chose for her: "the plus" never
 * met "New Tab"). The ranking is by meaning where the encoder is there (`agent/rank.ts`), by shared
 * words where it is not; both go through `narrow`, which is pure.
 */

export const LOOK_KINDS = ['rows', 'buttons', 'fields', 'menus', 'text', 'any'] as const;
export type LookKind = (typeof LOOK_KINDS)[number];

/** How many items a narrowed look shows. Canned screens of 4 to 6 pass; real ones of 50+ drift. */
export const SHORT = 10;

/**
 * The words in an item's kind that put it in each group. A look's kinds are words such as
 * `button`, `cell`, `dock icon`, `Safari menu`, `notification, 2 min ago`; a group takes an item
 * when any of its words is one of the kind's words.
 */
const GROUPS: Record<Exclude<LookKind, 'any'>, readonly string[]> = {
  rows: ['row', 'cell'],
  buttons: ['button', 'link', 'tab', 'checkbox', 'radio', 'icon'],
  fields: ['field', 'slider'],
  menus: ['menu'],
  text: ['text', 'heading', 'title'],
};

export function isLookKind(value: unknown): value is LookKind {
  return typeof value === 'string' && (LOOK_KINDS as readonly string[]).includes(value);
}

/** Whether an item of this kind is one of `kind`. Unknown kinds of item are kept: better one too many. */
export function ofKind(itemKind: string, kind: LookKind | undefined): boolean {
  if (kind === undefined || kind === 'any') return true;
  const words = itemKind.toLowerCase().split(/[^a-z]+/).filter((w) => w !== '');
  if (words.length === 0 || words.includes('element')) return true;
  // A text field is a field, not text.
  if (words.includes('field') && kind !== 'fields') return false;
  return GROUPS[kind].some((g) => words.includes(g));
}

const tokens = (s: string): string[] =>
  s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/['\u2019]s\b/g, '').split(/[^\p{L}\p{N}]+/u).filter((t) => t.length > 0);

/** Drops a trailing plural so "messages" meets "message". */
const stem = (t: string): string => t.replace(/(?<=...)s$/, '');

const STOP = new Set(['the', 'a', 'an', 'my', 'to', 'of', 'in', 'on', 'for', 'with', 'and', 'or', 'this', 'that', 'it', 'chat', 'one']);

/** 1 for the same word, less when one only starts the other ("arch" and "Archive"), else 0. */
const meet = (w: string, h: string): number =>
  w === h ? 1 : (w.length >= 3 && h.startsWith(w)) || (h.length >= 3 && w.startsWith(h)) ? 0.6 : 0;

/**
 * Shared words, 0 to 1: how much of what she is after the item says, and a little for how little
 * else it says, so the row "Mum" comes before the message "Sam: tell your mum I said hi". Words
 * such as "the" or "chat" count only when nothing else is asked for.
 */
export function wordScore(query: string, text: string): number {
  const all = tokens(query).map(stem);
  const asked = all.filter((t) => !STOP.has(t));
  const want = asked.length > 0 ? asked : all;
  const have = tokens(text).map(stem);
  if (want.length === 0 || have.length === 0) return 0;
  const found = want.reduce((sum, w) => sum + Math.max(0, ...have.map((h) => meet(w, h))), 0) / want.length;
  if (found === 0) return 0;
  const said = have.filter((h) => want.some((w) => meet(w, h) > 0)).length / have.length;
  return found * (0.7 + 0.3 * said);
}

export interface Narrowed<T> {
  shown: T[];
  /** Items left out: of the asked kind but further from what she is after, or of another kind. */
  more: number;
}

/**
 * The items to show for `{ query, kind }`, closest first. `scores`, one per item, are the encoder's
 * when there is one; shared words are added on top, so an exact name is never ranked under a
 * loose likeness. With no query, the kind alone filters and the order is kept, up to `max`.
 */
export function narrow<T extends { kind: string; text: string }>(
  items: readonly T[],
  opts: { query?: string; kind?: LookKind; scores?: readonly number[] | null; max?: number },
): Narrowed<T> {
  const max = opts.max ?? SHORT;
  const kept = items.map((item, i) => ({ item, i })).filter(({ item }) => ofKind(item.kind, opts.kind));
  const query = opts.query?.trim() ?? '';
  if (query === '') {
    const shown = kept.slice(0, max).map(({ item }) => item);
    return { shown, more: items.length - shown.length };
  }
  const scored = kept.map(({ item, i }) => ({
    item,
    i,
    s: (opts.scores?.[i] ?? 0) + wordScore(query, `${item.text} ${item.kind}`),
  }));
  scored.sort((a, b) => b.s - a.s || a.i - b.i);
  const shown = scored.slice(0, max).map(({ item }) => item);
  return { shown, more: items.length - shown.length };
}

/** The line under a narrowed look, saying what was left out. An observation, not advice. */
export function moreLine(more: number, query: string | undefined): string | null {
  if (more <= 0) return null;
  const q = query?.trim() ?? '';
  return `${more} more item${more === 1 ? ' was' : 's were'} read there${q === '' ? ', of other kinds' : `, less like ${JSON.stringify(q)}`}.`;
}
