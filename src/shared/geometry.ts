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
 * A window coordinate Electron will take. `Math.round` turns anything in (-0.5, 0) into -0, which
 * is not an integer to Electron's argument converter: `setPosition(-0, y)` throws "Error
 * processing argument at index 0", and so does a fraction. Nothing in a throw like that is caught,
 * so every place that moves a window sends its numbers through here. Adding 0 makes -0 a plain 0;
 * a number that is not finite becomes 0 rather than a throw.
 */
export function whole(n: number): number {
  return Number.isFinite(n) ? Math.round(n) + 0 : 0;
}

/** `whole` for all four numbers of a window's bounds. */
export function wholeBounds(b: Bounds): Bounds {
  return { x: whole(b.x), y: whole(b.y), width: whole(b.width), height: whole(b.height) };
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

/**
 * How far the pill's middle sits from the edge of the chat window it is pinned to: the window's
 * transparent padding, the faint hint line, and half the pill (chat.html's #stage). Close enough
 * that the pill lands under the cursor when the summon key opens it there.
 */
export const PILL_INSET = 96;

/**
 * Where the chat window goes when the summon key opens it at the cursor: the pill under the
 * pointer. The pill is pinned to the bottom of the window (`below`), so everything stacks up
 * from it; with no room for that above the cursor, it is pinned to the top (`above`) and
 * stacks down instead. Always inside the work area.
 */
export function chatAtCursor(cursor: Point, size: Size, workArea: Bounds): { x: number; y: number; side: 'above' | 'below' } {
  const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
  const x = clamp(Math.round(cursor.x - size.width / 2), workArea.x, Math.max(workArea.x, workArea.x + workArea.width - size.width));
  const ceiling = Math.max(workArea.y, workArea.y + workArea.height - size.height);
  const below = Math.round(cursor.y - (size.height - PILL_INSET));
  if (below >= workArea.y) return { x, y: clamp(below, workArea.y, ceiling), side: 'below' };
  return { x, y: clamp(Math.round(cursor.y - PILL_INSET), workArea.y, ceiling), side: 'above' };
}

/**
 * Where her speech bubble goes: centred over her body, just above her, or just below when there
 * is no room above. She follows the mouse while the chat is up, so this is worked out again each
 * time she moves. `her` is her body's centre and `view` the area the bubble must stay inside,
 * both in the same coordinates; `margin` keeps its haze off the edge.
 */
/** Whether a point is inside a box (edges included). */
export function within(p: Point, box: Bounds): boolean {
  return p.x >= box.x && p.x <= box.x + box.width && p.y >= box.y && p.y <= box.y + box.height;
}

/**
 * Whether a box (her bubble, at `at`) covers her body. A bubble held still for the pointer must
 * not stay where she has flown under it: her words would sit on top of her.
 */
export function coversHer(at: Point, size: Size, her: Point, radius = INTERACTIVE_RADIUS): boolean {
  const nearestX = Math.max(at.x, Math.min(her.x, at.x + size.width));
  const nearestY = Math.max(at.y, Math.min(her.y, at.y + size.height));
  return (nearestX - her.x) ** 2 + (nearestY - her.y) ** 2 < radius * radius;
}

/**
 * How far her speech bubble sits off her body. Wider than `CHAT_GAP`: her upper wings reach past
 * her body's radius and beat, and at 10 px the bubble's edge clipped them (Nico, 12 Dec 2026).
 */
export const SPEECH_GAP = 24;

export function speechNearHer(her: Point, size: Size, view: Size, margin = 12, radius = INTERACTIVE_RADIUS): Point {
  const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(Math.max(lo, hi), v));
  const x = clamp(Math.round(her.x - size.width / 2), margin, view.width - size.width - margin);
  const above = Math.round(her.y - radius - SPEECH_GAP - size.height);
  const y = above >= margin ? above : clamp(Math.round(her.y + radius + SPEECH_GAP), margin, view.height - size.height - margin);
  return { x, y };
}
