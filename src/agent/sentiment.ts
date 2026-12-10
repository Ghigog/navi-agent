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
 * the default for the rest rather than nothing at all. The rule engine stays the primary path and
 * this remains an enhancement on top of it — a malformed appraisal is indistinguishable, to
 * everything downstream, from a turn where nobody was rude and the request made sense.
 *
 * emotions.md §4.2 widened it again, to three words: tone, fit and type. Type says what the
 * turn needs (a question needs knowledge, a request needs a skill, chat needs neither). Fit says
 * whether the message makes sense after the conversation, which is what Courage weighs: it is the
 * one word read with the last few lines in front of it.
 */

import type { Provider, TokenOdds } from './client.js';
import { announcedInstructions, ANSWER_INSTRUCTIONS, ASKED_INSTRUCTIONS, CHECKIN_INSTRUCTIONS, CORRECTS_INSTRUCTIONS, FIT_INSTRUCTIONS, REMEMBERED_MAX_CHARS, SENTIMENT_INSTRUCTIONS, sentimentPrompt, toldInstructions } from '../prompt/sentiment.js';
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
 * Whether the message makes sense after the conversation so far (emotions.md §4.2). `odd` is what
 * a mishearing or a mistype looks like from the inside: words that do not follow from what was
 * just said. Whether she acts on an odd message anyway is her Courage (`prompt/behaviour.ts`).
 */
export type Fit = 'fits' | 'odd';


/**
 * What the message is (emotions.md §4.2): a question wants information, a request wants something
 * done, and chat (greetings, praise, insults, "ok") wants neither.
 */
export type MessageType = 'chat' | 'question' | 'request';

export interface Appraisal {
  sentiment: Sentiment;
  /** Whether it makes sense after the conversation so far. */
  fit: Fit;
  type: MessageType;
  /** Set when there was no reading at all, so the words here are defaults and earn nothing. */
  unread?: true;
}

/** What a turn is scored as when there was no reading: neutral chat, and it moves nothing. */
export const NO_READING: Appraisal = { sentiment: 'neutral', fit: 'fits', type: 'chat', unread: true };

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
 * Reads the fit word, independently of the tone word. Both at once is a model thinking out loud,
 * and that is `fits` like anything else unrecognised: the default that changes nothing.
 */
export function parseFit(raw: string): Fit {
  return readFit(raw) ?? 'fits';
}

/** The fit word, or undefined when the reply did not give one. */
function readFit(raw: string): Fit | undefined {
  const mentioned = new Set(
    [...raw.toLowerCase().matchAll(/\b(fits|odd)\b/g)].map((m) => m[1] as Fit),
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
  const fit = readFit(raw);
  const type = readType(raw);
  if (sentiment === undefined && fit === undefined && type === undefined) return NO_READING;
  return { sentiment: sentiment ?? 'neutral', fit: fit ?? 'fits', type: type ?? 'chat' };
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
 *   (the read after the reply, `afterReply`) and no skill of any kind ran. Otherwise she went ahead.
 *   Chat is not judged, with two exceptions. An odd message gave her something to understand
 *   even as chat ("hello gentlemen" in the middle of a task). And a reply to a question she asked
 *   last turn is the answer that earns her Courage back, however short ("yes, I meant that").
 *
 * With no reading the turn is neutral chat: it needed nothing, and Courage is not judged.
 */
export function readOutcome(
  appraisal: Appraisal,
  seen: SeenTurn,
  /** Her last scored reply asked them something. */
  afterAsking = false,
): Pick<TurnOutcome, 'manner' | 'fit' | 'needsKnowledge' | 'needsSkill' | 'asked'> {
  const skillRan = (seen.skillsWorked ?? 0) > 0 || (seen.skillsFailed ?? 0) > 0;
  const anyRan = skillRan || (seen.lookupsFound ?? 0) > 0 || (seen.lookupsEmpty ?? 0) > 0 || seen.savedToMemory === true;
  const needs = { needsKnowledge: appraisal.type === 'question', needsSkill: appraisal.type === 'request' || skillRan };
  if (appraisal.unread) return { manner: 'neutral', ...needs };
  const judged = appraisal.type !== 'chat' || appraisal.fit === 'odd' || afterAsking;
  return {
    manner: appraisal.sentiment,
    fit: appraisal.fit,
    ...needs,
    ...(judged ? { asked: seen.askedQuestion === true && !anyRan } : {}),
  };
}

export interface ClassifyOptions {
  provider: Provider;
  /** Ideally a small fast model. Falls back to the turn's own model when none is configured. */
  model: string;
  message: string;
  /** The last few lines before it, labelled and oldest first, so fit can be judged. */
  before?: readonly string[];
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
  const before = opts.before ?? [];
  // Both at once: neither waits on the other, and a failure of one leaves the other standing.
  const [read, fit] = await Promise.all([
    ask(opts, SENTIMENT_INSTRUCTIONS, sentimentPrompt(opts.message), MAX_TOKENS),
    // With nothing before it, nothing can be out of place.
    before.length === 0 ? Promise.resolve(null) : ask(opts, FIT_INSTRUCTIONS, sentimentPrompt(opts.message, before), FIT_MAX_TOKENS),
  ]);
  const appraisal = read === null ? NO_READING : parseAppraisal(read);
  return { ...appraisal, fit: fit === null ? 'fits' : parseFitAnswer(fit) };
}

/** Enough for "yes" or "no" and whatever a small model wraps it in. */
const FIT_MAX_TOKENS = 6;

/**
 * The fit question's answer: "no" is odd, anything else fits. Fits is the default that changes
 * nothing, so an answer that is neither, or both, is no reason for her to doubt them.
 */
export function parseFitAnswer(raw: string): Fit {
  const no = /\bno\b/i.test(raw);
  const yes = /\byes\b/i.test(raw);
  return no && !yes ? 'odd' : 'fits';
}

/**
 * How likely "yes" was against "no", from 0 to 1, at the first token of a reply where the two
 * together were most of what the model was choosing between. Spellings count together ("Yes",
 * " yes"). Undefined when no token was a yes-or-no choice, or none were reported.
 *
 * This is the model's own weighing of its one-word answer, read off the same call: a read that
 * says "yes" at 0.55 and one that says it at 0.99 were the same word until now.
 */
export function yesOdds(tokens: readonly TokenOdds[][]): number | undefined {
  for (const candidates of tokens) {
    let yes = 0;
    let no = 0;
    for (const c of candidates) {
      const word = c.token.toLowerCase().replace(/[^a-z]/g, '');
      if (word === 'yes') yes += c.p;
      else if (word === 'no') no += c.p;
    }
    if (yes + no > 0.5) return yes / (yes + no);
  }
  return undefined;
}

/** A yes-or-no read with its weight: the words, and how likely "yes" was when the provider says. */
export interface WeighedAnswer {
  text: string;
  pYes?: number;
}

/**
 * One yes-or-no read, weighed where the provider can (`Provider.weigh`), bounded in time like every
 * read. Null when it failed, timed out or was cancelled.
 */
export async function askWeighed(opts: Omit<ClassifyOptions, 'message' | 'before'>, system: string, user: string): Promise<WeighedAnswer | null> {
  if (opts.provider.weigh === undefined) {
    const text = await ask({ ...opts, message: '' }, system, user, FIT_MAX_TOKENS);
    return text === null ? null : { text };
  }
  const timer = new AbortController();
  const timeout = setTimeout(() => timer.abort(), opts.timeoutMs ?? TIMEOUT_MS);
  const onOuterAbort = (): void => timer.abort();
  opts.signal?.addEventListener('abort', onOuterAbort, { once: true });
  try {
    const { text, tokens } = await opts.provider.weigh({ system, user, model: opts.model, temperature: 0, maxTokens: FIT_MAX_TOKENS, signal: timer.signal });
    const pYes = yesOdds(tokens);
    return pYes === undefined ? { text } : { text, pYes };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
    opts.signal?.removeEventListener('abort', onOuterAbort);
  }
}

/**
 * One short read of a picture (`prompt/icon.ts`): the same model, streamed with the image and no
 * tools, bounded in time. Null when the model cannot see, or there was no reading. Never throws.
 */
export async function askPicture(opts: Omit<ClassifyOptions, 'message' | 'before'>, system: string, user: string, png: string): Promise<string | null> {
  const timer = new AbortController();
  const timeout = setTimeout(() => timer.abort(), opts.timeoutMs ?? TIMEOUT_MS);
  const onOuterAbort = (): void => timer.abort();
  opts.signal?.addEventListener('abort', onOuterAbort, { once: true });
  try {
    if ((await opts.provider.acceptsImages?.(timer.signal)) === false) return null;
    let text = '';
    for await (const ev of opts.provider.stream({
      system,
      messages: [{ role: 'user', content: [{ type: 'text', text: user }, { type: 'image_url', image_url: { url: `data:image/png;base64,${png}` } }] }],
      tools: [],
      signal: timer.signal,
    })) {
      if (ev.type === 'text') text += ev.text;
      if (text.length > 200) break;
    }
    return text.trim() === '' ? null : text;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
    opts.signal?.removeEventListener('abort', onOuterAbort);
  }
}

/** One short completion, bounded in time; null when it failed, timed out or was cancelled. */
/** One short read of anything, for a caller with its own question (`prompt/touch.ts`). Null when there was no reading. Never throws. */
export function askWord(opts: Omit<ClassifyOptions, 'message' | 'before'>, system: string, user: string): Promise<string | null> {
  return ask({ ...opts, message: user }, system, user, MAX_TOKENS);
}

async function ask(opts: ClassifyOptions, system: string, user: string, maxTokens: number): Promise<string | null> {
  const timer = new AbortController();
  const timeout = setTimeout(() => timer.abort(), opts.timeoutMs ?? TIMEOUT_MS);
  const onOuterAbort = (): void => timer.abort();
  opts.signal?.addEventListener('abort', onOuterAbort, { once: true });
  try {
    return await opts.provider.complete({
      system,
      user,
      model: opts.model,
      // A classification wants the same answer every time for the same message.
      temperature: 0,
      maxTokens,
      signal: timer.signal,
    });
  } catch {
    // Unreachable, timed out, cancelled, or shaped unlike any completion this understands.
    // All of them mean the same thing here: no reading, so no change.
    return null;
  } finally {
    clearTimeout(timeout);
    opts.signal?.removeEventListener('abort', onOuterAbort);
  }
}

export async function classifySentiment(opts: ClassifyOptions): Promise<Sentiment> {
  return (await appraise(opts)).sentiment;
}

export interface AnnouncedOptions extends Omit<ClassifyOptions, 'message' | 'before'> {
  /** The gap in words: "8 days". */
  span: string;
  /** What she remembers from before they left: how last time ended, what she holds of them. */
  remembered: readonly string[];
}

/**
 * The read on their return after a long gap: had they told her they would be away? With nothing
 * remembered, or a read that failed, they had not. Never throws.
 */
export async function wasAnnounced(opts: AnnouncedOptions): Promise<boolean> {
  const text = opts.remembered.map((r) => r.replace(/\s+/g, ' ').trim()).filter((r) => r !== '').join('\n').slice(0, REMEMBERED_MAX_CHARS);
  if (text === '') return false;
  return parseYes(await ask({ ...opts, message: text }, announcedInstructions(opts.span), sentimentPrompt(text), FIT_MAX_TOKENS));
}

/** What the reads after her reply found. Each is false when its read failed, timed out or was not asked. */
export interface Afterwards {
  /** Their message corrected her last turn. */
  corrected: boolean;
  /** Her reply asked them what they meant. */
  askedQuestion: boolean;
  /** Her reply said what went wrong or what she needs. */
  told: boolean;
  /**
   * Their answer about what she did last turn and was to check: "yes", "no", or null when it said
   * neither, the read failed, or there was nothing to check.
   */
  answer?: 'yes' | 'no' | null;
  /** Their answer to her check-in, as `answer`. Present only when she had just checked in. */
  checkIn?: 'yes' | 'no' | null;
}

export const NOTHING_AFTERWARDS: Afterwards = { corrected: false, askedQuestion: false, told: false };

export interface AfterReplyOptions extends Omit<ClassifyOptions, 'before'> {
  /** The last few lines before their message. With none, nothing can have been corrected. */
  before?: readonly string[];
  /** What she said. Empty (a turn that ended on settled actions), she asked nothing. */
  reply: string;
  /** Her unspoken needs in words, this turn's failures included. Empty, the told read is not asked. */
  needs?: readonly string[];
  /** Her last turn did something she was to check. Then their message is read for an answer. */
  checking?: boolean;
  /** She had just asked them how she is doing. Then their message is read for an answer to that. */
  checkIn?: boolean;
}

/** "yes", "no", or null for anything else ("none" included). */
export function parseAnswer(raw: string | null): 'yes' | 'no' | null {
  if (raw === null) return null;
  const yes = /\byes\b/i.test(raw);
  const no = /\bno\b/i.test(raw);
  return yes === no ? null : yes ? 'yes' : 'no';
}

/** "yes" and not "no": the default is the answer that changes nothing. */
export function parseYes(raw: string | null): boolean {
  if (raw === null) return false;
  return /\byes\b/i.test(raw) && !/\bno\b/i.test(raw);
}

/**
 * The reads after her reply (`prompt/sentiment.ts`): whether they corrected her, whether she asked
 * what they meant, and whether she said what she needs. Side by side, each only when there is
 * something for it to be about, so most turns ask one or none. Never throws.
 */
export async function afterReply(opts: AfterReplyOptions): Promise<Afterwards> {
  const before = opts.before ?? [];
  const reply = opts.reply.trim();
  const needs = opts.needs ?? [];
  const checking = opts.checking === true && before.length > 0 && opts.message.trim() !== '';
  const checkIn = opts.checkIn === true && opts.message.trim() !== '';
  const [corrects, asked, told, answer, checkedIn] = await Promise.all([
    before.length === 0 || opts.message.trim() === ''
      ? Promise.resolve(null)
      : ask(opts, CORRECTS_INSTRUCTIONS, sentimentPrompt(opts.message, before), FIT_MAX_TOKENS),
    // No question mark, no question: punctuation, not a phrase. The read decides what kind it is.
    !reply.includes('?') ? Promise.resolve(null) : ask(opts, ASKED_INSTRUCTIONS, sentimentPrompt(reply), FIT_MAX_TOKENS),
    needs.length === 0 || reply === ''
      ? Promise.resolve(null)
      : ask(opts, toldInstructions(needs.join('; ')), sentimentPrompt(reply), FIT_MAX_TOKENS),
    checking ? ask(opts, ANSWER_INSTRUCTIONS, sentimentPrompt(opts.message, before), FIT_MAX_TOKENS) : Promise.resolve(null),
    checkIn ? ask(opts, CHECKIN_INSTRUCTIONS, sentimentPrompt(opts.message, before), FIT_MAX_TOKENS) : Promise.resolve(null),
  ]);
  return {
    corrected: parseYes(corrects),
    askedQuestion: parseYes(asked),
    told: parseYes(told),
    ...(checking ? { answer: parseAnswer(answer) } : {}),
    ...(checkIn ? { checkIn: parseAnswer(checkedIn) } : {}),
  };
}
