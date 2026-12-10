/**
 * Touch, on this machine: the shared cursor sample goes in, and what she felt comes out
 * (`shared/touch.ts` does the feeling). Her body is told at the moment of contact; the run of
 * touches is kept, in memory only, for Settings › Diagnostics.
 *
 * No Electron: her window arrives as a way to ask where it is, so this runs under test.
 */

import type { Bounds } from '../shared/geometry.js';
import {
  addTouch, episodeOver, INITIAL_TOUCH, stepTouch,
  type Touch, type TouchEpisode, type TouchSignal, type TouchState,
} from '../shared/touch.js';
import type { CursorSource } from './cursor.js';

/** How many runs of touches Settings can show. */
export const TOUCH_LOG_SIZE = 40;

export interface TouchSenseOptions {
  cursor: CursorSource;
  /** Her window, or null when there is none to touch. */
  bounds(): Bounds | null;
  /** Every signal, as it happens. */
  onSignal(signal: TouchSignal): void;
  /** A run of touches has ended. */
  onEpisode?(episode: TouchEpisode): void;
  /** She is moving the pointer herself: what it does now is not a touch. */
  numb?(): boolean;
}

export interface TouchSense {
  /** The runs of touches so far, newest first. The one still going on is included. */
  recent(): TouchEpisode[];
  /** A touch that did not come from the cursor landing on her: their hand on the mouse while she steered it. */
  feel(touch: Touch): void;
  stop(): void;
}

export function attachTouch(opts: TouchSenseOptions): TouchSense {
  let state: TouchState = INITIAL_TOUCH;
  let open: TouchEpisode | null = null;
  const log: TouchEpisode[] = [];

  const unsubscribe = opts.cursor.subscribe((cursor, t) => {
    const b = opts.bounds();
    if (b === null) return;
    if (opts.numb?.() === true) {
      // Her own push is not their hand. Whatever touch was going on is over without a name.
      if (state.contact?.stroking) opts.onSignal({ type: 'stroking', on: false });
      state = { ...state, previous: { cursor, t }, contact: null };
      return;
    }
    const out = stepTouch(state, { cursor, body: { x: b.x + b.width / 2, y: b.y + b.height / 2 }, t });
    state = out.state;
    for (const signal of out.signals) {
      if (signal.type === 'touch') open = addTouch(open, signal.touch);
      // Hits she did not expect were the hardest thing to explain from the log alone.
      if (signal.type === 'touch' && signal.touch.kind === 'hit') {
        const h = signal.touch;
        console.log(`touch: hit, ${Math.round(h.speed)} px/s, force ${h.force.toFixed(2)}, ${h.reversals} turns over ${Math.round(h.durationMs)} ms`);
      }
      opts.onSignal(signal);
    }
    if (open !== null && state.contact === null && episodeOver(open, t)) {
      log.unshift(open);
      log.length = Math.min(log.length, TOUCH_LOG_SIZE);
      opts.onEpisode?.(open);
      open = null;
    }
  });

  return {
    recent: () => (open === null ? [...log] : [open, ...log]),
    feel(touch) {
      if (touch.kind === 'hit') opts.onSignal({ type: 'impact', direction: touch.direction, speed: touch.speed, force: touch.force });
      open = addTouch(open, touch);
      opts.onSignal({ type: 'touch', touch });
    },
    stop: unsubscribe,
  };
}

/**
 * Touched on purpose while she holds no stance, she stops in her tracks until she has made up her
 * mind (`follow.startle`): at most this long, if her mind never answers. Her read waits a second
 * and a half for touches to settle, and sometimes for her to speak first.
 */
export const STARTLE_MS = 8000;

/** How long she holds a stance after the last touch before she is her usual self again. */
export const STANCE_HOLD_MS = 60_000;

export interface StanceHold<S> {
  /** She has decided how to hold herself. */
  take(stance: S): void;
  /** She was touched again: a stance she is holding lasts that much longer. */
  touched(): void;
  stop(): void;
}

/** Holds the stance she chose (emotions.md §14) and lets go of it a minute after the last touch. */
export function createStanceHold<S>(apply: (stance: S | null) => void, holdMs = STANCE_HOLD_MS): StanceHold<S> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const arm = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      apply(null);
    }, holdMs);
    timer.unref?.();
  };
  return {
    take(stance) {
      apply(stance);
      arm();
    },
    touched() {
      if (timer !== null) arm();
    },
    stop() {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    },
  };
}
