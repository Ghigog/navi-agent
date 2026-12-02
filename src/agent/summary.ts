/**
 * Session summaries (NAV-93).
 *
 * The call that turns a conversation into an episode she can find again. Built like
 * `sentiment.ts` and for the same reasons — cheap model, bounded in time, never throws — with
 * one difference that changes everything about its cost: it runs when a conversation *ends*,
 * not before every message. That is what makes it affordable to ask a local model for something
 * as open-ended as prose.
 *
 * It fails towards remembering nothing. A summary that could not be produced is an episode that
 * does not exist, which is strictly better than an episode containing a model's apology.
 */

import type { ChatCompletionMessageParam, Provider } from './client.js';
import { NOTHING, NUDGE_SYSTEM, nudgeUser, SUMMARY_SYSTEM, TURN_NUDGE_SYSTEM, SUMMARY_WINDOW, summaryUser } from '../prompt/memory.js';
import type { MemoryWrite } from '../shared/memory.js';

/** Longer than the sentiment budget: this is prose, and nobody is waiting for it. */
export const TIMEOUT_MS = 15000;

/** A session shorter than this had nothing in it worth a model call. */
export const MIN_MESSAGES = 4;

const MAX_TOKENS = 120;

/**
 * Flattens the tail of a conversation into lines a summariser can read.
 *
 * The tail rather than the head: a long session drifts, and what it ended up being about is
 * more useful to remember than what it opened with. Non-text parts are dropped — a screen
 * capture is not something to remember having seen.
 */
export function transcriptOf(messages: readonly ChatCompletionMessageParam[]): string[] {
  return messages
    .slice(-SUMMARY_WINDOW)
    .map((m) => {
      const who = m.role === 'user' ? 'User' : m.role === 'assistant' ? 'Navi' : null;
      if (who === null) return '';
      const text =
        typeof m.content === 'string'
          ? m.content
          : Array.isArray(m.content)
            ? m.content.map((p) => (p.type === 'text' ? p.text : '')).join(' ')
            : '';
      return text.trim() === '' ? '' : `${who}: ${text.trim()}`;
    })
    .filter((line) => line !== '');
}

/**
 * Strips what a small model adds despite being asked not to.
 *
 * Returns the empty string for the sentinel, for a refusal, and for anything that came back so
 * short it cannot be a summary — all of which mean the same thing: nothing to remember.
 */
export function parseSummary(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/^(summary|here is the summary|sure)[:,]?\s*/i, '')
    .replace(/^["'`]|["'`]$/g, '')
    .trim();

  if (cleaned === '' || cleaned.toUpperCase().startsWith(NOTHING)) return '';
  return cleaned.length < 12 ? '' : cleaned;
}

export interface SummariseOptions {
  provider: Provider;
  model: string;
  messages: readonly ChatCompletionMessageParam[];
  timeoutMs?: number;
  signal?: AbortSignal;
}

export async function summariseSession(opts: SummariseOptions): Promise<string> {
  const transcript = transcriptOf(opts.messages);
  if (transcript.length < MIN_MESSAGES) return '';
  const reply = await ask(opts, SUMMARY_SYSTEM, summaryUser(transcript));
  return reply === null ? '' : parseSummary(reply);
}

/** A line that says there is nothing to say: "none", "n/a", "no likes were provided.", "nothing mentioned". */
const EMPTY_ANSWER = /^(?:no|none|nothing|n\/a|not)\b[^.]*\b(?:provided|mentioned|stated|given|found|specified|applicable|known)\b|^(?:none|nothing|n\/a|no)\.?$/i;

/** At most this many writes from one nudge: it is a nudge, not a rewrite of what she knows. */
export const MAX_NUDGE_WRITES = 3;

const NUDGE_LINE = /^\s*(?:[-*]\s*)?(?:\[?([fp][0-9a-z]{3})\]?:?\s+)?(FACT|LIKE|DISLIKE)\s*:\s*(.+?)\s*$/i;

/**
 * The nudge's reply as writes. Lines that do not fit the asked-for shape are dropped rather than
 * guessed at, and `NOTHING` or a refusal is no writes at all.
 */
export function parseNudge(raw: string): MemoryWrite[] {
  const writes: MemoryWrite[] = [];
  for (const line of raw.split('\n')) {
    const m = NUDGE_LINE.exec(line);
    if (!m) continue;
    const word = m[2]!.toUpperCase();
    const kind = word === 'FACT' ? 'fact' : word === 'LIKE' ? 'like' : 'dislike';
    const text = m[3]!.replace(/^["'`<]|["'`>]$/g, '').trim();
    // A placeholder ("-", "n/a" written as punctuation) is not something to remember.
    if (text === '' || text.toUpperCase() === NOTHING || !/[a-z]{2}/i.test(text)) continue;
    // The form filled in with nothing: "FACT: no lasting facts were provided." It was saved as a
    // fact, and then found by the next question that shared a word with the message it came from.
    if (EMPTY_ANSWER.test(text)) continue;
    writes.push({ kind, text, ...(m[1] ? { replaces: m[1].toLowerCase() } : {}) });
    if (writes.length === MAX_NUDGE_WRITES) break;
  }
  return writes;
}

export interface NudgeOptions extends SummariseOptions {
  /** Her memory as it stands now, ids included, so the nudge can correct an entry rather than repeat it. */
  memory: string;
}

/**
 * Asks, once a session has ended, whether anything in it is worth keeping (NAV-171). Never throws;
 * a session too short to summarise is too short for this too.
 */
export async function nudgeSession(opts: NudgeOptions): Promise<MemoryWrite[]> {
  const transcript = transcriptOf(opts.messages);
  if (transcript.length < MIN_MESSAGES) return [];
  const reply = await ask(opts, NUDGE_SYSTEM, nudgeUser(opts.memory, transcript));
  return reply === null ? [] : parseNudge(reply);
}

/**
 * The same question about one message, asked right after her reply (emotions.md §4.3). The model
 * rarely calls `save_memory` itself, so without this nothing she is told is kept until the app
 * quits, and "I will remember that" is not true when she says it. Never throws.
 */
export async function nudgeTurn(opts: Omit<NudgeOptions, 'messages'> & { said: string }): Promise<MemoryWrite[]> {
  const reply = await ask(opts, TURN_NUDGE_SYSTEM, nudgeUser(opts.memory, [`User: ${opts.said}`]));
  return reply === null ? [] : parseNudge(reply);
}

/** One bounded side-call. Null for anything but a reply: unreachable, timed out, cancelled. */
async function ask(opts: Omit<SummariseOptions, 'messages'>, system: string, user: string): Promise<string | null> {
  const timer = new AbortController();
  const timeout = setTimeout(() => timer.abort(), opts.timeoutMs ?? TIMEOUT_MS);
  const onOuterAbort = (): void => timer.abort();
  opts.signal?.addEventListener('abort', onOuterAbort, { once: true });

  try {
    const request = opts.provider.complete({
      system,
      user,
      model: opts.model,
      // Low rather than zero: a summary is prose, and a deterministic one of the same session
      // twice is not a property anything here needs.
      temperature: 0.2,
      maxTokens: MAX_TOKENS,
      signal: timer.signal,
    });

    // Raced rather than only signalled. This runs on the way out — the chat window closing, the
    // app quitting — so the bound has to hold whether or not the transport honours an abort. A
    // client that ignores the signal would otherwise leave a promise nobody ever settles sitting
    // in the middle of a shutdown.
    return await Promise.race([
      request,
      new Promise<null>((resolve) => timer.signal.addEventListener('abort', () => resolve(null), { once: true })),
    ]);
  } catch {
    // Unreachable, timed out, cancelled, or shaped unlike a completion. Remember nothing.
    return null;
  } finally {
    clearTimeout(timeout);
    opts.signal?.removeEventListener('abort', onOuterAbort);
  }
}
