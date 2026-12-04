/**
 * The pacing of the whisper surface (`renderer/chat.ts`): how fast her words type themselves out,
 * and how long they stay before they evaporate. Pure, so it is testable without a window.
 *
 * Pacing only. Nothing here sees or changes what she said, only how much of it is on screen yet.
 */

/** Her own pace, in characters a millisecond: about forty a second, quick but legible as typing. */
export const TYPE_RATE = 0.04;

/** Extra pace per character still to type, so a long reply that arrives at once never drags. */
export const CATCH_UP = 0.0015;

/** How many characters to reveal after `dt` milliseconds, given how many are still to come. */
export function typeStep(backlog: number, dt: number): number {
  if (backlog <= 0 || dt <= 0) return 0;
  return Math.min(backlog, (TYPE_RATE + backlog * CATCH_UP) * dt);
}

/**
 * Her pace while she is actually speaking (NAV-182), close to piper's own natural rate rather than
 * reading speed: about her own words a second, not forty. No catch-up term, unlike `typeStep` — a
 * long reply should still arrive with her voice, not sprint ahead of it the way a fast reader's
 * pace would, leaving the rest of it sitting there finished while she is still only half done.
 */
export const SPEAKING_RATE = 0.014;

/** How many characters to reveal after `dt` milliseconds while she is actually speaking. */
export function speakingStep(backlog: number, dt: number): number {
  if (backlog <= 0 || dt <= 0) return 0;
  return Math.min(backlog, SPEAKING_RATE * dt);
}

/**
 * A breath after punctuation, so she reads as speaking rather than printing: longest at the end
 * of a sentence, shorter at a comma. It shrinks as the backlog grows, so a reply that arrives all
 * at once is not held back by its own full stops.
 */
export function pauseAfter(ch: string, backlog: number): number {
  const base = /[.!?…]/.test(ch) ? 260 : /[,;:—–]/.test(ch) ? 120 : ch === '\n' ? 300 : 0;
  if (base === 0) return 0;
  return Math.round(base / (1 + Math.max(0, backlog) / 40));
}

/** Shortest and longest a finished reply stays on screen. */
export const LINGER_MIN_MS = 3500;
export const LINGER_MAX_MS = 30_000;

/**
 * How long a finished reply stays before it evaporates: a beat to notice it, then time to read
 * it at an unhurried pace (about 200 words a minute). Hovering it holds it longer than this.
 */
export function lingerMs(text: string): number {
  const words = text.trim() === '' ? 0 : text.trim().split(/\s+/).length;
  return Math.max(LINGER_MIN_MS, Math.min(LINGER_MAX_MS, 2000 + words * 300));
}
