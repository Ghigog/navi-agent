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
/** The most lines of a page in one look. */
export const PAGE_LINES = 40;
/** The most text of a page in one look, as `read_web_page` gives of a page it fetched. */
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

/** Joins runs as the page had them: no space put in beside punctuation, one put between two words. */
function join(texts: readonly string[]): string {
  let out = '';
  for (const t of texts) out += wordy(out.at(-1)) && wordy(t[0]) ? ` ${t}` : t;
  return out.replace(/\s+/g, ' ').trim();
}

/**
 * Runs to lines. Text and the links inside it, in one container, are one line of text. Links with
 * no text between them (a menu, a list of files) stay a line each, so each can be clicked; so does
 * everything else.
 */
export function pageLines(runs: readonly PageRun[]): PageLine[] {
  const lines: PageLine[] = [];
  let i = 0;
  while (i < runs.length) {
    const run = runs[i]!;
    if (!INLINE.includes(run.kind)) {
      lines.push({ kind: run.kind, text: join([run.text]), rect: run.frame });
      i++;
      continue;
    }
    let j = i;
    while (j < runs.length && runs[j]!.block === run.block && INLINE.includes(runs[j]!.kind)) j++;
    const group = runs.slice(i, j);
    if (group.some((r) => r.kind === 'text')) {
      lines.push({ kind: 'text', text: join(group.map((r) => r.text)), rect: group.map((r) => r.frame).reduce(union) });
    } else {
      for (const r of group) lines.push({ kind: 'link', text: join([r.text]), rect: r.frame });
    }
    i = j;
  }
  return lines.filter((l) => l.text !== '');
}

/** Whether any of a line shows inside the page's place on screen. */
export function shows(rect: Rect, view: Rect): boolean {
  if (rect.width <= 0 || rect.height <= 0) return false;
  return rect.x < view.x + view.width && rect.x + rect.width > view.x && rect.y < view.y + view.height && rect.y + rect.height > view.y;
}

/**
 * Where reading starts: the first line that is not wholly above what shows, so a page scrolled
 * down is read from where it is scrolled to. Lines with no place (hidden ones) do not count.
 */
export function pageStart(lines: readonly PageLine[], view: Rect): number {
  const at = lines.findIndex((l) => l.rect.height > 0 && l.rect.y + l.rect.height > view.y);
  return at < 0 ? 0 : at;
}

/** The lines one look carries from `start`: at most `PAGE_LINES`, and `PAGE_CHARS` of text. */
export function pageWindow(lines: readonly PageLine[], start: number): PageLine[] {
  const out: PageLine[] = [];
  let chars = 0;
  for (const line of lines.slice(start)) {
    if (out.length >= PAGE_LINES) break;
    const all = Array.from(line.text);
    const text = all.length <= PAGE_LINE_CHARS ? line.text : `${all.slice(0, PAGE_LINE_CHARS - 1).join('').trimEnd()}…`;
    if (out.length > 0 && chars + text.length > PAGE_CHARS) break;
    out.push({ ...line, text });
    chars += text.length;
  }
  return out;
}
