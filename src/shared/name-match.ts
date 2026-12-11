/**
 * Finding an item on screen by what it is called (11 December 2026).
 *
 * Asked to "click DMs in Slack" she chose where to look before she could choose what to click, and
 * chose the Dock. Here she names the item and this finds it among what macOS can name on screen:
 * the way a person types a few letters into Spotlight. It matches the words she gave against the
 * words on screen and nothing else: there is no list of words that mean something.
 */

export interface Named {
  /** What it is, as a look says it: `button`, `dock icon`, `Safari menu item`. */
  kind: string;
  /** What it says. */
  text: string;
}

/** Lower case, accents and punctuation gone, single spaces. */
export function plain(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** `words` holds `part` as a run of whole words. */
function holds(words: readonly string[], part: readonly string[]): boolean {
  if (part.length === 0 || part.length > words.length) return false;
  for (let i = 0; i + part.length <= words.length; i++) {
    if (part.every((w, j) => words[i + j] === w)) return true;
  }
  return false;
}

/** The ways an item may be said: its text, its text with its kind ("save button"), and its text without an aside in brackets or after a comma. */
function forms(item: Named): string[] {
  const text = plain(item.text);
  const kind = plain(item.kind);
  const short = plain(item.text.replace(/\([^)]*\)/g, ' ').split(',')[0] ?? '');
  const out = new Set<string>([text, `${text} ${kind}`, short, `${short} ${kind}`]);
  // "the Slack icon" for a dock icon, "the File menu" for a Safari menu: the last word of the kind.
  const last = kind.split(' ').at(-1) ?? '';
  if (last !== '') { out.add(`${text} ${last}`); out.add(`${short} ${last}`); }
  out.delete('');
  return [...out].filter((f) => f.trim() !== '');
}

/** 3: the same words. 2: one holds the other as whole words. 1: the name is part of a word. 0: nothing alike. */
export function likeness(name: string, item: Named): number {
  const q = plain(name);
  if (q === '' || plain(item.text) === '') return 0;
  const qWords = q.split(' ');
  let best = 0;
  for (const form of forms(item)) {
    if (form === q) return 3;
    const words = form.split(' ');
    // "DMs" in "DMs, 3 unread"; "the DMs button" around "DMs button". A lone letter matches nothing longer.
    if (holds(words, qWords) || (form.length >= 3 && holds(qWords, words))) best = Math.max(best, 2);
    else if (q.length >= 3 && form.includes(q)) best = Math.max(best, 1);
  }
  return best;
}

/** Text that is only there to be read: a control with the same name is what a click means. */
const READ_ONLY = new Set(['text', 'window title']);

/**
 * The items the name fits best. One: that is it. Several: they are as alike as each other, and
 * which one is meant is not something this can know. None: nothing on screen is called that.
 */
export function matchByName<T extends Named>(name: string, items: readonly T[]): T[] {
  const scored = items.map((item) => ({ item, score: likeness(name, item) })).filter((s) => s.score > 0);
  if (scored.length === 0) return [];
  const top = Math.max(...scored.map((s) => s.score));
  const best = scored.filter((s) => s.score === top).map((s) => s.item);
  const controls = best.filter((i) => !READ_ONLY.has(i.kind));
  return controls.length > 0 ? controls : best;
}
