/**
 * Sentiment classification (emotions.md §4.4).
 *
 * A second, cheap, non-streaming model call on the user's message, made during the pre-reply
 * pass so that how they spoke to her shapes the reply they get, not the one after it. Its
 * result is the `sentiment` field the emotion engine has always scored and nothing has ever
 * set.
 *
 * Three properties matter more than accuracy here, because this sits on the latency path of
 * every message and its output only tints a mood:
 *
 *   It never throws. A provider that is down, slow, or returning nonsense yields `neutral`.
 *   A failed mood reading must not cost the user their turn.
 *
 *   It is bounded in time. A local 3B model can stall; `TIMEOUT_MS` caps how long a message
 *   waits before Navi answers it, and expiry is just another route to `neutral`.
 *
 *   It fails towards `neutral`. Of the three labels that is the only one that moves nothing,
 *   so an unparseable answer costs the relationship nothing in either direction.
 *
 * The prompt is in `src/prompt/sentiment.ts` (NAV-85), along with why this is not the router
 * NAV-83 deleted.
 *
 * NAV-95 widened it from one label to two, and the *shape* of that change is the interesting
 * part. The obvious way to ask a model for two things is structured output, which a local 3B
 * model cannot be relied on to produce. So the answer space is still two bare words from two
 * fixed vocabularies, and each is parsed independently: a model that manages only "kind" gets
 * the default clarity rather than nothing at all. The rule engine stays the primary path and
 * this remains an enhancement on top of it — a malformed appraisal is indistinguishable, to
 * everything downstream, from a turn where nobody was rude and the request made sense.
 */

import type { Provider } from './client.js';
import { SENTIMENT_INSTRUCTIONS, sentimentPrompt } from '../prompt/sentiment.js';
import type { Sentiment } from '../shared/emotion.js';

/**
 * How long a message may wait on its mood reading before Navi answers it anyway.
 *
 * The whole call is one word out of a small model, so this is generous rather than tight; it
 * exists to bound the worst case, not the normal one. Every message pays it when the provider
 * is unreachable-but-hanging, which is why it is not larger.
 */
export const TIMEOUT_MS = 2500;

/** Enough for two words plus whatever punctuation a small model insists on adding. */
const MAX_TOKENS = 12;

const LABELS: readonly Sentiment[] = ['kind', 'mean', 'neutral'];

/**
 * How clearly the message said what it wanted.
 *
 * `session.ts` has carried `intentClear: true` hardcoded since the port began, with a comment
 * saying NAV-95's appraisal was the seam that would fill it in. This is that seam. Courage —
 * "how well you feel you understand what they want" — has been scoring a constant ever since,
 * which is why she has never once felt lost.
 */
export type Clarity = 'clear' | 'vague';

const CLARITIES: readonly Clarity[] = ['clear', 'vague'];

export interface Appraisal {
  sentiment: Sentiment;
  clarity: Clarity;
  /** Set when there was no reading at all, so "clear" here is a default and earns nothing. */
  unread?: true;
}

/** What a turn is scored as when there was no reading: clear and neutral, and it moves nothing. */
export const NO_READING: Appraisal = { sentiment: 'neutral', clarity: 'clear', unread: true };

/**
 * Reads a label out of the model's reply.
 *
 * Two stages, because "reply with one word" is advice a 3B model takes loosely. An exact match
 * on the stripped reply wins; failing that, a single label mentioned as a whole word wins. Two
 * different labels in one reply is not a reading, it is a model thinking out loud, and that is
 * `neutral` like anything else unrecognised.
 */
export function parseSentiment(raw: string): Sentiment {
  return readSentiment(raw) ?? 'neutral';
}

/** The tone word, or undefined when the reply did not give one. */
function readSentiment(raw: string): Sentiment | undefined {
  const stripped = raw.toLowerCase().replace(/[^a-z]/g, '');
  for (const label of LABELS) {
    if (stripped === label) return label;
  }

  const mentioned = new Set(
    [...raw.toLowerCase().matchAll(/\b(kind|mean|neutral)\b/g)].map((m) => m[1] as Sentiment),
  );
  const only = [...mentioned];
  return only.length === 1 ? only[0]! : undefined;
}

/**
 * Reads the clarity word, independently of the tone word.
 *
 * Independently is the point. Requiring both to be present and in order would mean a model that
 * answered "kind" — which a 3B model does, often — threw away a reading that was perfectly good
 * on the axis it did answer. Two labels at once is a model thinking out loud, and that is
 * `clear` like anything else unrecognised: the default that moves nothing.
 */
export function parseClarity(raw: string): Clarity {
  return readClarity(raw) ?? 'clear';
}

/** The clarity word, or undefined when the reply did not give one. */
function readClarity(raw: string): Clarity | undefined {
  const mentioned = new Set(
    [...raw.toLowerCase().matchAll(/\b(clear|vague)\b/g)].map((m) => m[1] as Clarity),
  );
  const only = [...mentioned];
  return only.length === 1 ? only[0]! : undefined;
}

/**
 * Both axes, each parsed on its own terms. A reply that gave neither word is no reading at all,
 * which the engine treats as moving nothing (emotions.md §4.2).
 */
export function parseAppraisal(raw: string): Appraisal {
  const sentiment = readSentiment(raw);
  const clarity = readClarity(raw);
  if (sentiment === undefined && clarity === undefined) return NO_READING;
  return { sentiment: sentiment ?? 'neutral', clarity: clarity ?? 'clear' };
}

export interface ClassifyOptions {
  provider: Provider;
  /** Ideally a small fast model. Falls back to the turn's own model when none is configured. */
  model: string;
  message: string;
  timeoutMs?: number;
  /** The turn's own abort signal, so cancelling a message also cancels its mood reading. */
  signal?: AbortSignal;
}

/**
 * The appraisal, both axes.
 *
 * `classifySentiment` below is kept as the one-axis view of the same call, because a caller that
 * only wants the tone should not have to know there is a second word.
 */
export async function appraise(opts: ClassifyOptions): Promise<Appraisal> {
  if (opts.message.trim() === '') return NO_READING;

  const timer = new AbortController();
  const timeout = setTimeout(() => timer.abort(), opts.timeoutMs ?? TIMEOUT_MS);
  const onOuterAbort = (): void => timer.abort();
  opts.signal?.addEventListener('abort', onOuterAbort, { once: true });

  try {
    const reply = await opts.provider.complete({
      system: SENTIMENT_INSTRUCTIONS,
      user: sentimentPrompt(opts.message),
      model: opts.model,
      // A classification wants the same answer every time for the same message.
      temperature: 0,
      maxTokens: MAX_TOKENS,
      signal: timer.signal,
    });

    return parseAppraisal(reply);
  } catch {
    // Unreachable, timed out, cancelled, or shaped unlike any completion this understands.
    // All of them mean the same thing here: no reading, so no change.
    return NO_READING;
  } finally {
    clearTimeout(timeout);
    opts.signal?.removeEventListener('abort', onOuterAbort);
  }
}

export async function classifySentiment(opts: ClassifyOptions): Promise<Sentiment> {
  return (await appraise(opts)).sentiment;
}
