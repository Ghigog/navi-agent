/**
 * Her one key (a modifier on its own, right Option by default), read as a gesture.
 *
 * - Tap it twice: her pill opens, and you either type or talk (`onDoubleTap`).
 * - Tap it, then press and hold: she listens while it is held, and hears it when you let go
 *   (`onHoldStart`, then `onHoldEnd(true)`).
 *
 * A single tap or a single hold does nothing, so resting a thumb on the key, or Option as a
 * modifier, never opens her. Anything else pressed while the key is down (`chord`, like Option+E
 * for an accent) cancels it, and a hold that was already listening is dropped unsent.
 *
 * Pure apart from the timer, which is passed in, so it is tested with fake time.
 */

/** A press shorter than this is a tap. */
export const TAP_MS = 300;
/** The second tap has to start within this long of the first one ending. */
export const GAP_MS = 350;
/** The second press, held this long, is talking rather than tapping. */
export const HOLD_MS = TAP_MS;

export interface TapGestureHandlers {
  onDoubleTap(): void;
  onHoldStart(): void;
  /** The hold ended: `send` when the key came up, false when something else was pressed. */
  onHoldEnd(send: boolean): void;
}

export interface Timers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export interface TapGesture {
  down(now: number): void;
  up(now: number): void;
  chord(): void;
  /** Forgets everything in progress; a hold that was listening ends unsent. */
  reset(): void;
}

const realTimers: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

export function createTapGesture(on: TapGestureHandlers, timers: Timers = realTimers): TapGesture {
  let downAt: number | null = null;
  /** When the last clean tap came up, while a second one may still follow. */
  let lastTapUp: number | null = null;
  /** This press is the second of a pair. */
  let second = false;
  let holding = false;
  let chorded = false;
  let holdTimer: unknown = null;

  const stopTimer = (): void => {
    if (holdTimer !== null) timers.clear(holdTimer);
    holdTimer = null;
  };

  return {
    down(now) {
      stopTimer();
      downAt = now;
      chorded = false;
      second = lastTapUp !== null && now - lastTapUp <= GAP_MS;
      lastTapUp = null;
      if (second) {
        holdTimer = timers.set(() => {
          holdTimer = null;
          holding = true;
          on.onHoldStart();
        }, HOLD_MS);
      }
    },

    up(now) {
      stopTimer();
      const pressed = downAt;
      downAt = null;
      if (holding) {
        holding = false;
        second = false;
        on.onHoldEnd(true);
        return;
      }
      if (chorded || pressed === null || now - pressed >= TAP_MS) {
        chorded = false;
        second = false;
        return;
      }
      if (second) {
        second = false;
        on.onDoubleTap();
        return;
      }
      lastTapUp = now;
    },

    chord() {
      stopTimer();
      chorded = true;
      second = false;
      lastTapUp = null;
      if (holding) {
        holding = false;
        on.onHoldEnd(false);
      }
    },

    reset() {
      stopTimer();
      downAt = null;
      lastTapUp = null;
      second = false;
      chorded = false;
      if (holding) {
        holding = false;
        on.onHoldEnd(false);
      }
    },
  };
}
