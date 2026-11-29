/**
 * The weekly notice (NAV-113 deferral): when the calendar is disconnected or needs reconnecting,
 * or no cloud provider is set for the judgement turn (NAV-111), Navi says so at most once a week
 * and is quiet otherwise. Pure — the clock is an argument — so the cadence runs under test.
 */

import { statusMessage, type CalendarStatus } from './calendar-oauth.js';

export type NoticeKind = 'calendar' | 'cloud';

/** When each kind of notice was last shown, epoch ms. A kind never shown has no entry. */
export type NoticeLog = Partial<Record<NoticeKind, number>>;

export const NOTICE_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;

export interface NoticeInput {
  now: number;
  log: NoticeLog;
  calendar: CalendarStatus;
  /** Whether `judgementProvider` would return a client. */
  cloudConfigured: boolean;
  /** Settings.ambientPaused — the pause switch suppresses every notice. */
  paused: boolean;
}

/** Checked in this order; each kind has its own weekly clock, and one notice is shown per check. */
const KINDS: readonly NoticeKind[] = ['calendar', 'cloud'];

function applies(kind: NoticeKind, input: NoticeInput): boolean {
  return kind === 'calendar' ? input.calendar.state !== 'connected' : !input.cloudConfigured;
}

/** The kind of notice due right now, or null for silence. */
export function dueNotice(input: NoticeInput): NoticeKind | null {
  if (input.paused) return null;
  for (const kind of KINDS) {
    if (!applies(kind, input)) continue;
    const last = input.log[kind];
    if (last === undefined || input.now - last >= NOTICE_INTERVAL_MS) return kind;
  }
  return null;
}

export function recordNotice(log: NoticeLog, kind: NoticeKind, now: number): NoticeLog {
  return { ...log, [kind]: now };
}

export function noticeText(kind: NoticeKind, calendar: CalendarStatus): string {
  if (kind === 'cloud') {
    return "I can't speak up on my own until a cloud provider is set. Add an OpenAI key in Settings if you want that.";
  }
  return statusMessage(calendar) ?? "Your calendar isn't connected, so I can't watch it for you. Connect it in Settings.";
}

/** Reads a stored log, dropping anything that is not a finite timestamp for a known kind. */
export function coerceNoticeLog(stored: unknown): NoticeLog {
  const out: NoticeLog = {};
  if (stored === null || typeof stored !== 'object') return out;
  for (const kind of KINDS) {
    const value = (stored as Record<string, unknown>)[kind];
    if (typeof value === 'number' && Number.isFinite(value)) out[kind] = value;
  }
  return out;
}
