/**
 * Navi's presence loop (EPIC-8), lifted out of the desktop's `handleActivityChange`: gather facts,
 * ask the gate, take the judgement turn, and speak once on the surface the user is using. Plain
 * Node; the clock, stores, calendar, memory and model are all injected.
 *
 * The order in `decide` is the point. Quiet hours and the pause switch are checked before anything
 * is read, and again after the model returns, because a judgement can take seconds and the user's
 * night does not wait for it.
 */

import { randomUUID } from 'node:crypto';
import { judge } from '../../agent/judgement.js';
import type { Provider } from '../../agent/client.js';
import type { ActivityEvent } from '../../shared/activity.js';
import type { CommitmentCache } from '../../shared/calendar.js';
import type { EmotionState } from '../../shared/emotion.js';
import {
  factsFor, INITIAL_INTERRUPTION_STATE, inQuietHours, mayInterrupt, quietHoursFrom, remarkMade, remarkResponded, REMARK_ANSWER_MS,
  type Facts, type InterruptionState, type RemarkResponse,
} from '../../shared/interruption.js';
import {
  answerDecision, isMuted, muteSubject, recordDecision, recordOutcome,
  type DecisionEntry, type DecisionOutcome, type OutcomeLog,
} from '../../shared/outcome-log.js';
import type { RemarkAction } from '../../shared/protocol.js';
import type { Settings } from '../../shared/settings.js';
import { REMARK_CHOICES, type PresenceSurface, type SurfaceKind } from './surface.js';

export { REMARK_CHOICES, type PresenceRemark, type PresenceSurface, type SurfaceKind } from './surface.js';

/** How often the periodic trigger looks at the calendar. */
export const TICK_MS = 5 * 60_000;

export interface Store<T> {
  load(): T;
  save(value: T): void;
}

export interface PresenceClock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

export interface PresenceDeps {
  clock: PresenceClock;
  /** Read fresh on every check, so a settings change applies without a restart. */
  settings(): Settings;
  interruption: Store<InterruptionState>;
  outcomeLog: Store<OutcomeLog>;
  calendar(): CommitmentCache;
  recall(query: string): string[];
  /** Note text only; used as extra memory lines. */
  notes(query: string): string[];
  emotion(): EmotionState;
  /** `judgementProvider` in production, a fake in tests. */
  model(settings: Settings): Provider | null;
}

export interface Presence {
  attach(surface: PresenceSurface): () => void;
  interacted(kind: SurfaceKind): void;
  activity(event: ActivityEvent): Promise<void>;
  tick(): Promise<void>;
  respond(remarkId: string, action: RemarkAction): void;
  /** 'Delete all data': forget the interruption budget. */
  reset(): void;
  start(): void;
  stop(): void;
}

interface Pending {
  decisionId: string;
  subject: string;
  activity: string;
  remark: string;
  surface: SurfaceKind;
  timer: unknown;
}

const RESPONSE_OF: Record<RemarkAction, RemarkResponse> = { ack: 'acknowledged', dismiss: 'dismissed', mute: 'dismissed' };

export function createPresence(deps: PresenceDeps): Presence {
  const { clock } = deps;
  let interruption = deps.interruption.load();
  let log = deps.outcomeLog.load();
  const surfaces = new Set<PresenceSurface>();
  const lastInteracted = new Map<SurfaceKind, number>();
  const pending = new Map<string, Pending>();
  let deciding = false;
  let interval: unknown = null;

  const saveLog = (next: OutcomeLog): void => {
    log = next;
    deps.outcomeLog.save(log);
  };

  const paused = (s: Settings, now: number): boolean => s.ambientPaused || inQuietHours(quietHoursFrom(s), now);

  async function decide(trigger: 'activity' | 'tick', subject: string, activity: string, relevant: (f: Facts) => boolean, query: (f: Facts) => string): Promise<void> {
    const at = clock.now();
    const entry = (outcome: DecisionOutcome, reason: string, facts: Facts | null, remark: string | null = null, surface: SurfaceKind | null = null): DecisionEntry => ({
      id: randomUUID(), at, trigger, subject, activity, outcome, reason, facts, remark, surface, response: null,
    });
    const record = (e: DecisionEntry): void => saveLog(recordDecision(log, e));

    // (1) Absolute stops, before anything is read.
    const s0 = deps.settings();
    if (paused(s0, at)) return record(entry('gated', s0.ambientPaused ? 'Paused.' : 'Quiet hours.', null));
    // (2)
    if (deciding) return record(entry('gated', 'Already deciding.', null));

    deciding = true;
    try {
      // (3)
      const facts = factsFor(deps.calendar(), at);
      const gate = mayInterrupt({
        state: interruption, now: at, changed: true, relevant: relevant(facts), subject,
        quietHours: quietHoursFrom(s0), muted: isMuted(log, subject, activity),
      });
      if (!gate.mayAsk) return record(entry('gated', gate.reason, facts));
      // (4)
      const provider = deps.model(s0);
      if (provider === null) return record(entry('unavailable', 'No cloud provider configured for this.', facts));

      // (5)
      const q = query(facts);
      const result = await judge({
        provider,
        input: { facts, memory: [...deps.recall(q), ...deps.notes(q)], screen: '', emotion: deps.emotion() },
      });
      if (!result.available) return record(entry('unavailable', 'No cloud provider configured for this.', facts));
      if (!result.speaks) {
        return result.rejected !== undefined
          ? record(entry('rejected', 'The remark stated something not in the facts.', facts, result.rejected))
          : record(entry('silent', 'Nothing worth saying.', facts));
      }

      // (6) The judgement took time; the night may have started.
      const nowAfter = clock.now();
      const s1 = deps.settings();
      if (paused(s1, nowAfter)) return record(entry('gated', s1.ambientPaused ? 'Paused.' : 'Quiet hours.', facts));

      // (7)
      const target = pickSurface(s1, nowAfter);
      if (target === null) return record(entry('unavailable', 'No surface to speak on.', facts));

      // (8)
      interruption = remarkMade(interruption, nowAfter, subject);
      deps.interruption.save(interruption);
      const spoke = entry('spoke', 'Eligible.', facts, result.remark, target.kind);
      record(spoke);
      pending.set(spoke.id, {
        decisionId: spoke.id, subject, activity, remark: result.remark, surface: target.kind,
        timer: clock.setTimeout(() => answer(spoke.id, 'ignored', false), REMARK_ANSWER_MS),
      });
      target.deliver({ id: spoke.id, text: result.remark, choices: REMARK_CHOICES });
    } finally {
      deciding = false;
    }
  }

  function pickSurface(s: Settings, now: number): PresenceSurface | null {
    const windowMs = s.presenceActiveWindowMinutes * 60_000;
    let best: PresenceSurface | null = null;
    let bestAt = -Infinity;
    for (const surface of surfaces) {
      const at = lastInteracted.get(surface.kind);
      if (at !== undefined && now - at <= windowMs && at > bestAt) {
        best = surface;
        bestAt = at;
      }
    }
    return best ?? [...surfaces].find((x) => x.kind === 'telegram') ?? null;
  }

  /** First answer wins: a later one finds nothing pending. */
  function answer(id: string, response: RemarkResponse, muted: boolean): void {
    const p = pending.get(id);
    if (p === undefined) return;
    pending.delete(id);
    clock.clearTimeout(p.timer);
    interruption = remarkResponded(interruption, response);
    deps.interruption.save(interruption);
    let next = answerDecision(log, p.decisionId, response);
    if (muted) next = muteSubject(next, p.subject);
    next = recordOutcome(next, { at: clock.now(), subject: p.subject, activity: p.activity, remark: p.remark, outcome: response });
    saveLog(next);
  }

  function tick(): Promise<void> {
    const c = factsFor(deps.calendar(), clock.now()).commitment;
    const subject = c === null ? 'calendar:none' : `calendar:${c.title}@${c.start}`;
    return decide('tick', subject, 'calendar', (f) => f.commitment !== null, (f) => f.commitment?.title ?? '');
  }

  return {
    attach(surface) {
      surfaces.add(surface);
      return () => void surfaces.delete(surface);
    },
    interacted(kind) {
      lastInteracted.set(kind, clock.now());
    },
    activity: (event) => decide('activity', event.app.bundleId, event.app.name, () => true, () => event.app.name),
    tick,
    respond(remarkId, action) {
      const p = pending.get(remarkId);
      if (p === undefined) return;
      lastInteracted.set(p.surface, clock.now());
      answer(remarkId, RESPONSE_OF[action], action === 'mute');
    },
    reset() {
      interruption = INITIAL_INTERRUPTION_STATE;
      deps.interruption.save(interruption);
    },
    start() {
      if (interval === null) interval = clock.setInterval(() => void tick(), TICK_MS);
    },
    stop() {
      if (interval !== null) clock.clearInterval(interval);
      interval = null;
    },
  };
}
