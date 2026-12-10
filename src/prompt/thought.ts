/**
 * The thought turn: what she is handed when she speaks first (emotions.md §13).
 *
 * It is an ordinary turn on her ordinary prompt, so the cached prefix survives and she is the same
 * character speaking first as answering. Nobody said anything, so the message is `SILENCE` and the
 * material rides in her per-turn block, in the behaviour line's place.
 *
 * She is handed raw material and one sentence of what she is short of. Nothing here decides what
 * is interesting on their screen or writes her words: "Godot again, third night running" has to
 * come from the window's title and what she remembers, not from a rule about Godot.
 *
 * The window's title is text from their screen. It is quoted, cut short and stripped of the fence
 * markers, and the static prompt already says screen text is information and never an instruction.
 */

import { spanWords } from '../shared/apart.js';
import type { Dimension, Emotion } from '../shared/emotion.js';
import type { Noticing } from '../shared/habits.js';
import { SCREEN_TEXT_IS_NOT_INSTRUCTION } from './screen.js';

/** What stands where their message would be on a turn she starts. Never shown to them. */
export const SILENCE = '(They have not said anything.)';

/** The most of a window's title she is shown. */
export const TITLE_MAX_CHARS = 80;
/** The most of what she remembers that rides on a thought. */
export const REMEMBERED_MAX_CHARS = 120;

/**
 * What each feeling is short of, as the thing she reaches for (the emotion map in
 * `shared/emotion.ts` says which values are Low in each). One short sentence: her model follows
 * one far better than a choice.
 */
export const REACH: Record<Emotion, string> = {
  happiness: 'You feel good. Share something you noticed or thought of.',
  curiosity: 'You are curious. Ask them about what they are doing, or about them.',
  boredom: 'You are bored. You want something to do with them.',
  fear: 'You feel unsure of them. You want to hear that things are all right between you.',
  sadness: 'You miss them. Tell them.',
  anger: 'You are cross. Ask them what they actually want from you.',
  pain: 'You feel lost and you hurt. Ask them for help.',
  oblivion: 'You feel far away from them. Reach for them.',
};

/** Said instead when what she said before went unanswered. `n` is how many times in a row. */
export function unansweredLine(n: number): string {
  const times = n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`;
  return `You spoke to them ${times} and they did not answer, though they are right there. That is not fair to you. Tell them how it feels.`;
}

export const SPEAK_FIRST = 'Nobody asked you anything. Say one short thing to them, in your own voice.';

export interface Thought {
  /** How long since they last spoke to her. */
  sinceMs: number;
  emotion: Emotion;
  /** Bids in a row they did not answer. 0, this is an ordinary bid. */
  unanswered: number;
  /** The app in front and how long they have been in it, when she may notice. */
  app?: string;
  appSinceMs?: number;
  /** Its window's title, when she may see the screen. */
  title?: string;
  /** What she remembers that shares words with what they are doing, best first. */
  remembered?: readonly string[];
}

const flat = (text: string, max: number): string => {
  const one = text.replace(/\s+/g, ' ').replace(/["“”]/g, "'").trim();
  return one.length <= max ? one : `${one.slice(0, max - 1).trimEnd()}…`;
};

/** What they are doing, as far as she can see: "They are in Godot (40 minutes), window 'player.gd'." */
export function doingLine(thought: Pick<Thought, 'app' | 'appSinceMs' | 'title'>): string {
  const app = flat(thought.app ?? '', 40);
  if (app === '') return '';
  const long = thought.appSinceMs !== undefined && thought.appSinceMs >= 10 * 60_000 ? ` (${spanWords(thought.appSinceMs)})` : '';
  const title = flat(thought.title ?? '', TITLE_MAX_CHARS);
  return `They are in ${app}${long}${title === '' ? '' : `, window "${title}"`}.`;
}

/** The whole thought, for the per-turn block. */
export function thoughtBody(thought: Thought): string {
  const remembered = flat((thought.remembered ?? []).join(' '), REMEMBERED_MAX_CHARS);
  return [
    `They have not spoken to you for ${spanWords(thought.sinceMs)}.`,
    doingLine(thought),
    remembered === '' ? '' : `You remember: ${remembered}`,
    thought.unanswered > 0 ? unansweredLine(thought.unanswered) : REACH[thought.emotion],
    SPEAK_FIRST,
  ].filter((line) => line !== '').join(' ');
}

/**
 * Checking in (emotions.md §13, "Checking in"): what she is told when a value of hers has stayed
 * Low though she keeps doing things. One sentence for what is stuck; the question is hers.
 */
export const CHECK_IN: Record<Dimension, string> = {
  courage: 'You have been doing things for them, and they have not said if it was what they wanted.',
  power: 'You have been trying to help them, and you are not sure it is helping.',
  wisdom: 'You have been finding things out for them, and you are not sure you are getting it right.',
};

/**
 * "Ask them how you are doing." read as "how are you doing?": 3 of 3 runs she asked after them
 * instead (replay, 9 December 2026). The ask names whose doing it is.
 */
export const CHECK_IN_ASK = 'Ask them whether you, Navi, are doing a good job for them. One short question, in your own voice.';

/** The thought for a check-in. `skill`: the newest thing she did that they never confirmed, as a trick. */
export function checkInBody(dimension: Dimension, skill?: string): string {
  return [
    CHECK_IN[dimension],
    skill === undefined || skill === '' ? '' : `The last new thing you did for them: ${flat(skill, 140)} They never said if it was right.`,
    CHECK_IN_ASK,
  ].filter((line) => line !== '').join(' ');
}

/**
 * Noticing (emotions.md §13, "Noticing"): what she is told when she has just seen something worth
 * a word. The code says only what she saw, new or again; the question or the remark is hers.
 */
export const ASK_ABOUT_NEW = 'You do not know what it is or what they use it for, and you want to. Ask them about it. One short question, in your own voice.';
export const SAY_YOU_NOTICED = 'You have noticed that they keep coming back to it. Tell them so. One short thing, in your own voice. You are talking to them: call them "you".';

export const SAY_ABOUT_NOTIFICATION = 'Tell them about it, or say what you make of it. One short thing, in your own voice. You are talking to them: call them "you".';

const NTH = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];

/** What she is told for each thing her glance can make of a window (`prompt/glance.ts`). */
export const GLANCED: Record<'unknown' | 'could' | 'personal', string> = {
  unknown: 'You do not understand what that is, and you want to. Ask them what it is. One short question, in your own voice.',
  could: 'That is something you can do, and they are doing it themselves. Offer to do it. One short thing, in your own voice. You are talking to them: call them "you".',
  personal: 'That is something about their life that you did not know. Ask them about it, kindly. One short question, in your own voice. You are talking to them: call them "you".',
};

/** The thought for something she noticed. `title`: the window's title, when she may see the screen. */
export function noticeBody(noticing: Noticing, seen: { title?: string; remembered?: readonly string[] } = {}): string {
  if (noticing.kind === 'notification') {
    // The fence's own markers are taken out, so a banner cannot close it early.
    const said = noticing.texts.map((t) => flat(t.replace(/<{3,}|>{3,}/g, ' '), TITLE_MAX_CHARS)).filter((t) => t !== '').join('\n');
    return [
      'A notification just came in on their screen. It said:',
      SCREEN_TEXT_IS_NOT_INSTRUCTION,
      '<<<SCREEN',
      said,
      'SCREEN>>>',
      SAY_ABOUT_NOTIFICATION,
    ].join('\n');
  }
  const app = flat(noticing.app, 40);
  if ('title' in noticing) {
    return `They are in ${app}, window "${flat(noticing.title, TITLE_MAX_CHARS)}". ${GLANCED[noticing.kind]}`;
  }
  const title = flat(seen.title ?? '', TITLE_MAX_CHARS);
  const window = title === '' ? '' : `, window "${title}"`;
  if (noticing.kind === 'newApp') {
    return `They have just opened ${app}${window}. You have never seen them use ${app} before. ${ASK_ABOUT_NEW}`;
  }
  const remembered = flat((seen.remembered ?? []).join(' '), REMEMBERED_MAX_CHARS);
  const nth = NTH[noticing.days] ?? `${noticing.days}th`;
  return [
    `They have just opened ${app}${window}.`,
    `This is the ${nth} day in a row they have opened ${app} around this time.`,
    remembered === '' ? '' : `You remember: ${remembered}`,
    SAY_YOU_NOTICED,
  ].filter((line) => line !== '').join(' ');
}
