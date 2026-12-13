/**
 * The behaviour line (emotions.md §7): how her mood changes what she does, not only how she sounds.
 *
 * Her High / Low levels are compared with what the read said this message is, here in code, and
 * at most one short instruction is added to the per-turn block. She is never asked to weigh a
 * standing rule: her model follows one short instruction far better than a conditional one.
 *
 * Courage is considered first, then Wisdom, then Power: she has to know what is wanted before
 * anything else matters. On every other turn her tone alone carries her state.
 *
 *   Courage Low, an odd message  `ODD_LINE`: it does not follow from the conversation (the read's
 *                              fit word), and she is not sure enough of them to go along with it,
 *                              so she checks with them before acting. "Hello gentlemen" in the
 *                              middle of closing windows. Every check they answer "yes, I meant
 *                              that" raises her Courage, so a person who jumps about a lot is soon
 *                              taken at their word, and one who is often misheard keeps being
 *                              checked (emotions.md §7).
 *   Courage Low, otherwise     adds nothing. Left alone she already asks when a request is unclear.
 *   Courage High, odd          adds nothing: she trusts them and goes along.
 *   Courage High, a request    adds nothing. "Go with your best reading. Don't ask." was measured
 *                              on `gemma4:e2b` on 1 December 2026 and left out: on 5 vague requests
 *                              x 3 runs she asked 15 of 15 times with the line and 15 of 15
 *                              without, and on 5 clear skill requests she called the skill 12 of
 *                              15 times with it against 14 of 15, and claimed an action she had
 *                              not taken twice against once.
 *   A question                 the app searches her memory and notes first (`wantsSearch`), at any
 *                              Wisdom, because only her core memories are in her prompt
 *                              (memory.md). What it finds is handed to her.
 *   Wisdom Low, a question     and only if it finds nothing is she told `DONT_KNOW_LINE`
 *                              (`needsLookup`). Told that without a search, she denied a fact that
 *                              was in her memory (§11).
 *   Something failed, unsaid   `needLine`: a skill failed and she has not told them yet
 *                              (`shared/needs.ts`). At any Power and on any kind of message: it
 *                              is one thing that happened, not a standing list, and it stops the
 *                              turn she says it. Until she does, her Power does not heal.
 *   A request she has done     the trick: what they asked then and what she called (`shared/
 *                              tricks.ts`). Only for a request that shares most of its words with
 *                              that one, and the line quotes it so she can tell them apart.
 *                              Nothing here tells her to check: see the note above `CANT_LINE`.
 *   Power Low, not chat        `missingLine`: what she cannot do right now and what would change
 *                              it, from the same list as the static prompt. The static section
 *                              alone did not reach her: asked "how do we give you that power?"
 *                              she said she was just there to chat.
 *   Any Power, a skill lacked  `CANT_LINE`. Nothing sets `lacksSkill` yet: the read says a message
 *                              is a request, not which skill it needs (§7, Open).
 */

import type { Dimension, Level } from '../shared/emotion.js';

/** Courage Low, and the message does not follow from the conversation. */
export const ODD_LINE = "You're not sure what they meant.";

/** Wisdom Low, a question, and the search found nothing. */
export const DONT_KNOW_LINE = "You don't know.";

/**
 * Said on a turn where they are only talking, nothing else is being said to her, and it is not a
 * return after time apart (`main/conversation.ts`). Without it she ended about half her chat
 * replies with an offer of service, "What can I do for you?", to an insult and to "I feel lonely"
 * alike. Measured on gemma4:e2b on 8 December 2026 over two runs of chat messages x 3: offers in
 * 23 replies of 42 without it and about 11 of 42 with it. It halves them; it does not end them
 * ("I've had a rough day" still gets one every time). It rides on the turn and not in the static prompt,
 * where the same idea cost tool calls (`prompt/identity.ts`). On a return it is left out: there
 * the time-apart line asks her to say she missed them, and with both she said neither.
 *
 * Both halves are needed. She sometimes says the first one back ("It's nice just talking with
 * you."), which is harmless; with it taken out, the second half alone did nothing (10 of 18).
 */
export const CHAT_LINE = "You're making small talk.";

/*
 * No line tells her, before she acts, to check afterwards. "You have not done this for them before.
 * Do it, then ask them if that is what they wanted." on every request with no trick was measured on
 * 9 December 2026 (`npm run eval -- --checking`, gemma4:e2b-it-q4_K_M, a pair of full runs each):
 * 35 and 38 of 76 passed against 47 and 44 without it, and missed calls went from 12 and 11 of 41
 * to 23 and 19. Told to ask, she asked instead of acting. She is asked to check only once the
 * action is done (`checkRequest` in `agent/loop.ts`), and their answer is read either way. That
 * line says what she does not know, not the words to ask it in: scripted, every check came out the same.
 */

/*
 * No line tells her, on the turn a no is given, that what she did was not what they wanted.
 * "What you just did was not what they wanted.", with the answer read before her reply, was
 * measured on 12 December 2026 (`npm run replay -- --script wrong`, gemma4:e2b-it-q4_K_M, 4 runs
 * each): after "No, that's not right." she asked what was wrong 4 of 4 without it and 3 of 4 with
 * it. Read beside the appraisal, the answer read also took "Can you close my telegram window?" for
 * a no, which would have told her that on a fresh request. Their words already say it.
 */

/** The request needs a skill she does not have. See `BehaviourInput.lacksSkill`. */
export const CANT_LINE = "You can't do this yet.";

/** What introduces something the search found, so it reads as her own memory. */
export const FOUND_LEAD = 'You remember:';

/**
 * The most of what was found that rides on the message, about 30 tokens. Like the ledger line it
 * is a bounded extra on the turns that carry it, outside the 60 tokens of a typical turn.
 */
export const FOUND_MAX_CHARS = 120;

/** What introduces the things she is missing when Power is Low. */
export const MISSING_LEAD = 'You are missing:';
/** At most this many of the list's lines ride on the message. */
export const MISSING_MAX = 2;

/** Power Low: what she lacks and what would change it. Empty when she lacks nothing. */
export function missingLine(missing: readonly string[]): string {
  const some = missing.slice(0, MISSING_MAX);
  return some.length === 0 ? '' : `${MISSING_LEAD} ${some.join('; ')}.`;
}

/** What introduces what failed and is still unsaid. */
export const NEED_LEAD = 'Earlier this did not work:';
export const NEED_TAIL = 'You have not told them yet.';

/** The newest thing that failed and that she has not told them about. Empty when there is none. */
export function needLine(unspoken: readonly string[]): string {
  const first = unspoken[0];
  return first === undefined || first === '' ? '' : `${NEED_LEAD} ${first}. ${NEED_TAIL}`;
}

export interface BehaviourInput {
  levels: Record<Dimension, Level>;
  /** The read's type word (emotions.md §4.2). A failed read is `chat`, which adds nothing. */
  type: 'chat' | 'question' | 'request';
  /** The read's fit word: whether the message makes sense after the conversation. Absent, it fits. */
  fit?: 'fits' | 'odd';
  /**
   * What a search of her memory and notes for this message found, best first; empty when it found
   * nothing. Absent when no search was made, and then nothing is said about what she knows.
   */
  found?: readonly string[];
  /** What failed and she has not told them, in words, newest first (`needWords`). */
  unspoken?: readonly string[];
  /** Something that worked for a request like this one, as she is shown it (`trickLine`, `checkTrickLine`). */
  trick?: string;
  /** What she cannot do right now and why, as the static prompt lists it (`abilityLines`). */
  missing?: readonly string[];
  /**
   * The hook for `CANT_LINE`: true when this request needs a skill she does not have.
   *
   * Nothing sets it. Until something can tell, before she replies, which skill a request needs,
   * there is no trigger, and one must not be guessed at: a wrong "you can't" stops a skill she has.
   */
  lacksSkill?: boolean;
}

/** Whether her memory and notes are searched before she replies: any question (memory.md). */
export function wantsSearch(input: Pick<BehaviourInput, 'type'>): boolean {
  return input.type === 'question';
}

/** Whether a search that found nothing is said to her as `DONT_KNOW_LINE`: Wisdom Low, a question. */
export function needsLookup(input: Pick<BehaviourInput, 'levels' | 'type'>): boolean {
  return input.levels.wisdom === 'low' && input.type === 'question';
}

/** What was found, on one line and within `FOUND_MAX_CHARS`. Empty when nothing was. */
export function foundLine(found: readonly string[]): string {
  const text = found.map((f) => f.replace(/\s+/g, ' ').trim()).filter((f) => f !== '').join(' ');
  if (text === '') return '';
  const cut = text.length <= FOUND_MAX_CHARS ? text : `${text.slice(0, FOUND_MAX_CHARS - 1).trimEnd()}…`;
  return `${FOUND_LEAD} ${cut}`;
}

/** The one line for this turn, or '' for none. Courage, then Wisdom, then Power. */
export function behaviourLine(input: BehaviourInput): string {
  // Courage: an odd message, and not sure enough of them to go along with it.
  if (input.fit === 'odd' && input.levels.courage === 'low') return ODD_LINE;

  // Wisdom: what the search found is handed to her.
  const lookedUp = needsLookup(input) && input.found !== undefined;
  const found = wantsSearch(input) ? foundLine(input.found ?? []) : '';
  if (found !== '') return found;

  // Power. What she is missing comes before "you don't know this": asked "how do I give you
  // access?" while both were Low, she was told she did not know and answered wrongly. Never on
  // chat, where she worked the list into replies it had nothing to do with.
  if (input.lacksSkill === true) return CANT_LINE;
  const need = needLine(input.unspoken ?? []);
  if (need !== '') return need;
  // What worked before for a request like this one (`shared/tricks.ts`).
  if (input.trick !== undefined && input.trick !== '' && input.type === 'request') return input.trick;
  if (input.levels.power === 'low' && input.type !== 'chat' && input.missing !== undefined) {
    const missing = missingLine(input.missing);
    if (missing !== '') return missing;
  }

  // Wisdom again: she looked and there was nothing.
  if (lookedUp) return DONT_KNOW_LINE;

  return '';
}
