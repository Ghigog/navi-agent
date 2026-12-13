/**
 * What is in front of them, as she glimpses it: the app and its window's title, never what is in
 * the window (9 December 2026).
 *
 * Asked "what do you think of this mockup?", she answered "I don't see any mockup. Could you show
 * it to me?" and did not look: nothing in her turn said anything was on their screen, so her small
 * model treated "this" like an attachment that had not arrived. With the front window named in her
 * block she looks on her own more often, and nothing tells her to: whether a glimpse is worth a
 * proper look is hers to decide.
 *
 * The title comes from the desktop's attention report, which carries it only when she may see the
 * screen. A title is untrusted screen text, so the fence markers come out and it is cut short.
 */

/** A glimpse older than this is not what is in front of them now. */
export const IN_FRONT_FRESH_MS = 2 * 60_000;
/** The most of a window title she is told. */
export const IN_FRONT_TITLE_MAX = 80;

export interface Glimpse {
  app: string;
  title?: string | undefined;
}

/** Her one line about it, '' when there is nothing to say. */
export function inFrontLine(glimpse: Glimpse | null | undefined): string {
  const clean = (text: string | undefined, max: number): string =>
    (text ?? '').replace(/\(RIGHT_NOW:|:RIGHT_NOW\)|["\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();
  const app = clean(glimpse?.app, 60);
  if (app === '') return '';
  const title = clean(glimpse?.title, IN_FRONT_TITLE_MAX);
  return title === '' ? `In front of them: ${app}.` : `In front of them: ${app}, "${title}".`;
}
