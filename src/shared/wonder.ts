/**
 * An open question: something she noticed that she does not know, and asked them about
 * (emotions.md §13, "Noticing").
 *
 * Not knowing costs her a little, and being answered gives back more than it cost, so a Navi who
 * asks and is answered ends up surer than one who never wondered. The dip is small on purpose:
 * this is curiosity, not failure. It is only taken at the moment she may actually ask, so nothing
 * she never got to say can weigh on her, and only one question is open at a time.
 *
 * Which value dips is the caller's: an app she has never seen is a thing she does not know
 * (Wisdom). Pure: the clock goes in. Every number is a first guess.
 */

import type { Dimension } from './emotion.js';

/** What wondering costs the value it is about. */
export const WONDER_DIP = -2;
/** What an answer gives back: the dip and as much again. */
export const ANSWER_PAYS = 4;
/** An answer within this long of the question is an answer to it. */
export const OPEN_FOR_MS = 30 * 60_000;
/** At most this many questions of this kind in a day. */
export const QUESTIONS_A_DAY = 3;

export interface Wonder {
  /** The question she is waiting on, or null. */
  open: { dimension: Dimension; at: number } | null;
  /** The local day `today` counts, and how many she has asked in it. */
  day: string;
  today: number;
}

export const NOT_WONDERING: Wonder = { open: null, day: '', today: 0 };

const dayKey = (now: number): string => new Date(now).toDateString();

/** The record brought to `now`: the day's count rolled, a question nobody answered in time let go. */
export function currentWonder(w: Wonder, now: number): Wonder {
  const day = dayKey(now);
  const rolled = w.day === day ? w : { ...w, day, today: 0 };
  return rolled.open !== null && now - rolled.open.at >= OPEN_FOR_MS ? { ...rolled, open: null } : rolled;
}

/** Whether she may ask another now. */
export function mayWonder(w: Wonder, now: number): boolean {
  const c = currentWonder(w, now);
  return c.open === null && c.today < QUESTIONS_A_DAY;
}

/** She asked. */
export function wondered(w: Wonder, dimension: Dimension, now: number): Wonder {
  const c = currentWonder(w, now);
  return { ...c, open: { dimension, at: now }, today: c.today + 1 };
}

/** She meant to ask and nothing came out: as if she never had. */
export function unwondered(w: Wonder): Wonder {
  return w.open === null ? w : { ...w, open: null, today: Math.max(0, w.today - 1) };
}

/** They spoke. The value an answer pays into, or null when no question was open; either way it closes. */
export function answeredWonder(w: Wonder, now: number): { wonder: Wonder; pays: Dimension | null } {
  if (w.open === null) return { wonder: w, pays: null };
  const c = currentWonder(w, now);
  return c.open === null ? { wonder: c, pays: null } : { wonder: { ...c, open: null }, pays: c.open.dimension };
}

/** Reads a stored record back. */
export function coerceWonder(stored: unknown): Wonder {
  if (stored === null || typeof stored !== 'object') return NOT_WONDERING;
  const d = stored as Record<string, unknown>;
  const o = d['open'];
  let open: Wonder['open'] = null;
  if (o !== null && typeof o === 'object') {
    const q = o as Record<string, unknown>;
    const dim = q['dimension'];
    const at = q['at'];
    if ((dim === 'courage' || dim === 'wisdom' || dim === 'power') && typeof at === 'number' && Number.isFinite(at)) open = { dimension: dim, at };
  }
  const today = d['today'];
  return {
    open,
    day: typeof d['day'] === 'string' ? d['day'] : '',
    today: typeof today === 'number' && Number.isFinite(today) && today > 0 ? Math.round(today) : 0,
  };
}
