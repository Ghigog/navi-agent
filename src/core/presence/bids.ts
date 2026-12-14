/**
 * Her wish to speak first, run against the clock (emotions.md §13).
 *
 * Once a minute: are they there, how long has it been, how does she feel (`shared/bids.ts`)? If
 * she wants them she first comes close, and then takes a turn of her own on her ordinary prompt
 * (`prompt/thought.ts`), handed what she can see of what they are doing and what she remembers
 * that touches it. Then she waits to be answered. Words from them, or opening her chat or poking
 * her, is an answer. Nothing, from someone who was there, is being ignored: it costs the Love
 * Meter, and her next one comes sooner and says so.
 *
 * The pause switch and quiet hours stop all of it, before anything is read. Nothing here runs
 * while a conversation is under way: `think` refuses when a turn is in hand.
 *
 * Plain Node; the clock, the stores and the model turn are injected.
 */

import { checkInBody, noticeBody, restlessBody, thoughtBody } from '../../prompt/thought.js';
import type { Part } from '../../shared/restless.js';
import { BID_ANSWER_MS, present, wish, type Attention, type BidRecord } from '../../shared/bids.js';
import type { Dimension, EmotionState } from '../../shared/emotion.js';
import type { Glance } from '../../prompt/glance.js';
import type { BannerRead } from '../../prompt/notification.js';
import { SEEN_AFTER_MS, type Noticing } from '../../shared/habits.js';
import { inQuietHours, quietHoursFrom } from '../../shared/interruption.js';
import { IN_FRONT_FRESH_MS, inFrontLine } from '../../shared/in-front.js';
import { momentsLine, NOT_WATCHING, told, watch, type Watching } from '../../shared/moments.js';
import type { Settings } from '../../shared/settings.js';
import type { PresenceClock } from './index.js';

/** How often she asks herself. */
export const BID_TICK_MS = 60_000;
/** After a thought that came to nothing (her model was busy, asleep or failed), how long before another. */
export const BID_RETRY_MS = 10 * 60_000;
/** Something she noticed is worth a word for this long, and only while that app is still in front. */
export const NOTICE_FRESH_MS = 10 * 60_000;
/** The same app is not worth another word for this long. */
export const NOTICE_AGAIN_MS = 6 * 60 * 60_000;
/** She glances at the window they are in at most this often. */
export const GLANCE_GAP_MS = 5 * 60_000;

/** The value each thing she can notice is about: what dips as she asks, and what their answer pays into. */
const ABOUT: Record<Exclude<Noticing['kind'], 'pattern' | 'notification'>, Dimension> = {
  newApp: 'wisdom',
  unknown: 'wisdom',
  could: 'power',
  personal: 'courage',
};

export interface BidsDeps {
  clock: PresenceClock;
  /** Read fresh on every check, so the pause switch applies at once. */
  settings(): Settings;
  emotion: {
    load(): EmotionState;
    spokeAt(): number | null;
    bids(): BidRecord;
    bidMade(): void;
    bidAnswered(): void;
    bidLapsed(wasPresent: boolean): EmotionState;
    /** The value she would check in about now, or null (`shared/checkin.ts`). Absent, she never checks in. */
    checkIn?(): Dimension | null;
    checkedIn?(dimension: Dimension): void;
    /** Asking about something she does not know (`shared/wonder.ts`). Absent, asking costs and pays nothing. */
    mayWonder?(): boolean;
    wonder?(dimension: Dimension): EmotionState;
    unwonder?(): void;
    /** They were at the Mac for this long: her restless clocks run (`shared/restless.ts`). Absent, they never run. */
    atTheMac?(ms: number): void;
    /** The part she may speak first about, having had nothing new there (`shared/restless.ts`). Absent, never. */
    restlessBid?(): Part | null;
    restlessSaid?(part: Part): void;
  };
  /** Sleepy or asleep by fatigue's meter: tired wins over restless. Absent, never tired. */
  tired?(): boolean;
  /**
   * What she has seen of their habits (`shared/habits.ts`): told each app they settle in, it says
   * whether that is new to her or a pattern. Absent, she notices neither.
   */
  habits?: { seen(app: string): Noticing | null; saidPattern(app: string): void };
  /**
   * A turn of her own (`Runtime.think`). Resolves with what she said, '' for nothing. `checkIn`:
   * she is asking how she is doing, so their next message is read as an answer, and `skill`, the
   * newest thing she did that they never confirmed, is confirmed by a yes.
   */
  think(thought: string, checkIn?: { skill?: string }): Promise<string>;
  /** The newest trick they never confirmed (`shared/tricks.ts`), for a check-in to ask about. */
  unconfirmed?(): string | undefined;
  /** What she remembers that shares words with this, best first. */
  remember(query: string): string[];
  /**
   * Her one-word read of the window they are in (`prompt/glance.ts`). Null when there was no
   * reading. Absent, she never glances.
   */
  glance?(app: string, title: string): Promise<Glance | null>;
  /**
   * Her one-word read of a notification banner (`prompt/notification.ts`), asked once she may
   * speak about it. Null when there was no reading, and then, as with "nothing", she lets it pass.
   * Absent, she does not notice notifications.
   */
  readBanner?(texts: readonly string[]): Promise<BannerRead | null>;
  /** She has come close: her body, before her words. */
  near(): void;
  log?(line: string): void;
}

export interface Bids {
  /** What the desktop reports of their attention. Anything that is not a report is dropped. */
  attention(report: unknown): void;
  /** They turned to her without words: opened her chat, poked her. */
  noticed(): void;
  /**
   * What she saw them doing while they were quiet (`shared/moments.ts`), as one line, '' for
   * nothing. Said once: asking for it clears what was kept.
   */
  moments(): string;
  /** The app in front of them and its window's title, as one line, '' when none is fresh. */
  inFront(): string;
  tick(): Promise<void>;
  start(): void;
  stop(): void;
}

/** Reads a report off the wire. Times are the desktop's; `at` is stamped here, on arrival. */
export function readAttention(report: unknown, now: number): Attention | null {
  if (report === null || typeof report !== 'object') return null;
  const r = report as Record<string, unknown>;
  const idleMs = r['idleMs'];
  if (typeof idleMs !== 'number' || !Number.isFinite(idleMs) || idleMs < 0) return null;
  const text = (v: unknown, max: number): string | undefined =>
    typeof v === 'string' && v.trim() !== '' ? v.trim().slice(0, max) : undefined;
  const app = text(r['app'], 80);
  const title = text(r['title'], 200);
  const since = r['appSinceMs'];
  const banner = Array.isArray(r['notification'])
    ? r['notification'].flatMap((t) => (text(t, 200) === undefined ? [] : [text(t, 200)!])).slice(0, 6)
    : [];
  return {
    at: now,
    idleMs,
    ...(app !== undefined ? { app } : {}),
    ...(app !== undefined && typeof since === 'number' && Number.isFinite(since) && since >= 0 ? { appSinceMs: since } : {}),
    ...(app !== undefined && title !== undefined ? { title } : {}),
    ...(banner.length > 0 ? { notification: banner } : {}),
  };
}

export function createBids(deps: BidsDeps): Bids {
  const { clock } = deps;
  let attention: Attention | null = null;
  /** The last app seen in front, and its title: kept while they type to her, when she is in front. */
  let front: { app: string; title?: string; at: number } | null = null;
  /** The long stretches she has watched go by. In memory only: it is what was on their screen. */
  let watching: Watching = NOT_WATCHING;
  /** The bid she is waiting on an answer to. */
  let waiting: { at: number; timer: unknown } | null = null;
  /** What she has just noticed and not yet said (`shared/habits.ts`). */
  let noticing: { what: Noticing; at: number } | null = null;
  /** When each app was last worth a word, so one sitting is one chance. In memory only. */
  const offered = new Map<string, number>();
  let glancing = false;
  let glancedAt = -Infinity;
  let thinking = false;
  let near = false;
  let notBefore = 0;
  let interval: unknown = null;
  /** The last tick, so the clocks count the time between ticks (`shared/restless.ts` caps a step). */
  let tickedAt: number | null = null;

  const paused = (s: Settings, now: number): boolean => s.ambientPaused || inQuietHours(quietHoursFrom(s), now);

  /** The answer window closed. Their words would have cleared `waiting` already (`noticed`), or show in `spokeAt`. */
  function lapse(at: number): void {
    if (waiting === null || waiting.at !== at) return;
    waiting = null;
    const spoke = deps.emotion.spokeAt();
    if (spoke !== null && spoke >= at) return;
    const was = present(attention, clock.now());
    deps.emotion.bidLapsed(was);
    deps.log?.(`bid: unanswered, ${was ? 'they were there' : 'they had stepped away'}`);
  }

  async function tick(): Promise<void> {
    const now = clock.now();
    // Her restless clocks run only while they are at the Mac, whatever else stops her speaking.
    if (present(attention, now)) deps.emotion.atTheMac?.(Math.max(0, now - (tickedAt ?? now - BID_TICK_MS)));
    tickedAt = now;
    if (thinking || waiting !== null || now < notBefore) return;
    if (paused(deps.settings(), now)) return;

    const state = deps.emotion.load();
    const bids = deps.emotion.bids();
    const spokeAt = deps.emotion.spokeAt();
    const stuck = deps.emotion.checkIn?.() ?? null;
    // What she noticed goes stale: they have moved on to something else, or it was a while ago.
    // A notification is not tied to the app in front, only to the time.
    if (noticing !== null && (now - noticing.at > NOTICE_FRESH_MS || (noticing.what.kind !== 'notification' && attention?.app !== noticing.what.app))) noticing = null;
    // All but a pattern or a notification open a question, and she only has so many of those in her (`shared/wonder.ts`).
    const remark = noticing !== null && (noticing.what.kind === 'pattern' || noticing.what.kind === 'notification');
    const noticed = noticing !== null && (remark || deps.emotion.mayWonder?.() !== false) ? noticing.what : null;
    // Restless about a part that has gone stale, unless she is tired: sleepy wins over bored.
    const stale = deps.emotion.restlessBid?.() ?? null;
    const restless = stale !== null && deps.tired?.() !== true ? stale : null;
    const want = wish({ now, spokeAt, bids, state, attention, checkIn: stuck, notice: noticed !== null, restless: restless !== null });
    // A notification is read once she may speak about it, before she so much as comes over: most
    // give her nothing, and then nothing about her changes.
    if (want === 'notice' && noticed?.kind === 'notification' && noticed.read === undefined) {
      const banner = noticed;
      thinking = true;
      let read: BannerRead | null = null;
      try {
        read = deps.readBanner === undefined ? null : await deps.readBanner(banner.texts);
      } catch {
        read = null;
      } finally {
        thinking = false;
      }
      if (noticing?.what !== banner) return;
      if (read !== 'personal' && read !== 'unknown') {
        noticing = null;
        deps.log?.(`bid: notice let pass (notification read ${read ?? 'none'})`);
        return;
      }
      noticing = { ...noticing, what: { ...banner, read } };
      return tick();
    }
    if (want === 'nothing') {
      near = false;
      return;
    }
    // Her body first. Once per approach: she comes over, she does not keep arriving.
    if (!near) {
      near = true;
      deps.near();
    }
    if (want === 'hover' || spokeAt === null) return;

    const seen = attention;
    const query = [seen?.app, seen?.title].filter((part): part is string => part !== undefined).join(' ');
    const skill = want === 'checkIn' ? deps.unconfirmed?.() : undefined;
    const about = want === 'notice' ? noticed : null;
    // Not knowing costs her a little, taken now that she may actually ask; the answer gives back more.
    const dips = about !== null && about.kind !== 'pattern' && about.kind !== 'notification' ? ABOUT[about.kind] : null;
    const wondering = dips !== null && deps.emotion.wonder !== undefined;
    if (dips !== null) deps.emotion.wonder?.(dips);
    const thought = about !== null
      ? noticeBody(about, { ...(seen?.title !== undefined ? { title: seen.title } : {}), ...(query !== '' ? { remembered: deps.remember(query) } : {}) })
      : want === 'checkIn' && stuck !== null ? checkInBody(stuck, skill)
      : want === 'restless' && restless !== null ? restlessBody(restless, {
        ...(seen?.app !== undefined ? { app: seen.app } : {}),
        ...(seen?.appSinceMs !== undefined ? { appSinceMs: seen.appSinceMs } : {}),
        ...(seen?.title !== undefined ? { title: seen.title } : {}),
        ...(query !== '' ? { remembered: deps.remember(query) } : {}),
      }) : thoughtBody({
      sinceMs: now - spokeAt,
      emotion: state.emotion,
      unanswered: bids.unanswered,
      ...(seen?.app !== undefined ? { app: seen.app } : {}),
      ...(seen?.appSinceMs !== undefined ? { appSinceMs: seen.appSinceMs } : {}),
      ...(seen?.title !== undefined ? { title: seen.title } : {}),
      ...(query !== '' ? { remembered: deps.remember(query) } : {}),
    });

    thinking = true;
    let said = '';
    try {
      said = want === 'checkIn' ? await deps.think(thought, skill !== undefined ? { skill } : {}) : await deps.think(thought);
    } catch {
      said = '';
    } finally {
      thinking = false;
    }
    const after = clock.now();
    if (said === '' && about?.kind === 'notification') {
      // She read it and let it pass. One banner is one chance, and letting it pass is not a bid
      // that failed: nothing waits, and nothing else she has to say is held back for it.
      noticing = null;
      near = false;
      deps.log?.('bid: notice let pass (notification, nothing said)');
      return;
    }
    if (said === '') {
      if (wondering) deps.emotion.unwonder?.();
      notBefore = after + BID_RETRY_MS;
      return;
    }
    deps.emotion.bidMade();
    if (about !== null) {
      if (about.kind === 'pattern') deps.habits?.saidPattern(about.app);
      noticing = null;
    }
    if (want === 'checkIn' && stuck !== null) deps.emotion.checkedIn?.(stuck);
    if (want === 'restless' && restless !== null) deps.emotion.restlessSaid?.(restless);
    near = false;
    deps.log?.(`bid: ${want}${want === 'restless' ? ` about ${restless}` : ''} (${state.emotion}, ${bids.unanswered} unanswered): ${said.replace(/\s+/g, ' ').slice(0, 120)}`);
    waiting = { at: after, timer: clock.setTimeout(() => lapse(after), BID_ANSWER_MS) };
  }

  return {
    attention(report) {
      const read = readAttention(report, clock.now());
      if (read === null) return;
      attention = read;
      // Her own window in front reports no app: what they were in before they turned to her stays.
      if (read.app !== undefined) front = { app: read.app, ...(read.title !== undefined ? { title: read.title } : {}), at: read.at };
      watching = watch(watching, read);
      // A notification that came in. It does not push aside something she already has to say.
      if (read.notification !== undefined && noticing === null) {
        noticing = { what: { kind: 'notification', app: '', texts: read.notification }, at: read.at };
      }
      // An app they have settled in goes into what she knows of their habits, and may be worth a word.
      if (read.app !== undefined && (read.appSinceMs ?? 0) >= SEEN_AFTER_MS && deps.habits !== undefined) {
        const what = deps.habits.seen(read.app);
        // Once per sitting: a pattern holds for the whole hour, and she gets one chance to say it.
        if (what !== null && read.at - (offered.get(what.app) ?? -Infinity) > NOTICE_AGAIN_MS) {
          offered.set(what.app, read.at);
          noticing = { what, at: read.at };
        }
      }
      // A glance at the window they have settled in: not often, never the same window twice in a
      // sitting, and not while she already has something to say or no question left to ask.
      const { app, title } = read;
      if (deps.glance !== undefined && app !== undefined && title !== undefined && (read.appSinceMs ?? 0) >= SEEN_AFTER_MS
        && noticing === null && !glancing && waiting === null && read.at - glancedAt >= GLANCE_GAP_MS
        && read.at - (offered.get(`${app}\n${title}`) ?? -Infinity) > NOTICE_AGAIN_MS
        && !paused(deps.settings(), read.at) && deps.emotion.mayWonder?.() !== false) {
        glancing = true;
        glancedAt = read.at;
        offered.set(`${app}\n${title}`, read.at);
        void deps.glance(app, title).catch(() => null).then((kind) => {
          glancing = false;
          if (kind === null || kind === 'nothing') return;
          // Offering a hand takes Power: at Low she keeps it to herself.
          if (kind === 'could' && deps.emotion.load().levels.power !== 'high') return;
          if (noticing === null) noticing = { what: { kind, app, title }, at: clock.now() };
        });
      }
    },
    inFront() {
      if (front === null || clock.now() - front.at > IN_FRONT_FRESH_MS) return '';
      return inFrontLine(front);
    },
    moments() {
      const line = momentsLine(watching, clock.now());
      watching = told(watching);
      return line;
    },
    noticed() {
      if (waiting === null) return;
      clock.clearTimeout(waiting.timer);
      waiting = null;
      deps.emotion.bidAnswered();
    },
    tick,
    start() {
      if (interval === null) interval = clock.setInterval(() => void tick(), BID_TICK_MS);
    },
    stop() {
      if (interval !== null) clock.clearInterval(interval);
      interval = null;
      if (waiting !== null) clock.clearTimeout(waiting.timer);
      waiting = null;
    },
  };
}
