/**
 * Notification banners, kept for a while (10 December 2026). A banner is on screen for about five
 * seconds, so a look that reads only what is showing would almost never see one. This polls the
 * helper's `notifications` op while she may notice activity and keeps the last few, in memory
 * only, for a look at "notifications" to list, and hands the newest one to her attention report
 * once, so she may notice it (core decides whether she says anything).
 *
 * The clock, the timer and the read are injected, as in `activity-signal.ts`; `enabled()` is
 * checked before every poll, so the pause switch stops the reading itself.
 */

import type { Rect } from '../shared/capture.js';

export const NOTIFICATION_POLL_MS = 2_000;
/** How long a banner is kept after it was last seen. */
export const NOTIFICATION_KEEP_MS = 30 * 60_000;
/** How many are kept. */
export const NOTIFICATION_MAX = 6;

export interface Banner {
  texts: string[];
  frame: Rect;
}

export interface KeptBanner extends Banner {
  /** When it was first seen. */
  at: number;
}

export interface NotificationWatchDeps {
  read(): Promise<Banner[]>;
  enabled(): boolean;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimer?: (handle: ReturnType<typeof setTimeout>) => void;
}

export interface NotificationWatch {
  start(): void;
  stop(): void;
  /** Newest first, within the keep window. */
  recent(): KeptBanner[];
  /** One poll, for tests and for a look that wants what is showing this instant. */
  poll(): Promise<void>;
  /** The newest banner not handed out before, once; null when there is none. */
  fresh(): string[] | null;
}

const keyOf = (b: Banner): string => b.texts.join('\n');

export function createNotificationWatch(deps: NotificationWatchDeps): NotificationWatch {
  const now = deps.now ?? (() => Date.now());
  const setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimer ?? ((h) => clearTimeout(h));
  let kept: KeptBanner[] = [];
  let handle: ReturnType<typeof setTimeout> | null = null;
  let running = false;
  let handedAt = -Infinity;

  const prune = (at: number): void => {
    kept = kept.filter((b) => at - b.at <= NOTIFICATION_KEEP_MS).slice(0, NOTIFICATION_MAX);
  };

  async function poll(): Promise<void> {
    if (!deps.enabled()) {
      // Paused: nothing is read, and nothing read before is kept either.
      kept = [];
      return;
    }
    const read = await deps.read().catch(() => [] as Banner[]);
    const at = now();
    for (const b of read) {
      if (b.texts.length === 0 || kept.some((k) => keyOf(k) === keyOf(b))) continue;
      kept.unshift({ texts: [...b.texts], frame: { ...b.frame }, at });
    }
    prune(at);
  }

  const arm = (): void => {
    if (!running) return;
    handle = setTimer(() => {
      void poll().finally(arm);
    }, NOTIFICATION_POLL_MS);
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
    recent() {
      prune(now());
      return kept.map((b) => ({ texts: [...b.texts], frame: { ...b.frame }, at: b.at }));
    },
    poll,
    fresh() {
      prune(now());
      const newest = kept[0];
      if (newest === undefined || newest.at <= handedAt) return null;
      handedAt = newest.at;
      return [...newest.texts];
    },
  };
}
