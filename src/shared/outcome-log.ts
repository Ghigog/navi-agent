/**
 * The outcome log (NAV-115).
 *
 * **The PRD's learning half is cut** — blending a p90 out of three sessions is the maximum of
 * three numbers wearing a statistical hat, not a model. What survives is the log itself, because
 * the controls the user actually needs — mute this, stop raising that — have to remember
 * something, and that is this file's whole job.
 *
 * Two different things share one store and must not be confused. `entries` is a bounded history,
 * the same shape `policy.ts#MAX_AUDIT_ENTRIES` already tests for — trimming the oldest one costs
 * nothing NAV-110 depends on. `mutedSubjects` and `mutedActivities` are the opposite: never
 * bounded, never dropped on their own, because a mute is a standing instruction, not a fact that
 * ages out. `main/outcome-log-store.ts` persists both to disk for the same reason
 * `main/notes-store.ts` does — a mute set and then lost on restart is a promise broken silently.
 *
 * `subject` and `activity` are the two identifiers `shared/interruption.ts#GateInput` already
 * distinguishes: `subject` is `event.app.bundleId` today, the precise thing "never twice" already
 * keys on, and the bubble's own "Stop bringing this up" button mutes at this level. `activity` is
 * `event.app.name`, the broader, readable grouping NAV-113 mutes by — the same pair a future
 * calendar-based subject would still fit, since neither is tied to being an app.
 *
 * **"Overridden" in this ticket's acceptance criteria is `dismissed` here.** `interruption.ts`
 * already has a three-way `RemarkResponse` — `acknowledged` | `ignored` | `dismissed` — and
 * inventing a second vocabulary for the same three outcomes would be the kind of duplicate
 * abstraction this codebase avoids elsewhere. This file reuses it rather than adding one.
 *
 * Pure. No clock is read in here — every function takes `at` from its caller, the same discipline
 * `interruption.ts` and `policy.ts` already hold to.
 */

import type { Facts, RemarkResponse } from './interruption.js';

export interface OutcomeEntry {
  at: number;
  subject: string;
  activity: string;
  remark: string;
  outcome: RemarkResponse;
}

/**
 * One presence decision (EPIC-8), spoken or not. Where `entries` records only remarks that were
 * shown and answered, this records every pass through the loop with the `Facts` it was given, so
 * "why did she speak / stay quiet" can be answered afterwards. `facts` is null when the gate
 * stopped it before any were gathered. `rejected` is a remark the model wrote that failed
 * `validateRemark` — kept here, never shown.
 */
export type DecisionOutcome = 'gated' | 'unavailable' | 'silent' | 'rejected' | 'spoke';

export interface DecisionEntry {
  id: string;
  at: number;
  trigger: 'activity' | 'tick';
  subject: string;
  activity: string;
  outcome: DecisionOutcome;
  reason: string;
  facts: Facts | null;
  remark: string | null;
  surface: 'desktop' | 'telegram' | null;
  response: RemarkResponse | null;
}

export interface OutcomeLog {
  entries: OutcomeEntry[];
  decisions: DecisionEntry[];
  mutedSubjects: string[];
  mutedActivities: string[];
}

export const EMPTY_OUTCOME_LOG: OutcomeLog = { entries: [], decisions: [], mutedSubjects: [], mutedActivities: [] };

/** Bounded the same way `policy.ts#MAX_AUDIT_ENTRIES` is. The mute lists below are never subject to this. */
export const MAX_OUTCOME_ENTRIES = 500;

export function recordOutcome(log: OutcomeLog, entry: OutcomeEntry): OutcomeLog {
  const entries = [...log.entries, entry];
  return {
    ...log,
    entries: entries.length > MAX_OUTCOME_ENTRIES ? entries.slice(entries.length - MAX_OUTCOME_ENTRIES) : entries,
  };
}

export function recordDecision(log: OutcomeLog, decision: DecisionEntry): OutcomeLog {
  return { ...log, decisions: bounded([...log.decisions, decision]) };
}

/** The first answer wins: a later one (say, the 30s timeout after a tap) changes nothing. */
export function answerDecision(log: OutcomeLog, id: string, response: RemarkResponse): OutcomeLog {
  const target = log.decisions.find((d) => d.id === id);
  if (target === undefined || target.response !== null) return log;
  return { ...log, decisions: log.decisions.map((d) => (d === target ? { ...d, response } : d)) };
}

function bounded<T>(list: T[]): T[] {
  return list.length > MAX_OUTCOME_ENTRIES ? list.slice(list.length - MAX_OUTCOME_ENTRIES) : list;
}

function added(list: readonly string[], value: string): string[] {
  return list.includes(value) ? [...list] : [...list, value];
}

/** "Stop bringing this up" (this ticket's first acceptance criterion): permanent, and only this subject. */
export function muteSubject(log: OutcomeLog, subject: string): OutcomeLog {
  return { ...log, mutedSubjects: added(log.mutedSubjects, subject) };
}

export function unmuteSubject(log: OutcomeLog, subject: string): OutcomeLog {
  return { ...log, mutedSubjects: log.mutedSubjects.filter((s) => s !== subject) };
}

/** The broader mute NAV-113 surfaces. Stops future remarks; `entries` already written are untouched. */
export function muteActivity(log: OutcomeLog, activity: string): OutcomeLog {
  return { ...log, mutedActivities: added(log.mutedActivities, activity) };
}

export function unmuteActivity(log: OutcomeLog, activity: string): OutcomeLog {
  return { ...log, mutedActivities: log.mutedActivities.filter((a) => a !== activity) };
}

/** What `interruption.ts#mayInterrupt` checks before it spends anything else on a decision. */
export function isMuted(log: OutcomeLog, subject: string, activity: string): boolean {
  return log.mutedSubjects.includes(subject) || log.mutedActivities.includes(activity);
}

const OUTCOMES: readonly RemarkResponse[] = ['acknowledged', 'ignored', 'dismissed'];
const DECISION_OUTCOMES: readonly DecisionOutcome[] = ['gated', 'unavailable', 'silent', 'rejected', 'spoke'];
const SURFACES = ['desktop', 'telegram'] as const;

/** Same rule as every other file that reads a file: degrade, never propagate a shape. */
export function coerceOutcomeLog(stored: unknown): OutcomeLog {
  if (stored === null || typeof stored !== 'object') return { ...EMPTY_OUTCOME_LOG };
  const raw = stored as Partial<Record<keyof OutcomeLog, unknown>>;

  const str = (v: unknown): string => (typeof v === 'string' ? v : '');
  const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const strings = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((s): s is string => typeof s === 'string'))] : []);

  const entries = Array.isArray(raw.entries)
    ? raw.entries
        .map((e) => e as Partial<OutcomeEntry>)
        .filter((e) => typeof e.subject === 'string' && typeof e.outcome === 'string' && OUTCOMES.includes(e.outcome as RemarkResponse))
        .map((e) => ({
          at: num(e.at),
          subject: str(e.subject),
          activity: str(e.activity),
          remark: str(e.remark),
          outcome: e.outcome as RemarkResponse,
        }))
    : [];

  const decisions = Array.isArray(raw.decisions)
    ? raw.decisions
        .map((d) => d as Partial<DecisionEntry>)
        .filter(
          (d) =>
            typeof d.id === 'string' &&
            (d.trigger === 'activity' || d.trigger === 'tick') &&
            DECISION_OUTCOMES.includes(d.outcome as DecisionOutcome),
        )
        .map(
          (d): DecisionEntry => ({
            id: str(d.id),
            at: num(d.at),
            trigger: d.trigger as DecisionEntry['trigger'],
            subject: str(d.subject),
            activity: str(d.activity),
            outcome: d.outcome as DecisionOutcome,
            reason: str(d.reason),
            facts: d.facts !== null && typeof d.facts === 'object' ? d.facts : null,
            remark: typeof d.remark === 'string' ? d.remark : null,
            surface: SURFACES.find((x) => x === d.surface) ?? null,
            response: OUTCOMES.find((x) => x === d.response) ?? null,
          }),
        )
    : [];

  return {
    entries: bounded(entries),
    decisions: bounded(decisions),
    mutedSubjects: strings(raw.mutedSubjects),
    mutedActivities: strings(raw.mutedActivities),
  };
}
