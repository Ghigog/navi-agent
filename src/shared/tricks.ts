/**
 * Tricks: what worked, kept so she can do it again (memory.md).
 *
 * She is not given a skill for every phrasing of every wish. When a request ends with her tools
 * having worked, what they asked and what she called is kept as an ordinary memory. The next time
 * something close to it is asked, she is shown it before she replies. That is how she grows: from
 * what she has done, not from a list written ahead of time.
 *
 * Tricks are kept in a short list of their own (`tricks.json`), so they never crowd what she knows
 * about her person out of her memory. The list holds the most recently used; one that is never
 * handed back falls off the end, and one they correct is forgotten at once.
 *
 * It is handed back only for a request that shares most of its words with the one it came from,
 * and the line quotes that request, so she can see when this one is different: "close Safari" is
 * not "close all my windows".
 *
 * A trick starts unconfirmed. She did it, but nobody has said it was what they wanted. Their answer
 * after she checks confirms it or drops it (emotions.md §4.3, "Skills she checks"); if they move on
 * without answering it stays unconfirmed, and she checks again the next time.
 *
 * Pure.
 */

/** How a trick's text begins. What makes a memory a trick. */
export const TRICK_LEAD = 'For "';
const TRICK = /^For "([^"]+)" this worked: (.+)\.$/;

/** The most calls a trick holds. A longer run is a task, not a trick. */
export const MAX_TRICK_CALLS = 3;
/** The most of the request and of each argument that is kept. */
export const TRICK_ASKED_MAX = 70;
export const TRICK_ARG_MAX = 30;
/** How much of the two requests' words must be shared for a trick to be handed back. */
export const TRICK_MATCH = 0.6;

export interface Call {
  name: string;
  args: Record<string, unknown>;
}

const flat = (text: string, max: number): string => {
  const one = text.replace(/\s+/g, ' ').replace(/["“”]/g, "'").trim();
  return one.length <= max ? one : `${one.slice(0, max - 1).trimEnd()}…`;
};

/** A call as words: `close_window(app: Terminal)`. */
export function callWords(call: Call): string {
  const args = Object.entries(call.args)
    .filter(([, v]) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')
    .map(([k, v]) => `${k}: ${flat(String(v), TRICK_ARG_MAX)}`);
  return `${call.name}(${args.join(', ')})`;
}

/** The trick for a request and the calls that worked, or '' when there is nothing worth keeping. */
export function trickText(asked: string, calls: readonly Call[]): string {
  const said = flat(asked, TRICK_ASKED_MAX).replace(/[.\s]+$/, '');
  if (said === '' || calls.length === 0 || calls.length > MAX_TRICK_CALLS) return '';
  return `${TRICK_LEAD}${said}" this worked: ${calls.map(callWords).join(', then ')}.`;
}

export const isTrick = (text: string): boolean => TRICK.test(text);

/** The request a trick came from, or null when the text is not a trick. */
export function trickAsked(text: string): string | null {
  return TRICK.exec(text)?.[1] ?? null;
}

/** The words of a request that carry it: lower case, letters and digits, the smallest ones dropped. */
function wordsOf(text: string): Set<string> {
  return new Set(text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2));
}

/** How alike two requests are, 0 to 1: the words they share over the words either has. */
export function alike(a: string, b: string): number {
  const x = wordsOf(a);
  const y = wordsOf(b);
  if (x.size === 0 || y.size === 0) return 0;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared++;
  return shared / (x.size + y.size - shared);
}

/** The trick that best fits a request among these memories, or undefined when none is close enough. */
export function findTrick(asked: string, texts: readonly string[]): string | undefined {
  let best: { text: string; score: number } | undefined;
  for (const text of texts) {
    const from = trickAsked(text);
    if (from === null) continue;
    const score = alike(asked, from);
    if (score >= TRICK_MATCH && (best === undefined || score > best.score)) best = { text, score };
  }
  return best?.text;
}

/** A confirmed trick as she is shown it before she replies, when she is sure enough to just do it. */
export function trickLine(text: string): string {
  return `You have done this before. ${text} If they are asking for the same thing, do that.`;
}

/** The end of every line that asks her to act first and check after. */
export const CHECK_AFTER = 'then ask them if that is what they wanted.';

/**
 * A trick she is to check after doing: one they never confirmed, or a confirmed one when her
 * Courage is Low.
 */
export function checkTrickLine(text: string, confirmed: boolean): string {
  return confirmed
    ? `You have done this before. ${text} If they are asking for the same thing, do that, ${CHECK_AFTER}`
    : `You did this once before, and they never said if it was right. ${text} If they are asking for the same thing, do that, ${CHECK_AFTER}`;
}

// --- The list ----------------------------------------------------------------------------------

export interface Trick {
  text: string;
  /** When it was learned or last handed back. */
  at: number;
  /** They said it was what they wanted. Absent or false, she has done it but nobody has said. */
  confirmed?: boolean;
}

/** A trick handed back for a request: its text, and whether they ever confirmed it. */
export interface FoundTrick {
  text: string;
  confirmed: boolean;
}

/** At most this many are kept: the most recently learned or used. */
export const MAX_TRICKS = 40;

/**
 * The list with this trick learned. The same request again replaces what was kept for it, and
 * keeps its confirmation when she did the very same thing again: doing it is not a new answer.
 */
export function learnTrick(tricks: readonly Trick[], text: string, now: number): Trick[] {
  const asked = trickAsked(text);
  if (asked === null) return [...tricks];
  const same = (t: Trick): boolean => (trickAsked(t.text) ?? '').toLowerCase() === asked.toLowerCase();
  const confirmed = tricks.some((t) => same(t) && t.text === text && t.confirmed === true);
  const rest = tricks.filter((t) => !same(t));
  return [...rest, { text, at: now, ...(confirmed ? { confirmed } : {}) }].sort((a, b) => a.at - b.at).slice(-MAX_TRICKS);
}

/** The list with this trick confirmed and marked used. A text not in the list changes nothing. */
export function confirmTrick(tricks: readonly Trick[], text: string, now: number): Trick[] {
  return tricks.map((t) => (t.text === text ? { ...t, at: now, confirmed: true } : t));
}

/** The newest trick they never confirmed, for a check-in to ask about. Undefined when there is none. */
export function newestUnconfirmed(tricks: readonly Trick[]): string | undefined {
  return [...tricks].sort((a, b) => b.at - a.at).find((t) => t.confirmed !== true)?.text;
}

export function forgetTrick(tricks: readonly Trick[], text: string): Trick[] {
  return tricks.filter((t) => t.text !== text);
}

/** The best trick for a request, and the list with it marked used. Undefined when none fits. */
export function useTrick(tricks: readonly Trick[], asked: string, now: number): { text: string; confirmed: boolean; tricks: Trick[] } | undefined {
  const text = findTrick(asked, tricks.map((t) => t.text));
  if (text === undefined) return undefined;
  const confirmed = tricks.some((t) => t.text === text && t.confirmed === true);
  return { text, confirmed, tricks: tricks.map((t) => (t.text === text ? { ...t, at: now } : t)) };
}

/** Reads a stored list back, dropping anything that is not a trick. */
export function coerceTricks(stored: unknown): Trick[] {
  if (!Array.isArray(stored)) return [];
  return stored.flatMap((t): Trick[] => {
    if (t === null || typeof t !== 'object') return [];
    const d = t as Record<string, unknown>;
    return typeof d['text'] === 'string' && isTrick(d['text']) && typeof d['at'] === 'number' && Number.isFinite(d['at'])
      ? [{ text: d['text'], at: d['at'], ...(d['confirmed'] === true ? { confirmed: true } : {}) }]
      : [];
  }).slice(-MAX_TRICKS);
}
