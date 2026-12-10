/**
 * Whether she can be seen at all.
 *
 * She is on every desktop, but not over another app's full-screen window: macOS gives that
 * window a desktop of its own and leaves her behind, which is wanted (overlay.ts, NAV-96). Her
 * window still exists there as far as this app can tell, and still follows the pointer, so
 * without this she was touched, knocked, hurt and heard to cry out by a hand that could not see
 * her (owner, 10 December 2026: "I was Chrome full-screened on another desktop").
 *
 * Electron cannot ask whether a window is on the desktop in front. What it can learn, through the
 * helper, is the frame of the window in front: one that covers its whole display, menu bar and
 * all, is full screen. A maximised window stops under the menu bar and does not count.
 *
 * Pure: the frame and the displays arrive as numbers.
 */

import type { Bounds } from './geometry.js';

/** Frames come from two different APIs: they agree to within a point or two. */
export const COVER_SLACK_PX = 2;

/** Whether `frame` fills one of `displays` edge to edge. */
export function coversADisplay(frame: Bounds | null | undefined, displays: readonly Bounds[]): boolean {
  if (!frame || ![frame.x, frame.y, frame.width, frame.height].every(Number.isFinite)) return false;
  const near = (a: number, b: number): boolean => Math.abs(a - b) <= COVER_SLACK_PX;
  return displays.some((d) => near(frame.x, d.x) && near(frame.y, d.y) && near(frame.width, d.width) && near(frame.height, d.height));
}
