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
    // WhatsApp's running name starts with an invisible left-to-right mark (U+200E) and its folder's
    // does not, so its Dock icon was never found to fly to (12 December 2026). Format characters go.
    .replace(/\p{Cf}/gu, '')
    .trim()
    .toLowerCase()
    .replace(/\.app$/, '')
    .replace(/^(a new|the|an|a|new)\s+/, '')
    .replace(/\s+(app|window)$/, '')
    .replace(/\s+/g, ' ');
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A name with only its letters and digits: "Tail-scale" and "tail scale" are "tailscale". */
function compact(name: string): string {
  return normaliseApp(name).replace(/[^a-z0-9]/g, '');
}

/** Edits between two short strings (insert, delete, change). */
function distance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  return prev[b.length]!;
}

/**
 * Names that look like what they said, for a "nothing called that" result to report as what she
 * sees: close in spelling, or sharing its first letters. At most three, closest first.
 */
export function similarApps(said: string, names: readonly string[]): string[] {
  const want = compact(said);
  if (want.length < 3) return [];
  return [...new Set(names)]
    .map((n) => ({ n, c: compact(n) }))
    .filter(({ c }) => c !== '' && (c.startsWith(want.slice(0, 4)) || want.startsWith(c.slice(0, 4)) || distance(c, want) <= Math.max(2, Math.floor(want.length / 4))))
    .sort((x, y) => distance(x.c, want) - distance(y.c, want))
    .slice(0, 3)
    .map(({ n }) => n);
}

/** Several names, the one closest in spelling to what they said first. */
export function closestFirst(said: string, names: readonly string[]): string[] {
  const want = compact(normaliseApp(said));
  return [...names].sort((x, y) => distance(compact(normaliseApp(x)), want) - distance(compact(normaliseApp(y)), want));
}

/**
 * How sure she is (her Courage and Power High), for a choice code makes for her among several
 * that fit (Nico, 10 December 2026). Courage High: she takes one herself rather than being handed
 * the list. Power High: the closest; Power Low: any of them, so she may take a worse one.
 */
export interface Sure { courage: boolean; power: boolean }

/** Which of several to take, or null when she is not sure enough to take one. */
export function takeOne<T>(ranked: readonly T[], sure: Sure | undefined, random: () => number = Math.random): T | null {
  if (sure?.courage !== true || ranked.length === 0) return null;
  return sure.power ? ranked[0]! : ranked[Math.floor(random() * ranked.length)]!;
}

export function pickApp(said: string, names: readonly string[]): Pick {
  const want = normaliseApp(said);
  if (want === '') return null;
  const unique = [...new Set(names)];

  const exact = unique.filter((n) => normaliseApp(n) === want);
  if (exact.length > 0) return { name: exact[0]! };

  // The same letters, however spaced or hyphenated: speech gives "tail scale" and "tail-scale"
  // for Tailscale (owner's log, 10 Dec 2026).
  const joined = compact(want);
  const same = joined === '' ? [] : unique.filter((n) => compact(n) === joined);
  if (same.length === 1) return { name: same[0]! };
  if (same.length > 1) return { ambiguous: same.sort() };

  const words = new RegExp(`(^|[^a-z0-9])${want.split(' ').map(escape).join('[^a-z0-9]+')}($|[^a-z0-9])`);
  const close = unique.filter((n) => words.test(normaliseApp(n)));
  if (close.length === 1) return { name: close[0]! };
  if (close.length > 1) return { ambiguous: close.sort() };
  return null;
}
