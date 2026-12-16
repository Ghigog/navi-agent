/**
 * Small text helpers shared by anything that has to reason about words or size.
 *
 * They were in two places before NAV-93 — the tokeniser in `emotion.ts`, the token estimate in
 * `prompt/inspector.ts` — and the memory store needs both. Two copies of a stopword list is how
 * two parts of a system quietly disagree about what a word is.
 */

/**
 * Rough token count.
 *
 * Four characters per token, which is close enough for English prose and is not close for code
 * or for a language that is not English. It is used to *enforce budgets*, where being roughly
 * right and always available beats being exactly right and needing a tokeniser per model — the
 * budgets themselves have slack in them for this reason.
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/**
 * Emoji, and their modifiers (variation selectors, ZWJ joins, skin tones, keycaps, flags).
 *
 * Her dialogue does not carry them — on screen or spoken, see `speech.ts` — so this is applied
 * to the model's own text, not just what a synthesiser reads aloud. Her other emoji, the ones
 * that float beside her body on an emotion change (`shared/emoji.ts`), are a separate, specified
 * channel and untouched by this.
 */
const EMOJI = /\p{Extended_Pictographic}(?:‍\p{Extended_Pictographic})*️?|\p{Regional_Indicator}{2}|[0-9#*]️?⃣/gu;

export function stripEmoji(text: string): string {
  return text.replace(EMOJI, '');
}

/**
 * Their words said back as the start of her reply ("Open my chat with Jamila in Slack. I see…",
 * 16 Dec 2026): e2b echoes what it was asked, and it reads as her speaking as them. Only their
 * whole message, at the very start; nothing else she says is touched.
 */
export function dropEcho(reply: string, asked: string): string {
  const a = asked.trim().replace(/[.!?]+$/, '');
  if (a.length < 8) return reply;
  const r = reply.trimStart();
  if (!r.toLowerCase().startsWith(a.toLowerCase())) return reply;
  const rest = r.slice(a.length).replace(/^[\s.!?,:;"'\u201d]+/, '');
  return rest === '' ? reply : rest;
}

const QUOTE_PAIRS: ReadonlyArray<readonly [string, string]> = [['"', '"'], ['\u201c', '\u201d'], ["'", "'"], ['\u2018', '\u2019']];

/**
 * Her whole reply wrapped in quotation marks, as a line in a script ("That was a bit sudden.",
 * 16 Dec 2026, after a touch turn) comes out without them: she says it, she does not quote it.
 * Quotes inside a reply stay.
 */
export function unquoteWhole(text: string): string {
  const t = text.trim();
  for (const [open, close] of QUOTE_PAIRS) {
    if (t.length > 2 && t.startsWith(open) && t.endsWith(close)) {
      const inner = t.slice(open.length, t.length - close.length);
      if (!inner.includes(open) && !inner.includes(close)) return inner.trim();
    }
  }
  return text;
}

/**
 * Words too common to mean anything about topical overlap. Short, on purpose: this is a rough
 * measure and a long stopword list would imply a precision it does not have.
 */
export const STOPWORDS = new Set([
  'the', 'and', 'for', 'you', 'your', 'that', 'this', 'with', 'was', 'are', 'have', 'has',
  'can', 'but', 'not', 'what', 'when', 'where', 'why', 'how', 'who', 'from', 'about', 'into',
  'they', 'them', 'there', 'then', 'than', 'get', 'got', 'just', 'like', 'some', 'any', 'all',
  'its', "it's", 'his', 'her', 'him', 'she', 'their', 'our', 'were', 'been', 'being', 'does',
  'did', 'doing', 'would', 'could', 'should', 'will', 'one', 'two', 'now', 'out', 'off',
]);

export const words = (s: string): string[] => s.toLowerCase().match(/[a-z0-9']+/g) ?? [];

/** The words worth matching on: long enough to mean something, and not a stopword. */
export const keywords = (s: string): Set<string> =>
  new Set(words(s).filter((w) => w.length > 2 && !STOPWORDS.has(w)));
