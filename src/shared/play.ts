/**
 * Play ("Navi's fatigue and play", Play): when they are away and part of her is restless, she has
 * time to herself and reads about something. Code decides when, picks the seed and ends it; she
 * decides what to search, which page to read and what she thinks of it.
 *
 * | When                       | What                                                          |
 * | -------------------------- | ------------------------------------------------------------- |
 * | may she play now           | away, plugged in, rested, not paused, restless about C, W or P |
 * | what she starts from       | the bored part picks: Courage what she knows of them, Wisdom and Power her own interests or a random one |
 * | when it ends               | pages stop bringing anything new, the ceiling, tired, or they reach for her |
 * | what it does to her        | Wisdom +3 a new thing kept, −2 a search that found nothing; Power −3 a failure, +2 a session that worked; Courage +3 a session about them that kept something |
 * | whether she says so after  | only when the session moved C, W and P by `CHIME_AT` in all, while it is fresh |
 *
 * What she keeps is a fact that begins `READ_MARK` (memory.md): it fades and strengthens like any
 * other, and it is never a trick, so it cannot steer her tools. Her strong read memories are her
 * interests, and feed the next seed.
 *
 * Pure: the clock and the dice go in. Every number is a first guess.
 */

import type { Part } from './restless.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Never two sessions closer than this. */
export const PLAY_GAP_MS = 45 * MINUTE;
/** The most thinking one session may spend (design: about 20 pages on the Air). */
export const SESSION_CEILING_MS = 3 * MINUTE;
/** The most turns one session takes, whatever the ceiling says. */
export const MAX_STEPS = 8;
/** Turns in a row that brought nothing new before she is bored of it. */
export const DULL_STEPS = 2;
/**
 * Failed tools in one session before it ends. A turn where only things failed is not dull (she
 * still has somewhere to go), so this is what ends a run of failures.
 */
export const FAILED_STEPS = 3;
/** C, W and P moved this much in all and she speaks of it when they are back. */
export const CHIME_AT = 6;
/** What she would say about a session is worth saying for this long. */
export const SHARE_FRESH_MS = 6 * HOUR;
/** Sessions in a row with more than half their pages failed before play stops for the day. */
export const FAILING_SESSIONS = 3;
/** How long "you were reading about this when they came" is worth saying. */
export const INTERRUPTED_FRESH_MS = 30 * MINUTE;

/** The start of every memory she kept from reading. */
export const READ_MARK = 'You read';

/** The parts play can feed. The relationship only ever bids. */
export const PLAY_PARTS: readonly Part[] = ['courage', 'wisdom', 'power'];

export type Moves = { courage: number; wisdom: number; power: number };
export const NO_MOVES: Moves = { courage: 0, wisdom: 0, power: 0 };

/** What she has to say about a session, until she says it or it goes stale. */
export interface Share {
  at: number;
  /** What it was about, in a few words: the seed's topic. */
  about: string;
  /** What she kept, newest last. */
  kept: string[];
  moved: Moves;
  /** Pages and searches that failed, and how many she tried. */
  failed: number;
  tried: number;
  /** What she kept that may be about them: their name is in it. */
  maybeThem?: string;
}

export interface PlayRecord {
  /** The local day the counts below are for, YYYY-MM-DD. */
  day: string;
  /** Each session today: pages tried and pages failed. */
  sessions: { tried: number; failed: number }[];
  /** Too many failures in a row: no more play today. */
  stopped: boolean;
  lastEndAt: number | null;
  share: Share | null;
  /** What she was reading when they reached for her. */
  interrupted: { about: string; at: number } | null;
}

export const NO_PLAY: PlayRecord = { day: '', sessions: [], stopped: false, lastEndAt: null, share: null, interrupted: null };

export function localDay(at: number): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** The record, with today's counts started over when the day has turned. */
export function today(r: PlayRecord, now: number): PlayRecord {
  const day = localDay(now);
  return r.day === day ? r : { ...r, day, sessions: [], stopped: false };
}

export interface PlayGate {
  now: number;
  /** They are at the Mac. */
  present: boolean;
  /** The pause switch. Quiet hours do not stop play: it interrupts nobody. */
  paused: boolean;
  /** On mains power. Unknown is not plugged in. */
  plugged: boolean | null;
  /** Fatigue: only rested plays. */
  rested: boolean;
  /** The parts she is restless about now (`shared/restless.ts`). */
  restless: readonly Part[];
  record: PlayRecord;
}

/** Whether she may start playing now, and if not, why not, for the log. */
export function mayPlay(g: PlayGate): { ok: true; part: Part } | { ok: false; why: string } {
  if (g.paused) return { ok: false, why: 'paused' };
  if (g.present) return { ok: false, why: 'they are here' };
  if (g.plugged !== true) return { ok: false, why: 'not plugged in' };
  if (!g.rested) return { ok: false, why: 'tired' };
  const part = g.restless.find((p) => PLAY_PARTS.includes(p));
  if (part === undefined) return { ok: false, why: 'not restless' };
  const r = today(g.record, g.now);
  if (r.stopped) return { ok: false, why: 'too many failures today' };
  if (r.lastEndAt !== null && g.now - r.lastEndAt < PLAY_GAP_MS) return { ok: false, why: 'played lately' };
  return { ok: true, part };
}

export interface SeedSources {
  /** What she remembers about them: facts and likes, not what she read. */
  aboutThem: readonly string[];
  /** What she read and kept, strongest first. */
  interests: readonly string[];
  /** Something random, when there is one: a title from anywhere. */
  random?: string;
}

export type SeedKind = 'them' | 'interest' | 'random';

export interface Seed {
  part: Part;
  kind: SeedKind;
  /** The memory or title it starts from, as it is. */
  topic: string;
}

/**
 * Where a session starts. Bored about them: something she knows of them. Bored about Wisdom or
 * Power: one of her interests, or something random, about one time in three, or whenever she has
 * none. `dice` is `Math.random`'s shape. Null when she has nothing at all to start from.
 */
export function seedFor(part: Part, s: SeedSources, dice: () => number): Seed | null {
  const pick = <T>(list: readonly T[]): T | undefined => list[Math.min(list.length - 1, Math.floor(dice() * list.length))];
  if (part === 'courage') {
    const topic = pick(s.aboutThem);
    if (topic !== undefined) return { part, kind: 'them', topic };
  }
  const random = s.random !== undefined && s.random.trim() !== '' ? s.random.trim() : undefined;
  // Her strongest few, so a fascination comes back more than a passing read.
  const interest = pick(s.interests.slice(0, 5));
  if (interest !== undefined && (random === undefined || dice() >= 1 / 3)) return { part, kind: 'interest', topic: interest };
  if (random !== undefined) return { part, kind: 'random', topic: random };
  const topic = pick(s.aboutThem);
  return topic === undefined ? null : { part, kind: 'them', topic };
}

/** Whether a kept memory is one she read. */
export const isRead = (text: string): boolean => text.startsWith(READ_MARK);

/** How a thing she read is kept: "You read on en.wikipedia.org: Starlings gather in murmurations." */
export function readMemory(site: string, text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim().replace(/^["“]|["”]$/g, '');
  return site === '' ? `${READ_MARK}: ${clean}` : `${READ_MARK} on ${site}: ${clean}`;
}

/** The thing itself, without where she read it. */
export function readText(memory: string): string {
  return memory.replace(/^You read(?: on [^:]+)?:\s*/, '');
}

/** One session, as it went. */
export interface Session {
  seed: Seed;
  tried: number;
  failed: number;
  /** Searches that found nothing. */
  empty: number;
  /** Searches and pages that worked. */
  worked: number;
  kept: string[];
  maybeThem?: string;
  /** The title of the last page she read, when one opened. */
  reading?: string;
}

/** What a session did to her, by the design's table. */
export function movesOf(s: Session): Moves {
  const kept = s.kept.length;
  return {
    wisdom: 3 * kept - 2 * s.empty,
    power: -3 * s.failed + (s.worked >= 2 && s.failed === 0 ? 2 : 0),
    courage: s.seed.kind === 'them' && kept > 0 ? 3 : 0,
  };
}

export const movedBy = (m: Moves): number => Math.abs(m.courage) + Math.abs(m.wisdom) + Math.abs(m.power);

/**
 * A session ended. Counts it for the day, stops play for the day after `FAILING_SESSIONS` mostly
 * failed ones in a row, and keeps something to say when it moved her enough.
 */
export function sessionEnded(r: PlayRecord, s: Session, now: number, interrupted: boolean): PlayRecord {
  const day = today(r, now);
  const sessions = [...day.sessions, { tried: s.tried, failed: s.failed }];
  const failing = sessions.slice(-FAILING_SESSIONS);
  const stopped = day.stopped || (failing.length === FAILING_SESSIONS && failing.every((x) => x.tried > 0 && x.failed * 2 > x.tried));
  const moved = movesOf(s);
  const share: Share | null = movedBy(moved) >= CHIME_AT || s.maybeThem !== undefined
    ? {
        at: now,
        about: s.reading ?? s.seed.topic,
        kept: s.kept,
        moved,
        failed: s.failed,
        tried: s.tried,
        ...(s.maybeThem !== undefined ? { maybeThem: s.maybeThem } : {}),
      }
    : day.share;
  return {
    ...day,
    sessions,
    stopped,
    lastEndAt: now,
    share,
    interrupted: interrupted ? { about: s.reading ?? s.seed.topic, at: now } : null,
  };
}

/** What she has to say, while it is fresh. */
export function freshShare(r: PlayRecord, now: number): Share | null {
  return r.share !== null && now - r.share.at <= SHARE_FRESH_MS ? r.share : null;
}

/** Reads a stored record back. */
export function coercePlay(stored: unknown): PlayRecord {
  if (stored === null || typeof stored !== 'object') return NO_PLAY;
  const d = stored as Record<string, unknown>;
  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const str = (v: unknown, max = 300): string => (typeof v === 'string' ? v.slice(0, max) : '');
  const sessions = Array.isArray(d['sessions'])
    ? d['sessions'].flatMap((x: unknown) => {
        const o = (x ?? {}) as Record<string, unknown>;
        const tried = num(o['tried']);
        const failed = num(o['failed']);
        return tried === null || failed === null ? [] : [{ tried, failed }];
      }).slice(-20)
    : [];
  const moves = (v: unknown): Moves => {
    const o = (v ?? {}) as Record<string, unknown>;
    return { courage: num(o['courage']) ?? 0, wisdom: num(o['wisdom']) ?? 0, power: num(o['power']) ?? 0 };
  };
  const s = d['share'] as Record<string, unknown> | null | undefined;
  const shareAt = s ? num(s['at']) : null;
  const share: Share | null = s && shareAt !== null
    ? {
        at: shareAt,
        about: str(s['about']),
        kept: Array.isArray(s['kept']) ? s['kept'].map((k) => str(k)).filter((k) => k !== '').slice(-6) : [],
        moved: moves(s['moved']),
        failed: num(s['failed']) ?? 0,
        tried: num(s['tried']) ?? 0,
        ...(typeof s['maybeThem'] === 'string' ? { maybeThem: str(s['maybeThem']) } : {}),
      }
    : null;
  const i = d['interrupted'] as Record<string, unknown> | null | undefined;
  const iAt = i ? num(i['at']) : null;
  return {
    day: str(d['day'], 10),
    sessions,
    stopped: d['stopped'] === true,
    lastEndAt: num(d['lastEndAt']),
    share,
    interrupted: i && iAt !== null ? { about: str(i['about']), at: iAt } : null,
  };
}

/** For Diagnostics: today's play in a line or two. */
export function describePlay(r: PlayRecord, now: number): string[] {
  const d = today(r, now);
  const tried = d.sessions.reduce((n, s) => n + s.tried, 0);
  const failed = d.sessions.reduce((n, s) => n + s.failed, 0);
  const lines = [`Play today: ${d.sessions.length} session${d.sessions.length === 1 ? '' : 's'}, ${tried} pages and searches tried, ${failed} failed${tried > 0 ? ` (${Math.round((100 * failed) / tried)}%)` : ''}${d.stopped ? '; stopped for the day after too many failures' : ''}.`];
  const share = freshShare(d, now);
  if (share !== null) lines.push(`Something to tell them: read about ${share.about} (C ${share.moved.courage}, W ${share.moved.wisdom}, P ${share.moved.power}).`);
  return lines;
}
