/**
 * A web page as lines to read (12 December 2026).
 *
 * The helper hands over a page as runs in the page's own order: a paragraph with a link in it is
 * three runs with the same `block`. Here they become lines again, and the place to start reading
 * is found. Pure: no helper, no screen.
 */

import type { Rect } from './capture.js';

export interface PageRun {
  kind: string;
  text: string;
  level?: number | null | undefined;
  frame: Rect;
  block: number;
}

export interface PageLine {
  kind: string;
  text: string;
  rect: Rect;
}

/** The most of one line she is shown: a paragraph, not a label. */
export const PAGE_LINE_CHARS = 400;
/** The most lines of a page that ride on one look, after the window's own items. */
export const PAGE_LINES = 30;
/**
 * The most text of a page on one look, as `read_web_page` gives of a page it fetched. Each 4
 * characters is about a token she reads again; at 1,000 a Wikipedia article in Safari ran out on
 * the notes and captions above its first paragraph.
 */
export const PAGE_CHARS = 1500;

const INLINE: readonly string[] = ['text', 'link'];

const union = (a: Rect, b: Rect): Rect => {
  if (a.width <= 0 || a.height <= 0) return b;
  if (b.width <= 0 || b.height <= 0) return a;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
};

const wordy = (c: string | undefined): boolean => c !== undefined && /[\p{L}\p{N}]/u.test(c);

/** Whether two places share a row of the screen. */
const sameRow = (a: Rect, b: Rect): boolean => a.height > 0 && b.height > 0 && a.y < b.y + b.height && b.y < a.y + a.height;

/** How far apart, in points, two runs on a row must be for a space to have been between them. */
const SPACE_GAP = 2;
/** How near, in points, the next run starts for it to be the same sentence going on. */
const NEXT_GAP = 8;

/**
 * Joins runs as the page had them: no space put in beside punctuation, one put between two words,
 * and one where the page left a gap (a run of only spaces is not handed over, so "7 hours ago"
 * and "| 164 comments" came out as "7 hours ago| 164 comments").
 */
function join(runs: ReadonlyArray<{ text: string; frame: Rect }>): string {
  let out = '';
  let last: Rect | null = null;
  for (const r of runs) {
    const touching = !/\s$/.test(out) && !/^\s/.test(r.text) && out !== '';
    const apart = last !== null && sameRow(last, r.frame) && r.frame.x - (last.x + last.width) >= SPACE_GAP;
    out += touching && ((wordy(out.at(-1)) && wordy(r.text[0])) || apart) ? ` ${r.text}` : r.text;
    last = r.frame;
  }
  return out.replace(/\s+/g, ' ').trim();
}

/**
 * Whether `next` carries on the line `prev` is in. The same container does; so does a run that
 * starts on the same row right where the last one stopped, because Chrome gives a bold word or a
 * span a container of its own ("Accessibility" in one, " is the design of…" in the next).
 */
function carriesOn(prev: PageRun, next: PageRun): boolean {
  if (prev.block === next.block) return true;
  // The page's own space or comma between them says it is one sentence. Without one, a date in
  // the next cell of a table, right-aligned over a cut-off link, was glued on: "(#19667)4 days ago".
  const flows = /\s$/.test(prev.text) || /^[\s,.;:!?)\]]/.test(next.text);
  return flows && sameRow(prev.frame, next.frame) && next.frame.x - (prev.frame.x + prev.frame.width) <= NEXT_GAP;
}

/**
 * Links the page cut one phrase into ("fix (", "#12", ")"): nothing between them, not even a gap,
 * and the page's own space or bracket at the cut. Menu links that only sit side by side stay apart.
 */
const touches = (prev: PageRun, next: PageRun): boolean =>
  prev.block === next.block &&
  sameRow(prev.frame, next.frame) &&
  Math.abs(next.frame.x - (prev.frame.x + prev.frame.width)) < SPACE_GAP &&
  (/[\s(\[]$/.test(prev.text) || /^[\s,.;:!?)\]]/.test(next.text));

/** A list's own number or bullet on a line by itself ("1.", "•"): it says nothing. */
const MARKER = /^(\d{1,3}[.)]?|[^\p{L}\p{N}]{1,2})$/u;

/**
 * Runs to lines. Text and the links inside it are one line of text. Links with no text between
 * them (a menu, a list of files) stay a line each, so each can be clicked; so does everything else.
 * A line that only says again what the one before it said (a checkbox and its label) is left out.
 */
export function pageLines(runs: readonly PageRun[]): PageLine[] {
  const lines: PageLine[] = [];
  let i = 0;
  while (i < runs.length) {
    const run = runs[i]!;
    if (!INLINE.includes(run.kind)) {
      lines.push({ kind: run.kind, text: join([run]), rect: run.frame });
      i++;
      continue;
    }
    let j = i + 1;
    while (j < runs.length && INLINE.includes(runs[j]!.kind) && carriesOn(runs[j - 1]!, runs[j]!)) j++;
    const group = runs.slice(i, j);
    if (group.some((r) => r.kind === 'text')) {
      lines.push({ kind: 'text', text: join(group), rect: group.map((r) => r.frame).reduce(union) });
    } else {
      let k = 0;
      while (k < group.length) {
        let m = k + 1;
        while (m < group.length && touches(group[m - 1]!, group[m]!)) m++;
        const phrase = group.slice(k, m);
        lines.push({ kind: 'link', text: join(phrase), rect: phrase.map((r) => r.frame).reduce(union) });
        k = m;
      }
    }
    i = j;
  }
  // Said once: not a label after its own checkbox, and not the same thing in the same place again
  // (Safari hands over a table's rows twice).
  const seen = new Set<string>();
  return lines.filter((l, n) => {
    if (l.text === '' || (l.kind === 'text' && MARKER.test(l.text))) return false;
    if (n > 0 && l.kind === 'text' && lines[n - 1]!.text === l.text) return false;
    const key = `${l.kind}\u0000${l.text}\u0000${Math.round(l.rect.x)},${Math.round(l.rect.y)}`;
    if (l.rect.height > 0 && seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Whether any of a line shows inside the page's place on screen. */
export function shows(rect: Rect, view: Rect): boolean {
  if (rect.width <= 0 || rect.height <= 0) return false;
  return rect.x < view.x + view.width && rect.x + rect.width > view.x && rect.y < view.y + view.height && rect.y + rect.height > view.y;
}

/** How much of the text that shows must be in the prose's column for it to be the page's reading column. */
export const COLUMN_SHARE = 0.6;

function inColumn(r: Rect, col: { x: number; width: number }): boolean {
  const over = Math.min(r.x + r.width, col.x + col.width) - Math.max(r.x, col.x);
  return over >= Math.min(r.width, col.width) / 2;
}

/** A line of text this long is prose: where it sits is the column the page is read in. */
export const PROSE_CHARS = 80;

/**
 * The column the page's reading is in, from the longest line of prose that shows; null when none
 * does (a list of links, a form). A panel beside it, or one that stays put while the page scrolls,
 * is in the page's order but not in its reading: on a Wikipedia article 21 of the first 40 lines
 * were the Appearance panel's, and three screens down the read still started there.
 */
export function pageColumn(lines: readonly PageLine[], view: Rect): { x: number; width: number } | null {
  let best: PageLine | null = null;
  for (const l of lines) {
    if (l.kind !== 'text' || l.text.length < PROSE_CHARS || !shows(l.rect, view)) continue;
    if (best === null || l.text.length > best.text.length) best = l;
  }
  if (best === null) return null;
  const column = { x: best.rect.x, width: best.rect.width };
  // Only where most of what shows is in it. On a GitHub repository the one long sentence showing
  // is the description in the sidebar, and with that as the column every file row was left out.
  let inside = 0;
  let total = 0;
  for (const l of lines) {
    if (!shows(l.rect, view)) continue;
    total += l.text.length;
    if (inColumn(l.rect, column)) inside += l.text.length;
  }
  return inside >= total * COLUMN_SHARE ? column : null;
}


/**
 * What one look reads of a page: from the first line that shows, in the column its prose is in,
 * leaving out what shows beside that column. With nothing showing (a helper that gives no places)
 * it starts at the first line not wholly above the view.
 */
export function pageRead(all: readonly PageLine[], view: Rect, maxLines = PAGE_LINES, maxChars = PAGE_CHARS): { lines: PageLine[]; start: number; rest: number } {
  const column = pageColumn(all, view);
  const kept = column === null ? [...all] : all.filter((l) => !shows(l.rect, view) || inColumn(l.rect, column));
  const first = kept.findIndex((l) => shows(l.rect, view));
  const start = first >= 0 ? first : pageStart(kept, view);
  const lines = pageWindow(kept, start, maxLines, maxChars);
  return { lines, start, rest: kept.length - start - lines.length };
}

/**
 * Where reading starts: the first line that is not wholly above what shows, so a page scrolled
 * down is read from where it is scrolled to. Lines with no place (hidden ones) do not count.
 */
export function pageStart(lines: readonly PageLine[], view: Rect): number {
  const at = lines.findIndex((l) => l.rect.height > 0 && l.rect.y + l.rect.height > view.y);
  return at < 0 ? 0 : at;
}

/** The lines one look carries from `start`: at most `maxLines`, and `maxChars` of text. */
export function pageWindow(lines: readonly PageLine[], start: number, maxLines = PAGE_LINES, maxChars = PAGE_CHARS): PageLine[] {
  const out: PageLine[] = [];
  let chars = 0;
  for (const line of lines.slice(start)) {
    if (out.length >= maxLines) break;
    const all = Array.from(line.text);
    const text = all.length <= PAGE_LINE_CHARS ? line.text : `${all.slice(0, PAGE_LINE_CHARS - 1).join('').trimEnd()}…`;
    if (out.length > 0 && chars + text.length > maxChars) break;
    out.push({ ...line, text });
    chars += text.length;
  }
  return out;
}
