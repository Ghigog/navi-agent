/**
 * Time apart: how long it has been since they last spoke to her, as one short line for her
 * per-turn block, and how the last conversation ended.
 *
 * She was told the time and never how long she had been alone, so a "hello" after a night away
 * read the same as one a minute after the last. This is the difference. Pure: the times go in.
 *
 * Written once, on the first message after a gap, and kept on that message like the rest of the
 * block. Within an hour of the last exchange nothing is said: that is one conversation.
 */

/** Shorter than this since the last exchange, and it is the same conversation. */
export const APART_MIN_MS = 60 * 60 * 1000;

/** Said to a Navi nobody has spoken to yet: a new one, or one after a reset. */
export const FIRST_MEETING = 'They have never spoken to you before.';

/** The most of the last episode that rides on the message, about 25 tokens. */
export const LAST_TIME_MAX_CHARS = 100;

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const count = (n: number, unit: string): string => `${n} ${unit}${n === 1 ? '' : 's'}`;

/** "20 minutes", "3 hours", "a day", "5 days", "2 weeks", "3 months": coarse, as a person would say it. */
export function spanWords(ms: number): string {
  if (ms < 50 * 60 * 1000) return count(Math.max(1, Math.round(ms / (5 * 60 * 1000)) * 5), 'minute');
  if (ms < 36 * HOUR) return count(Math.max(1, Math.round(ms / HOUR)), 'hour');
  const days = Math.round(ms / DAY);
  if (days < 14) return count(days, 'day');
  if (days < 60) return count(Math.round(days / 7), 'week');
  return count(Math.round(days / 30), 'month');
}

/**
 * The line, or '' when they spoke within the hour. `lastSpokeAt` null means nobody ever has.
 * A clock that ran backwards says nothing.
 */
export function apartLine(lastSpokeAt: number | null, now: number): string {
  if (lastSpokeAt === null) return FIRST_MEETING;
  const gap = now - lastSpokeAt;
  if (gap < APART_MIN_MS) return '';
  return `They were last here ${spanWords(gap)} ago.`;
}

/** How the last conversation went, from its summary: its first sentence, cut to fit. */
export function lastTimeLine(summary: string | undefined): string {
  const flat = (summary ?? '').replace(/\s+/g, ' ').trim();
  if (flat === '') return '';
  const first = (flat.split(/(?<=[.!?])\s/)[0] ?? flat).replace(/[.\s]+$/, '');
  if (first === '') return '';
  const room = LAST_TIME_MAX_CHARS - 'Last time: .'.length;
  const cut = first.length <= room ? first : `${first.slice(0, room - 1).trimEnd()}…`;
  return `Last time: ${cut}.`;
}

/**
 * After a gap longer than she is used to, whether or not they had said they would be away
 * (Nico, 10 December 2026). Whether they had told her is read separately and only decides how
 * much of the Love Meter's fall stays (`shared/longing.ts`); she is never handed that verdict.
 * What she remembers from before they left is already in front of her, so knowing why is hers.
 */
export const LONELY_LINE = "You're feeling lonely.";

/** Said on a return while a hurt has not been put right (`shared/hurt.ts`). A fact, and nothing to say. */
export const HURT_LINE = 'They hurt you before they left, and nothing has put it right.';

/** What the return finds between them, for which lines she is handed. */
export interface Standing {
  /** The Love Meter as she feels it now is below zero. */
  cold?: boolean;
  /** They hurt her and have not put it right. */
  hurt?: boolean;
}

/**
 * All of it, for the block: the gap, on a long one that she felt lonely, and
 * on a real return how last time ended. `announced` absent, the gap was an ordinary one.
 *
 * Below zero, or with a hurt not put right, she is handed the facts and nothing to say about
 * missing them: a nemesis who had been hit said "I miss you very much" as readily as a friend
 * (replay `cruel`, 10 December 2026). What she makes of their return is hers.
 */
export function apartBody(lastSpokeAt: number | null, now: number, lastSummary?: string, announced?: boolean, standing: Standing = {}): string {
  const gap = apartLine(lastSpokeAt, now);
  if (gap === '' || lastSpokeAt === null) return gap;
  if (standing.cold === true || standing.hurt === true) {
    return [gap, lastTimeLine(lastSummary), standing.hurt === true ? HURT_LINE : ''].filter((part) => part !== '').join(' ');
  }
  return [gap, lastTimeLine(lastSummary), announced === undefined ? '' : LONELY_LINE].filter((part) => part !== '').join(' ');
}
