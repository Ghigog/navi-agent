/**
 * Which app they meant, from what they called it. Pure, so the matching runs under test without a
 * Mac: `main/apps.ts` lists what is installed or running and asks here which one "chrome" is.
 *
 * An exact name wins ("Notes" over "Sticky Notes"). Otherwise a name that contains every word they
 * said, in order, as whole words ("chrome" is "Google Chrome"). Two such names is a question for
 * them, never a guess: opening or quitting the wrong app is worse than asking.
 */

export type Pick = { name: string } | { ambiguous: string[] } | null;

/** "the Google Chrome.app", "google  chrome" and "a Google Chrome window" are the same name. */
export function normaliseApp(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/\.app$/, '')
    .replace(/^(a new|the|an|a|new)\s+/, '')
    .replace(/\s+(app|window)$/, '')
    .replace(/\s+/g, ' ');
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function pickApp(said: string, names: readonly string[]): Pick {
  const want = normaliseApp(said);
  if (want === '') return null;
  const unique = [...new Set(names)];

  const exact = unique.filter((n) => normaliseApp(n) === want);
  if (exact.length > 0) return { name: exact[0]! };

  const words = new RegExp(`(^|[^a-z0-9])${want.split(' ').map(escape).join('[^a-z0-9]+')}($|[^a-z0-9])`);
  const close = unique.filter((n) => words.test(normaliseApp(n)));
  if (close.length === 1) return { name: close[0]! };
  if (close.length > 1) return { ambiguous: close.sort() };
  return null;
}
