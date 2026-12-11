/**
 * Everything that reaches her, and what she says back, as one list for Settings › Diagnostics:
 * what they said (typed or heard), her replies and remarks, touches, what she saw on the screen,
 * what she noticed of their attention, and the sounds she made. Held in memory since the app
 * started, newest last; nothing here is read by her.
 *
 * Plain TypeScript: the desktop's main process keeps it, and the Settings page draws it.
 */

import type { Touch } from './touch.js';

export type SenseKind = 'user' | 'heard' | 'navi' | 'touch' | 'sight' | 'notice' | 'sound';

export interface SenseEntry {
  at: number;
  kind: SenseKind;
  text: string;
}

/** What each kind is called on its tag, and the tag's colour. */
export const SENSE_TAGS: Record<SenseKind, { label: string; color: string }> = {
  // The page's own ink: white on her dark glass, as Nico asked, and still readable on a light one.
  user: { label: 'You', color: 'inherit' },
  heard: { label: 'Heard', color: '#5ac8fa' },
  navi: { label: 'Navi', color: '#ff9fc6' },
  touch: { label: 'Touch', color: '#ff453a' },
  sight: { label: 'Sight', color: '#30d158' },
  notice: { label: 'Notice', color: '#ffd60a' },
  sound: { label: 'Sound', color: '#bf5af2' },
};

/** Long enough for a session's worth of touches and talk; older entries drop off the front. */
export const SENSES_MAX = 400;
/** A look's text is cut here: the log is for seeing what happened, not for reading screens. */
export const SENSE_TEXT_MAX = 300;

export interface SensesLog {
  add(kind: SenseKind, text: string): SenseEntry | null;
  list(): SenseEntry[];
}

export function cut(text: string, max = SENSE_TEXT_MAX): string {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

export function createSensesLog(opts: { now?(): number; max?: number; onEntry?(entry: SenseEntry): void } = {}): SensesLog {
  const now = opts.now ?? Date.now;
  const max = opts.max ?? SENSES_MAX;
  const entries: SenseEntry[] = [];
  return {
    add(kind, text) {
      const t = cut(text);
      if (t === '') return null;
      const entry = { at: now(), kind, text: t };
      entries.push(entry);
      if (entries.length > max) entries.splice(0, entries.length - max);
      opts.onEntry?.(entry);
      return entry;
    },
    list: () => [...entries],
  };
}

/** How hard a touch landed, in a word: 1 and over is a hard blow for this hand. */
export function hardness(force: number): 'soft' | 'firm' | 'hard' {
  return force >= 1 ? 'hard' : force >= 0.4 ? 'firm' : 'soft';
}

/** `[hard] hit · 120% velocity · 0.2 s`: one touch as the log shows it. */
export function touchLine(t: Pick<Touch, 'kind' | 'force' | 'durationMs'>): string {
  return `[${hardness(t.force)}] ${t.kind} · ${Math.round(t.force * 100)}% velocity · ${(t.durationMs / 1000).toFixed(1)} s`;
}

/** What she was shown by a look, by the look's name: what a person would call it. */
const LOOKS: Record<string, string> = {
  look_at_screen: 'looked at the screen',
  look_near_cursor: 'looked near the pointer',
  observe_ui: 'read the window',
};

/** A look and what it gave her, or null for a tool that is not a look. */
export function sightLine(tool: string, ok: boolean, content: string): string | null {
  const what = LOOKS[tool];
  if (what === undefined) return null;
  return ok ? `${what}: ${content}` : `${what}, and could not: ${content}`;
}

/** What she noticed of their attention, only when it changed: the app in front, a banner. */
export function noticeLines(
  before: { app?: string; title?: string } | null,
  now: { app?: string; title?: string; notification?: string[] },
): string[] {
  const lines: string[] = [];
  if (now.app !== undefined && (now.app !== before?.app || now.title !== before?.title)) {
    lines.push(now.title ? `${now.app} is in front: “${now.title}”` : `${now.app} is in front`);
  }
  if (now.notification?.length) lines.push(`a notification: ${now.notification.join(' · ')}`);
  return lines;
}
