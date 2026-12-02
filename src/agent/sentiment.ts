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
 *
 * emotions.md §4.2 widened it again, to three words: tone, clarity and type. Type says what the
 * turn needs (a question needs knowledge, a request needs a skill, chat needs neither). Clarity is
 * parsed and kept, and drives nothing: no wording of the read caught a vague request (§11), so
 * Courage is judged from whether she had to ask (`readOutcome` below).
 */

import type { Provider } from './client.js';
import { SENTIMENT_INSTRUCTIONS, sentimentPrompt } from '../prompt/sentiment.js';
import type { Sentiment, TurnOutcome } from '../shared/emotion.js';

/**
 * How long a message may wait on its mood reading before Navi answers it anyway.
 *
 * The whole call is one word out of a small model, so this is generous rather than tight; it
 * exists to bound the worst case, not the normal one. Every message pays it when the provider
 * is unreachable-but-hanging, which is why it is not larger.
 */
export const TIMEOUT_MS = 2500;

/** Enough for three words plus whatever punctuation a small model insists on adding. */
const MAX_TOKENS = 14;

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

/**
 * What the message is (emotions.md §4.2): a question wants information, a request wants something
 * done, and chat (greetings, praise, insults, "ok") wants neither.
 */
export type MessageType = 'chat' | 'question' | 'request';

export interface Appraisal {
  sentiment: Sentiment;
  /** Kept, and used for nothing (§4.2). */
  clarity: Clarity;
  type: MessageType;
  /** Set when there was no reading at all, so the words here are defaults and earn nothing. */
  unread?: true;
}

/** What a turn is scored as when there was no reading: neutral chat, and it moves nothing. */
export const NO_READING: Appraisal = { sentiment: 'neutral', clarity: 'clear', type: 'chat', unread: true };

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
 * Reads the type word, independently of the other two. Two types at once is a model thinking out
 * loud, and that is `chat` like anything else unrecognised: the type that needs nothing.
 */
export function parseType(raw: string): MessageType {
  return readType(raw) ?? 'chat';
}

/** The type word, or undefined when the reply did not give one. */
function readType(raw: string): MessageType | undefined {
  const mentioned = new Set(
    [...raw.toLowerCase().matchAll(/\b(chat|question|request)\b/g)].map((m) => m[1] as MessageType),
  );
  const only = [...mentioned];
  return only.length === 1 ? only[0]! : undefined;
}

/**
 * All three words, each parsed on its own terms. A reply that gave none of them is no reading at
 * all, which the engine treats as moving nothing (emotions.md §4.2).
 */
export function parseAppraisal(raw: string): Appraisal {
  const sentiment = readSentiment(raw);
  const clarity = readClarity(raw);
  const type = readType(raw);
  if (sentiment === undefined && clarity === undefined && type === undefined) return NO_READING;
  return { sentiment: sentiment ?? 'neutral', clarity: clarity ?? 'clear', type: type ?? 'chat' };
}

/** What `readOutcome` needs of what the turn visibly did (`session.ts`). */
export type SeenTurn = Pick<
  TurnOutcome,
  'skillsWorked' | 'skillsFailed' | 'lookupsFound' | 'lookupsEmpty' | 'savedToMemory' | 'askedQuestion'
>;

/**
 * What the read adds to a turn's outcome, once the turn has been seen (emotions.md §4.2, §4.3).
 *
 *   Manner is the tone word. It reaches the Love Meter and the manner reaction, nothing else.
 *   A question needed knowledge. A request needed a skill, and so did any turn where a skill
 *   other than memory and notes ran, whatever the read said: one word cannot say "both", and
 *   "What's on my calendar tomorrow?" comes back as a question.
 *   Courage is judged from what she did. She had to ask when her reply asked something
 *   (`asksQuestion`) and no skill of any kind ran. Otherwise she went ahead.
 *   Chat is not judged at all: a greeting, a compliment or an insult gave her nothing to
 *   understand, so replying to it earns no Courage, and a question back at it is conversation.
 *
 * With no reading the turn is neutral chat: it needed nothing, and Courage is not judged.
 */
export function readOutcome(
  appraisal: Appraisal,
  seen: SeenTurn,
): Pick<TurnOutcome, 'manner' | 'clarity' | 'needsKnowledge' | 'needsSkill' | 'asked'> {
  const skillRan = (seen.skillsWorked ?? 0) > 0 || (seen.skillsFailed ?? 0) > 0;
  const anyRan = skillRan || (seen.lookupsFound ?? 0) > 0 || (seen.lookupsEmpty ?? 0) > 0 || seen.savedToMemory === true;
  const needs = { needsKnowledge: appraisal.type === 'question', needsSkill: appraisal.type === 'request' || skillRan };
  if (appraisal.unread) return { manner: 'neutral', ...needs };
  return {
    manner: appraisal.sentiment,
    clarity: appraisal.clarity,
    ...needs,
    ...(appraisal.type === 'chat' ? {} : { asked: seen.askedQuestion === true && !anyRan }),
  };
}

/**
 * A question put to her about herself or the two of them ("how are you?", "are you sure?", "do
 * you like me?") is conversation, not a request for knowledge, so Wisdom is not judged on it. The
 * rule: it speaks to "you" and names nothing of the user's own ("my", "mine", "our"), which is
 * what a question about their world does ("do you know my sister's name?"). It errs toward chat,
 * which only means a turn is left unjudged.
 */
export function aboutHer(message: string): boolean {
  const text = message.toLowerCase().replace(/[‘’]/g, "'");
  return /\b(you|you're|your|yourself|navi)\b/.test(text) && !/\b(my|mine|our|ours)\b/.test(text);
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
 * The appraisal, all three words.
 *
 * `classifySentiment` below is kept as the one-word view of the same call, because a caller that
 * only wants the tone should not have to know there are others.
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

    const read = parseAppraisal(reply);
    // The model calls anything ending in "?" a question, and no wording measured changed that.
    return read.type === 'question' && aboutHer(opts.message) ? { ...read, type: 'chat' } : read;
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
