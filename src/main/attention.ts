/**
 * What the desktop tells core about their attention, twice a minute (emotions.md §13).
 *
 * How long since they touched anything is always sent while presence is on: it has no content, and
 * it is how she tells being ignored from nobody being there. The app in front and how long it has
 * been there are sent only when she may notice activity, and its window's title only when she may
 * also see the screen. An app on the deny list is reported as nothing at all, and neither is Navi
 * herself. Keystrokes are never read: idle time is the only thing taken from the keyboard.
 *
 * Nothing is kept: each report replaces the last, in memory, on the other side.
 *
 * Same shape as `activity-signal.ts`: the clock, the timer and every read arrive as dependencies,
 * and the timer re-arms after each report settles.
 */

import type { AppInfo } from '../shared/ui-protocol.js';

/** How often a report is sent. */
export const ATTENTION_MS = 30_000;

export interface AttentionReport {
  idleMs: number;
  app?: string;
  appSinceMs?: number;
  title?: string;
  /** A notification banner that came in since the last report: its texts, in order. */
  notification?: string[];
}

export interface AttentionDeps {
  /** Seconds since they last touched the keyboard or mouse (`powerMonitor.getSystemIdleTime`). */
  idleSeconds(): number;
  /** Null means undetermined. */
  frontmostApp(): Promise<AppInfo | null>;
  /** The focused window's title, or null. May reject (no permission, a denied app). */
  title(): Promise<string | null>;
  /** Presence is on at all. Checked before every report: off means nothing is read. */
  enabled(): boolean;
  /** She may notice which app is in front (always, now: it was a setting). */
  mayNotice(): boolean;
  /** She may see the screen (`seeScreen`): the window's title is on it. */
  maySee(): boolean;
  /** Bundle ids she is never told about (the deny list, and herself). */
  denied(bundleId: string): boolean;
  send(report: AttentionReport): void;
  /** The newest notification not yet reported, or null. Absent, she is told of none. */
  notification?(): string[] | null;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimer?: (handle: ReturnType<typeof setTimeout>) => void;
  everyMs?: number;
}

export interface AttentionSignal {
  start(): void;
  stop(): void;
  /** One report now. For tests, and for the moment the link to core comes up. */
  report(): Promise<void>;
}

export function createAttention(deps: AttentionDeps): AttentionSignal {
  const now = deps.now ?? (() => Date.now());
  const setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimer ?? ((handle) => clearTimeout(handle));
  const everyMs = deps.everyMs ?? ATTENTION_MS;
  let handle: ReturnType<typeof setTimeout> | null = null;
  let running = false;
  /** The app in front as of the last report, and since when. */
  let front: { bundleId: string; since: number } | null = null;

  async function report(): Promise<void> {
    if (!deps.enabled()) {
      front = null;
      return;
    }
    const out: AttentionReport = { idleMs: Math.max(0, deps.idleSeconds()) * 1000 };
    if (deps.mayNotice()) {
      const app = await deps.frontmostApp().catch(() => null);
      if (app !== null && !deps.denied(app.bundleId)) {
        const at = now();
        if (front === null || front.bundleId !== app.bundleId) front = { bundleId: app.bundleId, since: at };
        out.app = app.name;
        out.appSinceMs = at - front.since;
        if (deps.maySee()) {
          const title = await deps.title().catch(() => null);
          if (title !== null && title.trim() !== '') out.title = title.trim();
        }
      } else if (app !== null) {
        // A denied app is in front: she is told nothing of it, and forgets what was there before.
        front = null;
      }
    } else {
      front = null;
    }
    // A notification is on their screen whatever is in front, so it goes whenever she may see the screen.
    if (deps.maySee()) {
      const texts = deps.notification?.() ?? null;
      if (texts !== null && texts.length > 0) out.notification = texts;
    }
    deps.send(out);
  }

  const arm = (): void => {
    if (handle !== null) clearTimer(handle);
    handle = null;
    if (running) handle = setTimer(() => void report().catch(() => undefined).finally(arm), everyMs);
  };

  return {
    start() {
      if (running) return;
      running = true;
      arm();
    },
    stop() {
      running = false;
      if (handle !== null) clearTimer(handle);
      handle = null;
    },
    report,
  };
}
