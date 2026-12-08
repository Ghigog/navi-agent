/**
 * Moments: what she saw them doing while they were not talking to her (emotions.md §13).
 *
 * A companion has something of her own to say when you next say hello. These are it: the long
 * stretches she watched go by, from the attention reports (`shared/bids.ts`), kept as a few lines.
 * Nothing decides which are interesting. A stretch counts when it was long; what she makes of it
 * is hers.
 *
 * Held in memory only, a handful at a time, each gone after a day or once she has been told of it.
 * Nothing here is written to disk: it is what was on their screen.
 *
 * Pure: the clock goes in.
 */

import { spanWords } from './apart.js';
import type { Attention } from './bids.js';

/** A stretch in one app shorter than this is not a moment. */
export const MOMENT_MIN_MS = 10 * 60_000;
/** At most this many are kept; the oldest goes first. */
export const MAX_MOMENTS = 4;
/** A moment older than this is let go. */
export const MOMENT_MAX_AGE_MS = 24 * 60 * 60_000;
/** A gap between reports longer than this ends the stretch: nobody was watching. */
export const STRETCH_GAP_MS = 3 * 60_000;

export interface Moment {
  app: string;
  /** The last title its window had, when she could see it. */
  title?: string;
  /** How long they were in it. */
  ms: number;
  /** When the stretch ended. */
  at: number;
}

export interface Watching {
  /** The stretch under way: the app, when it started, and when it was last seen. */
  current: { app: string; title?: string; since: number; seen: number } | null;
  moments: readonly Moment[];
}

export const NOT_WATCHING: Watching = { current: null, moments: [] };

function close(w: Watching, now: number): Watching {
  const c = w.current;
  if (c === null) return w;
  const ms = c.seen - c.since;
  const moments = ms >= MOMENT_MIN_MS
    ? [...w.moments, { app: c.app, ...(c.title !== undefined ? { title: c.title } : {}), ms, at: c.seen }]
    : [...w.moments];
  return { current: null, moments: moments.filter((m) => now - m.at < MOMENT_MAX_AGE_MS).slice(-MAX_MOMENTS) };
}

/** One attention report. A new app, no app, or a long gap between reports ends the stretch. */
export function watch(w: Watching, attention: Attention): Watching {
  const now = attention.at;
  const c = w.current;
  const same = c !== null && attention.app === c.app && now - c.seen <= STRETCH_GAP_MS;
  if (same) return { ...w, current: { ...c, seen: now, ...(attention.title !== undefined ? { title: attention.title } : {}) } };
  const closed = close(w, now);
  if (attention.app === undefined) return closed;
  return {
    ...closed,
    current: { app: attention.app, ...(attention.title !== undefined ? { title: attention.title } : {}), since: now, seen: now },
  };
}

const quoted = (title: string): string => {
  const flat = title.replace(/\s+/g, ' ').replace(/["“”]/g, "'").trim();
  return flat.length <= 60 ? flat : `${flat.slice(0, 59).trimEnd()}…`;
};

const words = (m: Pick<Moment, 'app' | 'title' | 'ms'>): string =>
  `${m.app} for ${spanWords(m.ms)}${m.title === undefined || m.title.trim() === '' ? '' : ` (window "${quoted(m.title)}")`}`;

/**
 * What she saw, as one line for her block, newest last; '' when there is nothing. The stretch
 * under way counts once it is long enough.
 */
export function momentsLine(w: Watching, now: number): string {
  const kept = w.moments.filter((m) => now - m.at < MOMENT_MAX_AGE_MS);
  const c = w.current;
  const under = c !== null && c.seen - c.since >= MOMENT_MIN_MS && now - c.seen <= STRETCH_GAP_MS
    ? [{ app: c.app, ...(c.title !== undefined ? { title: c.title } : {}), ms: c.seen - c.since }]
    : [];
  const all = [...kept, ...under].slice(-MAX_MOMENTS);
  if (all.length === 0) return '';
  return `While they were quiet you saw them in ${all.map(words).join(', then ')}.`;
}

/** She has been told: what is kept is said once. The stretch under way goes on. */
export function told(w: Watching): Watching {
  return w.moments.length === 0 ? w : { ...w, moments: [] };
}
