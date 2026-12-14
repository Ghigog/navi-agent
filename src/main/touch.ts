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

/**
 * A desktop switch (a three-finger swipe) reads on the pointer as a fast pass over her though the
 * pointer on screen stays far from her (Nico, 14 Dec 2026), and macOS says the desktop changed only
 * after it. So a bump or a pat is told this long after it began, and dropped if a switch came first.
 * A hit is told at once: it is never this light, and a late reaction to one is felt.
 */
export const SWITCH_HOLD_MS = 1500;
/** After a switch, the pointer is not felt for this long. */
export const SWITCH_QUIET_MS = 600;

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
  /** A line for desktop.log. */
  log?(line: string): void;
  now?(): number;
}

export interface TouchSense {
  /** The runs of touches so far, newest first. The one still going on is included. */
  recent(): TouchEpisode[];
  /** A touch that did not come from the cursor landing on her: their hand on the mouse while she steered it. */
  feel(touch: Touch): void;
  /**
   * The desktop under her has just changed. The pointer samples around a switch are not a hand
   * moving: what began just before it is forgotten, and nothing is felt for a moment after.
   */
  desktopChanged(): void;
  stop(): void;
}

export function attachTouch(opts: TouchSenseOptions): TouchSense {
  const now = opts.now ?? (() => Date.now());
  let state: TouchState = INITIAL_TOUCH;
  let open: TouchEpisode | null = null;
  const log: TouchEpisode[] = [];
  /** Bumps and pats waiting out SWITCH_HOLD_MS before she is told of them. */
  let held: Touch[] = [];
  let quietUntil = -Infinity;
  /** When a held touch was last told: the run it joined is not over until a gap after that. */
  let toldAt = -Infinity;

  const tell = (touch: Touch): void => {
    open = addTouch(open, touch);
    opts.onSignal({ type: 'touch', touch });
  };

  const unsubscribe = opts.cursor.subscribe((cursor, t) => {
    const b = opts.bounds();
    if (b === null) return;
    // Held long enough that no desktop switch came after it: it was a hand.
    while (held.length > 0 && t - held[0]!.startedAt >= SWITCH_HOLD_MS) {
      tell(held.shift()!);
      toldAt = t;
    }
    if (opts.numb?.() === true || t < quietUntil) {
      // Her own push is not their hand, nor is the pointer through a desktop switch. Whatever
      // touch was going on is over without a name.
      if (state.contact?.stroking) opts.onSignal({ type: 'stroking', on: false });
      state = { ...state, previous: { cursor, t }, contact: null };
      return;
    }
    const before = state.previous;
    const body = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    const out = stepTouch(state, { cursor, body, t });
    state = out.state;
    for (const signal of out.signals) {
      // Where the pointer was, both samples, and where she was: a touch nobody saw needs these.
      if (signal.type === 'impact' && before !== null) {
        const p = (q: { x: number; y: number }): string => `${Math.round(q.x)},${Math.round(q.y)}`;
        opts.log?.(`touch: contact, pointer ${p(before.cursor)} -> ${p(cursor)} in ${Math.round(t - before.t)} ms (${Math.round(signal.speed)} px/s), her at ${p(body)}`);
      }
      // A bump or a pat waits a little: a desktop switch can still say it was no hand at all.
      if (signal.type === 'touch' && (signal.touch.kind === 'bump' || signal.touch.kind === 'pat')) {
        held.push(signal.touch);
        continue;
      }
      if (signal.type === 'touch') open = addTouch(open, signal.touch);
      // Hits she did not expect were the hardest thing to explain from the log alone.
      if (signal.type === 'touch' && signal.touch.kind === 'hit') {
        const h = signal.touch;
        console.log(`touch: hit, ${Math.round(h.speed)} px/s, force ${h.force.toFixed(2)}, ${h.reversals} turns over ${Math.round(h.durationMs)} ms`);
      }
      opts.onSignal(signal);
    }
    if (open !== null && state.contact === null && held.length === 0 && episodeOver(open, t) && episodeOver({ ...open, endedAt: toldAt }, t)) {
      log.unshift(open);
      log.length = Math.min(log.length, TOUCH_LOG_SIZE);
      opts.onEpisode?.(open);
      open = null;
    }
  });

  return {
    recent: () => (open === null ? [...log] : [open, ...log]),
    desktopChanged() {
      const t = now();
      const dropped = held.filter((h) => h.startedAt >= t - SWITCH_HOLD_MS);
      held = held.filter((h) => h.startedAt < t - SWITCH_HOLD_MS);
      const going = state.contact !== null;
      if (state.contact?.stroking) opts.onSignal({ type: 'stroking', on: false });
      state = { ...state, previous: null, contact: null };
      quietUntil = t + SWITCH_QUIET_MS;
      if (dropped.length > 0 || going) {
        const what = [...dropped.map((h) => h.kind), ...(going ? ['contact under way'] : [])].join(', ');
        opts.log?.(`touch: desktop changed, not felt: ${what}`);
      }
    },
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
