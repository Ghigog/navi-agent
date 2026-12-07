/**
 * Click-through, driven from outside the window.
 *
 * A window in click-through mode cannot receive keystrokes — that is what click-through means —
 * so a binding inside the window can turn it on and never turn it off. The spike hit this and
 * ADR 0001 records it as a constraint on the design.
 *
 * She is click-through always, even under the cursor: she never takes a click, a right-click or a
 * drag from what is underneath her. The summon key is the way in, and her menu lives in the menu
 * bar. The cursor reaching her body is still told to the renderer, so she stirs.
 *
 * The cursor sample arrives from `cursor.ts` rather than being polled here, so this and
 * `follow.ts` always act on the same one (NAV-102).
 */

import type { BrowserWindow } from 'electron';
import { isOverFairy } from '../shared/geometry.js';
import type { CursorSource } from './cursor.js';

export interface ClickThrough {
  stop(): void;
  /** Exposed for the settings UI to show current state. */
  isClickThrough(): boolean;
}

export function attachClickThrough(win: BrowserWindow, cursor: CursorSource): ClickThrough {
  let clickThrough: boolean | null = null;

  // `forward: true` keeps move events flowing to the renderer while clicks pass through.
  win.setIgnoreMouseEvents(true, { forward: true });
  /** `next` is false while the cursor is over her body: not that she takes clicks then, only that she stirs. */
  const apply = (next: boolean) => {
    if (next === clickThrough || win.isDestroyed()) return;
    clickThrough = next;
    win.webContents.send('click-through', next);
  };

  const unsubscribe = cursor.subscribe((point) => {
    if (win.isDestroyed()) return;
    apply(!isOverFairy(point, win.getBounds()));
  });

  apply(true);

  return {
    stop: unsubscribe,
    isClickThrough: () => true,
  };
}
