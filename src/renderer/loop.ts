/**
 * Frame pacing with an idle throttle.
 *
 * ADR 0001's weakest result: the spike idled at 2.4-2.6% CPU against a 5% bar, over a sample of
 * only ~1.5 minutes. The ADR requires throttling the idle loop during the port — the fairy does
 * not need 60fps to hover — and requires treating a regression past those numbers as a defect.
 *
 * So: run at `activeFps` while something is happening, drop to `idleFps` otherwise. Drawing is
 * skipped between frames; rAF still fires at display rate, which is what lets it come back up
 * to full rate the instant the user touches her.
 *
 * Once she has dozed off (`resting`), even rAF's wake-ups cost more than she needs: that was most
 * of her ~25% of a core on the Air, all day. So resting, the loop leaves rAF and draws from a
 * timer at `restFps`, and goes back to rAF the moment anything marks her active or she stirs.
 */

export interface LoopOptions {
  idleFps: number;
  activeFps: number;
  /** Called once per frame that survives the throttle. `dt` is ms since the previous drawn frame. */
  render(t: number, dt: number): void;
  /** The rate while `resting` says she is settled. Defaults to `REST_FPS`. */
  restFps?: number;
  /** Read after each frame: true once she has dozed off with nothing playing. Defaults to never. */
  resting?: () => boolean;
  /** Defaults to requestAnimationFrame; injectable for tests. */
  schedule?: (cb: (t: number) => void) => void;
  /** The watchdog's clock and timers. Default to `performance.now` and the window's own. */
  now?: () => number;
  setTimer?: (cb: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  setRepeat?: (cb: () => void, ms: number) => unknown;
  clearRepeat?: (handle: unknown) => void;
}

export interface Loop {
  start(): void;
  stop(): void;
  /**
   * Marks the fairy busy for `ms`, running at `activeFps` until it expires. Call on user
   * interaction, on a streaming reply, on a tool running — anything with motion the user is
   * actually watching.
   */
  markActive(ms?: number): void;
  isActive(t: number): boolean;
  /**
   * Changes the rates in place, for a settings edit. The idle rate is an ADR 0001 mitigation
   * rather than a preference, which is why `shared/settings.ts` bounds what can reach here.
   */
  setRates(idleFps: number, activeFps: number): void;
}

export const DEFAULT_ACTIVE_MS = 2000;

/** Frames a second while she rests: her breath is the fastest thing left on her. */
export const REST_FPS = 4;

/**
 * How long rAF may go quiet before the loop draws from a timer instead.
 *
 * macOS can stop sending a window its animation frames after a change of desktop and never start
 * again, even with `backgroundThrottling` off: she froze mid-flap beside the chat pill until the
 * app was restarted. Timers keep running when rAF does not, so a stalled rAF costs smoothness
 * rather than her, and the loop goes back to rAF the moment it fires again.
 */
export const STALL_MS = 250;

export function createLoop(opts: LoopOptions): Loop {
  const schedule = opts.schedule ?? ((cb) => requestAnimationFrame(cb));
  const now = opts.now ?? (() => performance.now());
  const setTimer = opts.setTimer ?? ((cb, ms) => setTimeout(cb, ms));
  const clearTimer = opts.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  const setRepeat = opts.setRepeat ?? ((cb, ms) => setInterval(cb, ms));
  const clearRepeat = opts.clearRepeat ?? ((h) => clearInterval(h as ReturnType<typeof setInterval>));

  let running = false;
  // One rAF request at a time: while rAF is stalled the timer draws, and a request per timer
  // frame would pile up and fire as that many parallel chains once rAF came back.
  let requested = false;
  let lastRaf = 0;
  let watchdog: unknown = null;
  let fallback: unknown = null;
  let lastDrawn = 0;
  let activeUntil = 0;
  let idleFps = opts.idleFps;
  let activeFps = opts.activeFps;
  const restFps = opts.restFps ?? REST_FPS;
  const resting = opts.resting ?? ((): boolean => false);
  /** The timer drawing her while she rests, or null while rAF (or the stall fallback) is. */
  let rest: unknown = null;

  const isActive = (t: number): boolean => t < activeUntil;

  /** `timed`: a timer frame, already paced, so drawn whenever it lands rather than skipped for landing early. */
  const draw = (t: number, timed = false): void => {
    const fps = isActive(t) ? activeFps : idleFps;
    const interval = 1000 / fps;
    const dt = t - lastDrawn;

    // `>= interval - 0.5` rather than `>= interval`: rAF timestamps land a hair under the
    // nominal interval often enough that a strict compare drops every other frame and halves
    // the effective rate.
    if (lastDrawn === 0 || timed || dt >= interval - 0.5) {
      opts.render(t, lastDrawn === 0 ? interval : dt);
      lastDrawn = t;
    }
  };

  const request = (): void => {
    if (requested) return;
    requested = true;
    schedule(onRaf);
  };

  const onRaf = (t: number): void => {
    requested = false;
    // A frame asked for before she went to rest: the rest timer draws her now.
    if (!running || rest !== null) return;
    lastRaf = now();
    if (fallback !== null) {
      clearTimer(fallback);
      fallback = null;
    }
    draw(t);
    if (!isActive(now()) && resting()) toRest();
    else request();
  };

  /** Leaves rAF for a slow timer: nothing wakes her between these frames. */
  const toRest = (): void => {
    if (rest !== null) clearTimer(rest);
    rest = setTimer(fromRest, 1000 / restFps);
  };

  const fromRest = (): void => {
    rest = null;
    if (!running) return;
    const t = now();
    draw(t, true);
    if (!isActive(t) && resting()) toRest();
    else {
      lastRaf = t;
      request();
    }
  };

  /** Back to rAF at once, for a wake that cannot wait for the next rest frame. */
  const wake = (): void => {
    if (rest === null || !running) return;
    clearTimer(rest);
    rest = null;
    lastRaf = now();
    request();
  };

  /** Draws from a timer at the current rate, until rAF fires again. */
  const fromTimer = (): void => {
    fallback = null;
    if (!running) return;
    const t = now();
    draw(t, true);
    if (!isActive(t) && resting()) {
      toRest();
      return;
    }
    request();
    fallback = setTimer(fromTimer, 1000 / (isActive(t) ? activeFps : idleFps));
  };

  const check = (): void => {
    if (!running || fallback !== null || rest !== null) return;
    if (now() - lastRaf > STALL_MS) fromTimer();
  };

  return {
    start() {
      if (running) return;
      running = true;
      lastDrawn = 0;
      lastRaf = now();
      request();
      watchdog = setRepeat(check, STALL_MS);
    },
    stop() {
      running = false;
      if (watchdog !== null) clearRepeat(watchdog);
      if (fallback !== null) clearTimer(fallback);
      if (rest !== null) clearTimer(rest);
      watchdog = null;
      fallback = null;
      rest = null;
    },
    markActive(ms = DEFAULT_ACTIVE_MS) {
      activeUntil = Math.max(activeUntil, performance.now() + ms);
      wake();
    },
    isActive,
    setRates(idle, active) {
      idleFps = idle;
      activeFps = active;
    },
  };
}
