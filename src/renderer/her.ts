/**
 * Her, drawn by her own renderer, for windows other than the overlay.
 *
 * The guide shows her in the envelope and above her words. That is the same pearl and wings as
 * on the desktop (`fairy.ts`), at the same scale, so the one you meet in the window is the one
 * that flies out of it. She starts in NEW_NAVI's shy tint here too — the same one the overlay
 * is already showing behind her, hidden, by the time the guide gets this far (`createOverlay`,
 * `boxed`) — so there is no flash from a placeholder colour to her real one when she steps out.
 */

import { NEW_NAVI, tintFor } from '../shared/emotion.js';
import { createFairy, type Fairy } from './fairy.js';

export interface Her {
  fairy: Fairy;
  stop(): void;
}

/** Draws her into `canvas` at `size` CSS pixels until stopped. */
export function mountHer(canvas: HTMLCanvasElement, size: number): Her {
  const fairy = createFairy(canvas, { size });
  fairy.setTint(tintFor(NEW_NAVI));
  let last = performance.now();
  let frame = 0;
  const tick = (t: number): void => {
    fairy.draw(t, Math.min(64, t - last));
    last = t;
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
  return { fairy, stop: () => cancelAnimationFrame(frame) };
}
