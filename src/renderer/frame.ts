/**
 * One animation frame that still arrives when macOS stops sending them.
 *
 * Swiping to another desktop can leave a window with no animation frames until it is swiped back
 * to, even a window shown on every desktop with `backgroundThrottling` off: her reply stopped
 * mid-sentence and only carried on once you returned. A timer races each frame request, so a
 * missing frame costs smoothness for a moment rather than the rest of what she is saying.
 * `loop.ts` does the same for her body with a watchdog; this is the one-shot form for anything
 * that asks for frames one at a time.
 */

/** How long a frame may be late before the timer draws it instead. Under `tick`'s 64ms step cap. */
export const FRAME_FALLBACK_MS = 50;

export interface FrameDeps {
  raf: (cb: (t: number) => void) => number;
  cancelRaf: (h: number) => void;
  setTimer: (cb: () => void, ms: number) => unknown;
  clearTimer: (h: unknown) => void;
  now: () => number;
}

export interface Frames {
  /** Calls `cb` on the next animation frame, or after `FRAME_FALLBACK_MS` if none comes. */
  request(cb: (t: number) => void): number;
  cancel(handle: number): void;
}

export function createFrames(deps?: Partial<FrameDeps>): Frames {
  const d: FrameDeps = {
    raf: deps?.raf ?? ((cb) => requestAnimationFrame(cb)),
    cancelRaf: deps?.cancelRaf ?? ((h) => cancelAnimationFrame(h)),
    setTimer: deps?.setTimer ?? ((cb, ms) => setTimeout(cb, ms)),
    clearTimer: deps?.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>)),
    now: deps?.now ?? (() => performance.now()),
  };
  let next = 1;
  const pending = new Map<number, { raf: number; timer: unknown }>();

  return {
    request(cb) {
      const id = next++;
      const fire = (t: number): void => {
        const p = pending.get(id);
        if (p === undefined) return;
        pending.delete(id);
        d.cancelRaf(p.raf);
        d.clearTimer(p.timer);
        cb(t);
      };
      const raf = d.raf((t) => fire(t));
      const timer = d.setTimer(() => fire(d.now()), FRAME_FALLBACK_MS);
      pending.set(id, { raf, timer });
      return id;
    },
    cancel(handle) {
      const p = pending.get(handle);
      if (p === undefined) return;
      pending.delete(handle);
      d.cancelRaf(p.raf);
      d.clearTimer(p.timer);
    },
  };
}
