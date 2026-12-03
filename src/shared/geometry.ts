/**
 * Pure geometry, deliberately free of Electron imports so it is testable without a display
 * server or a downloaded Electron binary.
 */

export interface Point {
  x: number;
  y: number;
}

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The fairy's visible body is a small core in the middle of a 100px window that is otherwise
 * transparent aura. Treating the whole window as interactive would drag a 100px dead zone
 * around the desktop behind the cursor.
 */
export const INTERACTIVE_RADIUS = 23;

export function isOverFairy(cursor: Point, bounds: Bounds, radius = INTERACTIVE_RADIUS): boolean {
  const cx = bounds.x + bounds.width / 2;
  const cy = bounds.y + bounds.height / 2;
  return Math.hypot(cursor.x - cx, cursor.y - cy) <= radius;
}

/** How far the chat panel sits from the fairy's body. Close enough to read as hers. */
export const CHAT_GAP = 10;

export interface Size {
  width: number;
  height: number;
}

/**
 * Where the chat panel goes for a given fairy position.
 *
 * Anchored to the fairy's *body* rather than her window: the window is 100px of mostly
 * transparent aura, so measuring from its edge would leave the panel floating ~40px off her
 * with nothing in between.
 *
 * Below her by preference, above her when there is no room below, and always inside the work
 * area — a panel half off the bottom of the screen is a panel whose input box you cannot see.
 * Pure, so the placement is testable without a display (the rest of the window lives in
 * `main/chat-window.ts`, which needs Electron and therefore cannot be).
 */
export function chatBounds(fairy: Bounds, size: Size, workArea: Bounds, radius = INTERACTIVE_RADIUS): Bounds {
  const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

  const cx = fairy.x + fairy.width / 2;
  const cy = fairy.y + fairy.height / 2;

  const x = clamp(
    Math.round(cx - size.width / 2),
    workArea.x,
    Math.max(workArea.x, workArea.x + workArea.width - size.width),
  );

  const below = Math.round(cy + radius + CHAT_GAP);
  const above = Math.round(cy - radius - CHAT_GAP - size.height);
  const floor = workArea.y;
  const ceiling = Math.max(workArea.y, workArea.y + workArea.height - size.height);

  const y = below <= ceiling ? below : above >= floor ? above : clamp(below, floor, ceiling);

  return { x, y, width: size.width, height: size.height };
}

/**
 * Which side of her the whisper window ended up on, and where her body falls along its width —
 * what the speech bubble needs to point its tail back at her.
 */
export function bubblePlacement(fairy: Bounds, window: Bounds): { side: 'above' | 'below'; tailX: number } {
  const cx = fairy.x + fairy.width / 2;
  const cy = fairy.y + fairy.height / 2;
  return { side: window.y >= cy ? 'below' : 'above', tailX: Math.round(cx - window.x) };
}

/** What the chat page reports about her bubble: its box in page pixels and how opaque it is. */
export interface SpeechGlass {
  x: number;
  y: number;
  width: number;
  height: number;
  opacity: number;
}

/**
 * Where the native glass pane under her bubble goes on screen, or null when there is nothing to
 * put it under. CSS cannot blur the desktop behind a transparent window, so on macOS the frosting
 * is a separate vibrant window laid exactly under the bubble; this is the arithmetic for that.
 */
export function speechPaneBounds(window: Bounds, glass: SpeechGlass | null): Bounds | null {
  if (glass === null || glass.opacity <= 0.01 || glass.width < 8 || glass.height < 8) return null;
  const left = Math.round(window.x + glass.x);
  const top = Math.round(window.y + glass.y);
  return {
    x: left,
    y: top,
    width: Math.round(window.x + glass.x + glass.width) - left,
    height: Math.round(window.y + glass.y + glass.height) - top,
  };
}

/** A speech-glass report off the wire, or null if it is not one. */
export function asSpeechGlass(value: unknown): SpeechGlass | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  const keys = ['x', 'y', 'width', 'height', 'opacity'] as const;
  if (!keys.every((k) => typeof v[k] === 'number' && Number.isFinite(v[k]))) return null;
  return { x: v.x as number, y: v.y as number, width: v.width as number, height: v.height as number, opacity: v.opacity as number };
}
